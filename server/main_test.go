package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func testApp(t *testing.T) *App {
	t.Helper()
	a, e := newApp(t.TempDir(), t.TempDir(), strings.Repeat("t", 40))
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { a.db.Close() })
	return a
}
func fixture(name string) *Medicine {
	return &Medicine{ID: random(12), Name: name, Unit: "袋", Audience: "child", Batches: []Batch{{ID: random(12), Qty: nil}}}
}
func change(m *Medicine) Change {
	return Change{Patches: []Patch{{m.ID, m.Version, m}}, Source: "manual", RequestID: random(12)}
}
func n(q float64) *float64 { return &q }
func must(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}
func TestStockAndRevisions(t *testing.T) {
	a := testApp(t)
	m := fixture("药品样本")
	c := change(m)
	v1, e := a.apply(c, 0)
	must(t, e)
	v, e := a.apply(c, 0)
	must(t, e)
	if v != v1 {
		t.Fatal("retry not idempotent")
	}
	data, e := a.list()
	must(t, e)
	if len(data) != 1 || data[0].Batches[0].Qty != nil {
		t.Fatal("lost uncounted stock")
	}
	m.Batches[0].Qty = n(2.5)
	v2, e := a.apply(change(m), 0)
	must(t, e)
	_, e = a.apply(Change{RequestID: random(12)}, v1)
	if e != errConflict {
		t.Fatalf("old undo not blocked: %v", e)
	}
	_, e = a.apply(Change{RequestID: random(12)}, v2)
	must(t, e)
	data, e = a.list()
	must(t, e)
	if data[0].Batches[0].Qty != nil || data[0].Version <= v2 {
		t.Fatal("did not restore uncounted")
	}
	_, e = a.apply(change(m), 0)
	if e != errConflict {
		t.Fatal("accepted stale form")
	}
	_, e = a.apply(Change{RequestID: random(12)}, v1)
	must(t, e)
	data, e = a.list()
	must(t, e)
	if len(data) > 0 {
		t.Fatal("undo chain failed")
	}
}
func TestAtomicEdits(t *testing.T) {
	a := testApp(t)
	m := fixture("样本甲")
	b := fixture("样本乙")
	b.Batches[0].Expiry = "2027-02-30"
	c := change(m)
	c.Patches = append(c.Patches, change(b).Patches[0])
	_, e := a.apply(c, 0)
	if e == nil {
		t.Fatal("invalid date")
	}
	all, e := a.list()
	must(t, e)
	if len(all) != 0 {
		t.Fatal("partial commit")
	}
	b.Batches[0].Expiry = "2027-02"
	b.Batches[0].Qty = n(0)
	_, e = a.apply(c, 0)
	must(t, e)
	c = change(m)
	c.Patches[0].After = nil
	deleted, e := a.apply(c, 0)
	must(t, e)
	_, e = a.apply(Change{RequestID: random(12)}, deleted)
	must(t, e)
	all, e = a.list()
	must(t, e)
	if len(all) != 2 {
		t.Fatal("delete not recovered")
	}
	if json.Unmarshal([]byte(`{"id":"abcdefgh"}`), &Batch{}) == nil {
		t.Fatal("missing quantity wasn't rejected")
	}
}
func TestTwoDevices(t *testing.T) {
	a := testApp(t)
	m := fixture("双机测试")
	_, e := a.apply(change(m), 0)
	must(t, e)
	start := make(chan struct{})
	errors := make(chan error, 2)
	var wait sync.WaitGroup
	for i := 1; i <= 2; i++ {
		x := *m
		x.Batches = []Batch{{ID: random(9), Qty: n(float64(i))}}
		wait.Add(1)
		go func() { defer wait.Done(); <-start; _, e := a.apply(change(&x), 0); errors <- e }()
	}
	close(start)
	wait.Wait()
	close(errors)
	good, blocked := 0, 0
	for err := range errors {
		if err == nil {
			good++
		} else if err == errConflict {
			blocked++
		} else {
			t.Fatal(err)
		}
	}
	if good != 1 || blocked != 1 {
		t.Fatalf("writes=%d conflicts=%d", good, blocked)
	}
}

type client struct {
	handler http.Handler
	auth    string
}

func (c *client) call(t *testing.T, path string, in any) *httptest.ResponseRecorder {
	t.Helper()
	method := "GET"
	var buf []byte
	if in != nil {
		method = "POST"
		var raw bool
		buf, raw = in.([]byte)
		if !raw {
			var e error
			buf, e = json.Marshal(in)
			must(t, e)
		}
	}
	r := httptest.NewRequest(method, "http://127.0.0.1:8088/api/"+path, bytes.NewReader(buf))
	r.RemoteAddr = "127.0.0.1:12345"
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Cabinet", "1")

	if c.auth != "" {
		r.Header.Set("Authorization", "Bearer "+c.auth)
	}
	w := httptest.NewRecorder()
	c.handler.ServeHTTP(w, r)

	return w
}
func localClient(t *testing.T, a *App) *client { return &client{handler: a.routes()} }
func TestAccess(t *testing.T) {
	a := testApp(t)
	c := &client{handler: a.routes()}
	if c.call(t, "items", nil).Code != 200 {
		t.Fatal("direct LAN access required")
	}
	c.auth = strings.Repeat("t", 40)
	if c.call(t, "items", nil).Code != 200 || c.call(t, "settings", nil).Code != 403 {
		t.Fatal("agent scope")
	}
	c = localClient(t, a)
	a.lan = netip.MustParsePrefix("10.23.7.0/24")
	r := httptest.NewRequest("GET", "http://cabinet/api/items", nil)

	r.RemoteAddr = "198.51.100.5:12345"
	w := httptest.NewRecorder()
	c.handler.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("external client")
	}
	r.RemoteAddr = "10.23.7.89:12345"
	r.Header.Set("Origin", "http://wrong.invalid")
	w = httptest.NewRecorder()
	c.handler.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("cross-origin client")
	}
	c.auth = "bad"
	if c.call(t, "items", nil).Code != 401 {
		t.Fatal("invalid agent token accepted")
	}
	a.host = "10.23.7.42:8786"
	r.Header.Del("Origin")
	r.Host = "wrong.invalid"
	w = httptest.NewRecorder()
	c.handler.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal("unexpected host")
	}
}
func sampleJPEG(t *testing.T) []byte {
	var b bytes.Buffer
	must(t, jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 32, 32)), nil))
	return b.Bytes()
}
func TestBackups(t *testing.T) {
	a := testApp(t)
	c := localClient(t, a)
	if c.call(t, "photos", []byte("file not a jpeg")).Code == 200 {
		t.Fatal("invalid file")
	}
	data := sampleJPEG(t)
	var photo map[string]string
	must(t, json.Unmarshal(c.call(t, "photos", data).Body.Bytes(), &photo))
	m := fixture("图片测试")
	m.Photo = photo["key"]
	_, e := a.apply(change(m), 0)
	must(t, e)
	for i := 0; i < 16; i++ {
		must(t, a.snapshot(time.Now().AddDate(0, 0, i)))
	}
	if len(a.backupList()) != 14 {
		t.Fatal("retention failed")
	}
	var out bytes.Buffer
	must(t, a.archive(&out))
	z, e := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	must(t, e)
	if len(z.File) != 4 {
		t.Fatal(len(z.File))
	}
	for _, f := range z.File {
		r, e := f.Open()
		must(t, e)
		v, e := io.ReadAll(r)
		r.Close()
		must(t, e)
		if strings.HasPrefix(f.Name, "photos/") {
			if !bytes.Equal(v, data) {
				t.Fatal("photo corrupted")
			}
		} else if !json.Valid(v) || bytes.Contains(v, []byte("CABINET_AGENT_TOKEN")) {
			t.Fatal("invalid data or leaked credentials")
		}
	}
}
func TestProviderDraft(t *testing.T) {
	a := testApp(t)
	c := localClient(t, a)
	key := "unit-secret-fake"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+key {
			t.Error("auth")
		}
		body, _ := io.ReadAll(r.Body)
		if !bytes.Contains(body, []byte("data:image/jpeg;base64,")) || !bytes.Contains(body, []byte("enable_thinking")) {
			t.Error("incomplete image request")
		}
		ok(w, map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": `{"actions":[{"name":"样本","op":"add","qty":2,"unit":"盒"}]}`}}}})
	}))
	defer srv.Close()
	saved := endpoints["qwen"]
	endpoints["qwen"] = srv.URL
	defer func() { endpoints["qwen"] = saved }()
	got := c.call(t, "settings", map[string]any{"days": 30, "provider": Provider{Service: "qwen", Model: "test", Key: key}})
	if got.Code != 200 || strings.Contains(got.Body.String(), key) {
		t.Fatal("key exposure")
	}
	var upload map[string]string
	must(t, json.Unmarshal(c.call(t, "staging", sampleJPEG(t)).Body.Bytes(), &upload))
	got = c.call(t, "recognize", map[string]any{"text": "新买的", "photos": []string{upload["key"]}})
	if got.Code != 200 || !strings.Contains(got.Body.String(), `"qty":2`) {
		t.Fatal(got.Code, got.Body.String())
	}
	if _, e := os.Stat(filepath.Join(a.dir, "staging", upload["key"])); !os.IsNotExist(e) {
		t.Fatal("staging retained")
	}
	all, e := a.list()
	must(t, e)
	if len(all) != 0 {
		t.Fatal("AI silently wrote stock")
	}
}
func TestReferenceFilter(t *testing.T) {
	sample := `<a href="https://ypk.39.net/222222/"><img class="commonly-drug-img" src="https://image.39.net/yp/360/xs/222222.jpg"><p class="commonly-drug-title">样本液(品牌甲)</p></a>`
	if len(readRefs(strings.NewReader(sample), "样本液", "品牌甲")) != 1 {
		t.Fatal("missed exact")
	}
	for _, bad := range []string{strings.Replace(sample, "品牌甲", "品牌乙", 1), strings.Replace(sample, "样本液", "样本滴剂", 1), strings.Replace(sample, "image.39.net", "bad.invalid", 1)} {
		if len(readRefs(strings.NewReader(bad), "样本液", "品牌甲")) != 0 {
			t.Fatal("incorrect match")
		}
	}
}

func TestETagPhotoCacheAndImport(t *testing.T) {
	a := testApp(t)
	c := localClient(t, a)
	first := c.call(t, "items", nil)
	etag := first.Header().Get("ETag")
	if first.Code != 200 || etag == "" {
		t.Fatalf("missing ETag: %d %q", first.Code, etag)
	}
	req := httptest.NewRequest("GET", "http://127.0.0.1:8088/api/items", nil)
	req.RemoteAddr = "127.0.0.1:12345"
	req.Header.Set("If-None-Match", etag)
	w := httptest.NewRecorder()
	c.handler.ServeHTTP(w, req)
	if w.Code != http.StatusNotModified {
		t.Fatalf("expected 304, got %d", w.Code)
	}
	data := sampleJPEG(t)
	var photo map[string]string
	must(t, json.Unmarshal(c.call(t, "photos", data).Body.Bytes(), &photo))
	pRes := c.call(t, "photos/"+photo["key"], nil)
	if !strings.Contains(pRes.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("photo cache header missing immutable: %q", pRes.Header().Get("Cache-Control"))
	}
	m := fixture("导入测试药")
	m.Photo = photo["key"]
	_, e := a.apply(change(m), 0)
	must(t, e)
	var buf bytes.Buffer
	must(t, a.archive(&buf))
	a2 := testApp(t)
	c2 := localClient(t, a2)
	imp := c2.call(t, "import", buf.Bytes())
	if imp.Code != 200 || !strings.Contains(imp.Body.String(), `"imported":1`) {
		t.Fatalf("import failed: %d %s", imp.Code, imp.Body.String())
	}
	restored, e := a2.list()
	must(t, e)
	if len(restored) != 1 || restored[0].Name != "导入测试药" || restored[0].Photo != photo["key"] {
		t.Fatalf("unexpected restored data: %+v", restored)
	}
}

func TestRemotePasswordAuth(t *testing.T) {
	a := testApp(t)
	a.lan = netip.MustParsePrefix("10.23.7.0/24")
	a.host = "10.23.7.42:8786"
	h := a.routes()

	// Without password: external request is blocked with 403
	req := httptest.NewRequest("GET", "/api/items", nil)
	req.RemoteAddr = "203.0.113.5:50000"
	req.Host = "med.example.com"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Fatalf("expected 403 without password, got %d", w.Code)
	}

	// Set password from LAN
	setReq := httptest.NewRequest("POST", "/api/password", strings.NewReader(`{"current":"","next":"secret123"}`))
	setReq.RemoteAddr = "10.23.7.88:50000"
	setReq.Host = a.host
	setReq.Header.Set("Content-Type", "application/json")
	setReq.Header.Set("X-Cabinet", "1")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, setReq)
	if w.Code != 200 || !a.hasPassword() {
		t.Fatalf("set password failed: %d %s", w.Code, w.Body.String())
	}

	// LAN still accesses without password
	lanReq := httptest.NewRequest("GET", "/api/items", nil)
	lanReq.RemoteAddr = "10.23.7.88:50001"
	lanReq.Host = a.host
	w = httptest.NewRecorder()
	h.ServeHTTP(w, lanReq)
	if w.Code != 200 {
		t.Fatalf("LAN should bypass password, got %d", w.Code)
	}

	// External / port-forwarded request gets 401 on /api/items
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != 401 {
		t.Fatalf("expected 401 for unauthenticated remote, got %d", w.Code)
	}

	// Forwarded proxy request from loopback is also treated as remote
	fwdReq := httptest.NewRequest("GET", "/api/items", nil)
	fwdReq.RemoteAddr = "127.0.0.1:50002"
	fwdReq.Host = "med.example.com"
	fwdReq.Header.Set("X-Forwarded-For", "203.0.113.9")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, fwdReq)
	if w.Code != 401 {
		t.Fatalf("expected 401 for proxied remote, got %d", w.Code)
	}

	// Login from external IP
	loginReq := httptest.NewRequest("POST", "/api/auth/login", strings.NewReader(`{"password":"secret123"}`))
	loginReq.RemoteAddr = "203.0.113.5:50003"
	loginReq.Host = "med.example.com"
	loginReq.Header.Set("Content-Type", "application/json")
	loginReq.Header.Set("X-Cabinet", "1")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, loginReq)
	if w.Code != 200 || len(w.Result().Cookies()) == 0 {
		t.Fatalf("login failed: %d %s", w.Code, w.Body.String())
	}
	cookie := w.Result().Cookies()[0]

	// Authenticated remote request succeeds
	authed := httptest.NewRequest("GET", "/api/items", nil)
	authed.RemoteAddr = "203.0.113.5:50004"
	authed.Host = "med.example.com"
	authed.AddCookie(cookie)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, authed)
	if w.Code != 200 {
		t.Fatalf("authenticated remote failed: %d", w.Code)
	}
}

func TestBackupPruneOld(t *testing.T) {
	a := testApp(t)
	now := time.Now()
	must(t, a.snapshot(now.AddDate(0, 0, -40)))
	must(t, a.snapshot(now.AddDate(0, 0, -20)))
	must(t, a.snapshot(now))
	list := a.backupList()
	if len(list) != 1 {
		t.Fatalf("expected old backups pruned to 1, got %v", list)
	}
}

func TestRequestHashConflictAndImportDedup(t *testing.T) {
	a := testApp(t)
	c := localClient(t, a)
	m := fixture("幂等测试药")
	reqID := random(12)
	m.Batches[0].Qty = n(5)
	c1 := Change{Patches: []Patch{{m.ID, 0, m}}, Source: "manual", RequestID: reqID}
	v1, e := a.apply(c1, 0)
	must(t, e)
	// Same requestID + same payload is idempotent
	v2, e := a.apply(c1, 0)
	must(t, e)
	if v1 != v2 {
		t.Fatal("same payload retry should return same id")
	}
	// Same requestID + different payload must fail with errRequestMismatch
	m2 := *m
	m2.Batches = []Batch{{ID: m.Batches[0].ID, Qty: n(3)}}
	c2 := Change{Patches: []Patch{{m.ID, 0, &m2}}, Source: "manual", RequestID: reqID}
	if _, e = a.apply(c2, 0); e != errRequestMismatch {
		t.Fatalf("expected errRequestMismatch, got %v", e)
	}
	// Export, delete, then preview + restore twice: must revive original ID and never duplicate
	var buf bytes.Buffer
	must(t, a.archive(&buf))
	delChange := Change{Patches: []Patch{{m.ID, v1, nil}}, Source: "manual", RequestID: random(12)}
	_, e = a.apply(delChange, 0)
	must(t, e)
	prevRes := c.call(t, "import?preview=1", buf.Bytes())
	if prevRes.Code != 200 || !strings.Contains(prevRes.Body.String(), `"preview":true`) {
		t.Fatalf("import preview failed: %d %s", prevRes.Code, prevRes.Body.String())
	}
	imp1 := c.call(t, "import", buf.Bytes())
	if imp1.Code != 200 || !strings.Contains(imp1.Body.String(), `"imported":1`) {
		t.Fatalf("first restore failed: %d %s", imp1.Code, imp1.Body.String())
	}
	imp2 := c.call(t, "import", buf.Bytes())
	if imp2.Code != 200 || !strings.Contains(imp2.Body.String(), `"imported":0`) {
		t.Fatalf("second restore should skip unchanged: %d %s", imp2.Code, imp2.Body.String())
	}
	all, e := a.list()
	must(t, e)
	if len(all) != 1 || all[0].ID != m.ID {
		t.Fatalf("expected 1 restored record with original ID, got %d", len(all))
	}
}
