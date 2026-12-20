package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestCompatibleDestination(t *testing.T) {
	a := testApp(t)
	a.host = "10.23.7.42:8786"
	a.lan = netip.MustParsePrefix("10.23.7.0/24")
	for address, want := range map[string]string{
		"https://API.EXAMPLE.COM/":                 "https://api.example.com/v1/chat/completions",
		"https://example.com/proxy/v1/":            "https://example.com/proxy/v1/chat/completions",
		"https://example.com/api/chat/completions": "https://example.com/api/chat/completions",
		"https://example.com/chat/completions/":    "https://example.com/chat/completions",
		"http://10.23.7.120:11434/v1":              "http://10.23.7.120:11434/v1/chat/completions",
	} {
		p := Provider{Service: "compatible", Model: "abc", BaseURL: address, Key: "test"}
		if e := a.prepareProvider(&p); e != nil || p.endpoint() != want {
			t.Errorf("address %q: %v %s", address, e, p.endpoint())
		}
	}
	for _, address := range []string{"https://", "https://foo@domain.com/v1", "https://example.com/v1?key=test", "https://example.com/v1#key", "http://127.0.0.1", "https://[::1]", "http://10.23.8.33", "http://10.23.7.42:8786", "http://example.org", "https://169.254.169.254", "https://100.100.100.200", "file:///tmp/x", "https://localhost", "https://api.org/../api", "https://api.org:65536", "https://api.example.org/a b"} {
		if _, e := a.normalizeBase(address); e == nil {
			t.Errorf("accepted %s", address)
		}
	}
}

type fakeAI func(*http.Request) (*http.Response, error)

func (f fakeAI) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestOpenAICompatible(t *testing.T) {
	a := testApp(t)
	c := localClient(t, a)
	key := "fake-private-key"
	p := Provider{Service: "compatible", Model: "vendor/vision-model", BaseURL: "https://api.example.com/compatible-mode/v1/chat/completions/", Key: key}
	calls := 0
	a.compatible = fakeAI(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "POST" || r.URL.String() != "https://api.example.com/compatible-mode/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer "+key {
			t.Error("bad destination or authorization")
		}
		data, e := io.ReadAll(r.Body)
		must(t, e)
		var v struct {
			Model    string
			Messages []struct {
				Role    string
				Content json.RawMessage
			}
		}
		must(t, json.Unmarshal(data, &v))
		if v.Model != p.Model || len(v.Messages) != 2 || v.Messages[1].Role != "user" || bytes.Contains(data, []byte("enable_thinking")) || bytes.Contains(data, []byte("response_format")) || bytes.Contains(data, []byte("temperature")) {
			t.Error("non-portable parameters")
		}
		if calls == 2 || calls == 4 {
			if !strings.HasPrefix(string(v.Messages[1].Content), "\"") || !bytes.Contains(data, []byte("文本输入")) {
				t.Error("text must be a string")
			}
		} else if !bytes.Contains(data, []byte("data:image/jpeg;base64,")) || !bytes.Contains(data, []byte("image_url")) {
			t.Error("no image")
		}
		if calls == 4 {
			return &http.Response{StatusCode: 401, Body: io.NopCloser(strings.NewReader(key))}, nil
		}
		w := httptest.NewRecorder()
		ok(w, map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": "```json\n{\"actions\":[{\"name\":\"模拟样本\",\"qty\":2,\"op\":\"add\",\"unit\":\"盒\"}]}\n```"}}}})
		return w.Result(), nil
	})
	test := c.call(t, "provider/test", p)
	if test.Code != 200 || !strings.Contains(test.Body.String(), `"counted":true`) || a.provider().Key != "" {
		t.Fatal("test saved settings or failed", test.Code, test.Body.String())
	}
	settings := func(p Provider) *httptest.ResponseRecorder {
		return c.call(t, "settings", map[string]any{"days": 30, "provider": p})
	}
	saved := settings(p)
	if saved.Code != 200 || strings.Contains(saved.Body.String(), key) || strings.Contains(c.call(t, "settings", nil).Body.String(), key) {
		t.Fatal("save failed or exposed key")
	}
	p.Key = ""
	p.BaseURL = "https://api.example.com/compatible-mode/v1"
	p.Model = "new-name"
	if settings(p).Code != 200 || a.provider().Key != key {
		t.Fatal("lost same service key")
	}
	if c.call(t, "recognize", map[string]any{"text": "文本输入"}).Code != 200 {
		t.Fatal("text")
	}
	var photo map[string]string
	must(t, json.Unmarshal(c.call(t, "staging", sampleJPEG(t)).Body.Bytes(), &photo))
	got := c.call(t, "recognize", map[string]any{"photos": []string{photo["key"]}})
	if got.Code != 200 || !strings.Contains(got.Body.String(), `"qty":2`) {
		t.Fatal("vision", got.Body.String())
	}
	p.BaseURL = "https://other.example.com/v1"
	if settings(p).Code != 400 || c.call(t, "provider/test", p).Code != 400 || calls != 3 {
		t.Fatal("credential forwarded")
	}
	errResult := c.call(t, "recognize", map[string]any{"text": "文本输入"})
	if errResult.Code != 502 || strings.Contains(errResult.Body.String(), key) || !strings.Contains(errResult.Body.String(), "401") {
		t.Fatal("upstream error not handled")
	}
	if settings(Provider{}).Code != 200 || a.provider().Key != "" {
		t.Fatal("disable")
	}
	all, e := a.list()
	must(t, e)
	if len(all) != 0 {
		t.Fatal("unexpected inventory changes")
	}
}

func TestExtractJSON(t *testing.T) {
	cases := []string{
		`<think>先分析一下药品</think>{"actions":[{"name":"美林","op":"add","qty":1}]}`,
		"好的，提取结果如下：\n```json\n{\"actions\":[{\"name\":\"美林\",\"op\":\"add\",\"qty\":1}]}\n```\n请核对。",
		`结果：{"actions":[{"name":"美林","op":"edit","place":"卧室"}]} 以上。`,
	}
	for _, raw := range cases {
		out := extractJSON(raw)
		var d struct {
			Actions []map[string]any `json:"actions"`
		}
		if err := json.Unmarshal([]byte(out), &d); err != nil || len(d.Actions) != 1 {
			t.Fatalf("failed to extract JSON from %q -> %q (%v)", raw, out, err)
		}
	}
}

func TestDecodeContentParts(t *testing.T) {
	raw := json.RawMessage(`[{"type":"text","text":"{\"actions\":[{\"name\":\"布地奈德\",\"op\":\"add\",\"qty\":1}]}"}]`)
	got, err := decodeContent(raw)
	if err != nil || !strings.Contains(got, "布地奈德") {
		t.Fatalf("decodeContent array failed: %q %v", got, err)
	}
}
