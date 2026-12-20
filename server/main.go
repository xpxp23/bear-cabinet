package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	_ "time/tzdata"
)

const build = "1.2.0"

type App struct {
	db              *sql.DB
	dir, web, agent string
	lan             netip.Prefix
	host            string
	backup          sync.Mutex
	ai              chan struct{}
	compatible      http.RoundTripper
	authMu          sync.Mutex
	authFails       map[string][]time.Time
}

func hash(s string) string { v := sha256.Sum256([]byte(s)); return hex.EncodeToString(v[:]) }
func random(n int) string {
	v := make([]byte, n)
	if _, e := rand.Read(v); e != nil {
		panic(e)
	}
	return hex.EncodeToString(v)
}
func newApp(dir, web, agent string) (*App, error) {
	db, e := openDB(dir)
	if e != nil {
		return nil, e
	}
	a := &App{db: db, dir: dir, web: web, ai: make(chan struct{}, 1)}
	a.compatible = a.compatibleTransport()
	if len(agent) >= 32 {
		a.agent = hash(agent)
	}
	return a, nil
}
func main() {
	addr := flag.String("listen", "127.0.0.1:8088", "listen IP and port")
	cidr := flag.String("lan", "", "trusted LAN CIDR, required for non-loopback")
	dir := flag.String("data", ".local/data", "persistent data directory")
	web := flag.String("web", "web/dist", "Vite dist path")
	flag.Parse()
	zone, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		log.Fatal(err)
	}
	time.Local = zone
	a, e := newApp(*dir, *web, os.Getenv("CABINET_AGENT_TOKEN"))
	if e != nil {
		log.Fatal(e)
	}
	defer a.db.Close()
	a.host = *addr
	host, _, e := net.SplitHostPort(*addr)
	if e != nil {
		log.Fatal(e)
	}
	if *cidr != "" {
		a.lan, e = netip.ParsePrefix(*cidr)
		if e != nil || !a.lan.Addr().IsPrivate() || a.lan.Bits() < 16 {
			log.Fatal("use a private household network")
		}
	}
	if !net.ParseIP(host).IsLoopback() && !a.lan.IsValid() {
		log.Fatal("specify -lan CIDR first")
	}
	_ = mime.AddExtensionType(".wasm", "application/wasm")
	_ = mime.AddExtensionType(".mjs", "text/javascript; charset=utf-8")
	srv := &http.Server{Addr: *addr, Handler: a.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 75 * time.Second, WriteTimeout: 120 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 32768}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	go a.daily(ctx)
	log.Print("小熊药箱 ", build, "  ", *addr)
	if e = srv.ListenAndServe(); e != nil && e != http.ErrServerClosed {
		log.Fatal(e)
	}
}
func send(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
func ok(w http.ResponseWriter, body any) { send(w, 200, body) }
func fail(w http.ResponseWriter, status int, msg string) {
	send(w, status, map[string]string{"error": msg})
}
func internal(w http.ResponseWriter, e error) {
	log.Print("storage: ", e)
	fail(w, 500, "保存或读取失败，请检查玩客云存储空间")
}
func readBody(w http.ResponseWriter, r *http.Request, dst any, max int64) bool {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		fail(w, 415, "请使用 JSON")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, max))
	dec.DisallowUnknownFields()
	if e := dec.Decode(dst); e != nil || dec.Decode(new(any)) != io.EOF {
		fail(w, 400, "数据格式或数量不对，请检查后再试")
		return false
	}
	return true
}
func ip(r *http.Request) netip.Addr {
	h, _, _ := net.SplitHostPort(r.RemoteAddr)
	v, _ := netip.ParseAddr(h)
	return v.Unmap()
}
func (a *App) isAgent(r *http.Request) bool {
	key := r.Header.Get("Authorization")
	return a.agent != "" && strings.HasPrefix(key, "Bearer ") && subtle.ConstantTimeCompare([]byte(hash(key[7:])), []byte(a.agent)) == 1
}
func (a *App) itemsETag(today string, days int) string {
	var maxID int64
	_ = a.db.QueryRow("SELECT COALESCE(MAX(id), 0) FROM events").Scan(&maxID)
	return fmt.Sprintf(`W/"%d-%s-%d-%s"`, maxID, today, days, build)
}
func (a *App) routes() http.Handler {
	api := http.NewServeMux()
	api.HandleFunc("GET /api/items", func(w http.ResponseWriter, r *http.Request) {
		today := time.Now().Format(time.DateOnly)
		days := a.days()
		tag := a.itemsETag(today, days)
		w.Header().Set("ETag", tag)
		if r.Header.Get("If-None-Match") == tag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		items, e := a.list()
		if e != nil {
			internal(w, e)
			return
		}
		ok(w, map[string]any{"items": items, "today": today, "days": days, "build": build})
	})
	api.HandleFunc("GET /api/history", func(w http.ResponseWriter, r *http.Request) {
		before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
		list, e := a.events(before, 40)
		if e != nil {
			internal(w, e)
			return
		}
		ok(w, list)
	})
	for _, path := range []string{"/api/changes", "/api/undo"} {
		api.HandleFunc("POST "+path, a.mutate)
	}
	api.HandleFunc("GET /api/photos/{key}", a.photo)
	api.HandleFunc("GET /api/reference/{id}", a.reference)
	api.HandleFunc("POST /api/photos", a.upload)
	api.HandleFunc("POST /api/staging", a.upload)
	api.HandleFunc("GET /api/settings", a.settings)
	api.HandleFunc("POST /api/settings", a.saveSettings)
	api.HandleFunc("POST /api/recognize", a.recognize)
	api.HandleFunc("POST /api/provider/test", a.testProvider)
	api.HandleFunc("POST /api/backup", a.backupNow)
	api.HandleFunc("GET /api/export", a.export)
	api.HandleFunc("POST /api/import", a.importArchive)
	api.HandleFunc("POST /api/password", a.changePassword)
	api.HandleFunc("GET /api/family-access", a.familyAccess)
	api.HandleFunc("POST /api/family-access", a.familyAccess)
	files := http.FileServer(http.Dir(a.web))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lan := a.isLAN(r)
		hasPass := a.hasPassword()
		if !lan && !hasPass {
			fail(w, 403, "仅限家庭网络（如需外网或端口转发访问，请先在局域网内设置访问密码）")
			return
		}
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://image.39.net https://pimg.39.net; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
		w.Header().Set("Cache-Control", "no-store")
		path := r.URL.Path
		if !strings.HasPrefix(path, "/api/") {
			if path != "/" && strings.HasSuffix(path, "/") {
				http.NotFound(w, r)
				return
			}
			if strings.HasPrefix(path, "/assets/") {
				w.Header().Set("Cache-Control", "public,max-age=31536000,immutable")
			} else if strings.HasPrefix(path, "/media/") || strings.HasPrefix(path, "/ocr/") {
				w.Header().Set("Cache-Control", "private,max-age=604800")
			}
			files.ServeHTTP(w, r)
			return
		}
		if orig := r.Header.Get("Origin"); orig != "" {
			u, e := url.Parse(orig)
			fwdHost := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Host"), ",")[0])
			hostMatch := strings.EqualFold(u.Host, r.Host) || (fwdHost != "" && strings.EqualFold(u.Host, fwdHost))
			if e != nil || !hostMatch || (u.Scheme != "http" && u.Scheme != "https") {
				fail(w, 403, "请在药箱内打开")
				return
			}
		}
		if r.Method != "GET" && r.Header.Get("X-Cabinet") != "1" && !a.isAgent(r) {
			fail(w, 403, "请求无效")
			return
		}
		if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			fail(w, 403, "请在家庭药箱内操作")
			return
		}
		if path == "/api/session" && r.Method == "GET" {
			access := "remote"
			if lan {
				access = "lan"
			}
			ok(w, map[string]any{
				"build":         build,
				"access":        access,
				"authRequired":  !lan && hasPass,
				"authenticated": lan || a.validSession(r),
				"hasPassword":   hasPass,
			})
			return
		}
		if (path == "/api/auth/login" || path == "/api/login") && r.Method == "POST" {
			a.login(w, r)
			return
		}
		if path == "/api/auth/logout" && r.Method == "POST" {
			a.logout(w, r)
			return
		}
		if r.Header.Get("Authorization") != "" {
			if !a.isAgent(r) {
				fail(w, 401, "Agent 令牌无效")
				return
			}
			switch path {
			case "/api/items", "/api/history", "/api/changes", "/api/undo":
			default:
				fail(w, 403, "Agent 不可以访问设置或照片")
				return
			}
		}
		if !lan && !a.isAgent(r) && !a.validSession(r) {
			send(w, 401, map[string]any{"error": "请输入访问密码", "authRequired": true})
			return
		}
		api.ServeHTTP(w, r)
	})
}
func (a *App) mutate(w http.ResponseWriter, r *http.Request) {
	var c Change
	var undo int64
	if r.URL.Path == "/api/undo" {
		var in struct {
			ID        int64  `json:"id"`
			RequestID string `json:"requestId"`
		}
		if !readBody(w, r, &in, 1024) {
			return
		}
		undo = in.ID
		c.RequestID = in.RequestID
		if undo <= 0 {
			fail(w, 400, "请选择要撤销的记录")
			return
		}
	} else {
		if !readBody(w, r, &c, 3<<20) {
			return
		}
		if a.isAgent(r) {
			c.Source = "agent"
		} else if c.Source == "undo" || c.Source == "agent" {
			fail(w, 400, "无效来源")
			return
		}
	}
	id, e := a.apply(c, undo)
	if e != nil {
		switch {
		case errors.Is(e, errConflict), errors.Is(e, errMissing):
			fail(w, 409, e.Error())
		case errors.Is(e, errInvalid), strings.Contains(e.Error(), "照片"):
			fail(w, 400, e.Error())
		default:
			internal(w, e)
		}
		return
	}
	ok(w, map[string]any{"id": id})
}
func (a *App) days() int {
	d, e := strconv.Atoi(a.cfg("days"))
	if e != nil || d < 1 || d > 365 {
		return 90
	}
	return d
}
