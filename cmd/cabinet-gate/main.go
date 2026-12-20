// Optional household HTTPS gateway. The tunnel terminates TLS on the same host.
package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	_ "embed"
	"encoding/base64"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
)

//go:embed login.html
var login string

const cookieName = "__Host-bearhouse"
const lifetime = 60 * 24 * time.Hour

type gate struct {
	host  string
	codes *codeState
	proxy http.Handler
}

func (g gate) ticket(secret string, expires int64) string {
	t := strconv.FormatInt(expires, 10)
	mac := hmac.New(sha256.New, []byte(secret))
	fmt.Fprintf(mac, "bear-v1|%s|%s", g.host, t)
	return t + "." + base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}
func (g gate) authenticated(r *http.Request, secret string) bool {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	s, _, ok := strings.Cut(c.Value, ".")
	exp, e := strconv.ParseInt(s, 10, 64)
	return ok && e == nil && exp > time.Now().Unix() && hmac.Equal([]byte(c.Value), []byte(g.ticket(secret, exp)))
}
func deny(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	fmt.Fprintf(w, "{\"error\":%q}", msg)
}
func (g gate) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Cache-Control", "no-store")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Frame-Options", "DENY")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Strict-Transport-Security", "max-age=86400")
	p := r.URL.Path
	if !strings.EqualFold(r.Host, g.host) || r.URL.IsAbs() || p != path.Clean(p) || r.URL.RawPath != "" || strings.Contains(p, "\\") {
		deny(w, 403, "请使用家庭外网入口")
		return
	}
	secret := g.codes.value()
	origin := r.Header.Get("Origin")
	if (origin != "" || r.Method == "POST") && origin != "https://"+g.host {
		deny(w, 403, "请在药箱页面操作")
		return
	}
	if r.Method == "POST" && (p == "/_access" || p == "/_leave") {
		if r.Header.Get("X-Bear") != "1" {
			deny(w, 403, "请求无效")
			return
		}
		cookie := &http.Cookie{Name: cookieName, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode, MaxAge: -1}
		if p == "/_access" {
			data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 256))
			if err != nil || subtle.ConstantTimeCompare([]byte(strings.TrimSpace(string(data))), []byte(secret)) != 1 {
				deny(w, 401, "访问码不正确")
				return
			}
			cookie.Expires = time.Now().Add(lifetime)
			cookie.Value = g.ticket(secret, cookie.Expires.Unix())
			cookie.MaxAge = int(lifetime.Seconds())
		}
		http.SetCookie(w, cookie)
		w.WriteHeader(204)
		return
	}
	valid := g.authenticated(r, secret)
	if r.Method == "GET" && (p == "/_login" || !valid && p == "/") {
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
		io.WriteString(w, login)
		return
	}
	if !valid {
		deny(w, 401, "请重新扫码登录药箱")
		return
	}
	if r.Header.Get("Authorization") != "" || r.Header.Get("Sec-Fetch-Site") == "cross-site" && p != "/" {
		deny(w, 403, "请在药箱页面操作")
		return
	}
	allow := false
	switch r.Method {
	case "GET", "HEAD":
		switch p {
		case "/", "/mark.svg", "/icon.png", "/api/items", "/api/session", "/api/history", "/api/settings":
			allow = true
		default:
			for _, prefix := range []string{"/assets/", "/media/", "/ocr/", "/api/photos/", "/api/reference/"} {
				if strings.HasPrefix(p, prefix) {
					allow = true
					break
				}
			}
		}
	case "POST":
		switch p {
		case "/api/changes", "/api/undo", "/api/photos", "/api/staging", "/api/recognize":
			allow = r.Header.Get("X-Cabinet") == "1"
		}
		r.Body = http.MaxBytesReader(w, r.Body, 3<<20)
	}
	if !allow {
		deny(w, 403, "管理设置和完整备份请在家庭 Wi-Fi 下操作")
		return
	}
	g.proxy.ServeHTTP(w, r)
}

func gateway(host, target string, codes *codeState) http.Handler {
	to := &url.URL{Scheme: "http", Host: target}
	pr := &httputil.ReverseProxy{
		Rewrite: func(p *httputil.ProxyRequest) {
			p.SetURL(to)
			p.Out.Host = target
			for _, v := range []string{"Cookie", "Authorization", "Origin", "Referer", "Forwarded", "X-Forwarded-Host", "X-Forwarded-For", "X-Real-IP", "Sec-Fetch-Site"} {
				p.Out.Header.Del(v)
			}
		},
		Transport:      &http.Transport{MaxIdleConns: 4, IdleConnTimeout: 40 * time.Second, ResponseHeaderTimeout: 88 * time.Second},
		ModifyResponse: func(r *http.Response) error { r.Header.Del("Set-Cookie"); return nil },
		ErrorHandler:   func(w http.ResponseWriter, _ *http.Request, _ error) { deny(w, 502, "家庭药箱暂时离线") },
	}
	return gate{host, codes, pr}
}
func main() {
	host, secret, target := os.Getenv("BEAR_PUBLIC_HOST"), os.Getenv("BEAR_ACCESS_CODE"), os.Getenv("BEAR_LAN_ADDR")
	local, err := netip.ParseAddrPort(target)
	_, port, e := net.SplitHostPort(host)
	if len(secret) < 24 || host == "" || e != nil || port == "" || err != nil || !local.Addr().IsPrivate() || local.Port() != 8786 {
		log.Fatal("invalid gateway config")
	}
	dir := os.Getenv("STATE_DIRECTORY")
	codes, err := openCodeState(secret, dir)
	if err != nil {
		log.Fatal("cannot load household access code")
	}
	if dir != "" {
		admin, socket, err := codes.startControl()
		if err != nil {
			log.Fatal("cannot open household gateway control socket")
		}
		defer socket.Close()
		go func() {
			if err := admin.Serve(socket); err != nil && err != http.ErrServerClosed {
				log.Fatal("household gateway control stopped")
			}
		}()
	}
	srv := http.Server{Addr: "127.0.0.1:18786", Handler: gateway(host, target, codes), ReadHeaderTimeout: 6 * time.Second, ReadTimeout: 70 * time.Second, WriteTimeout: 110 * time.Second, IdleTimeout: 65 * time.Second, MaxHeaderBytes: 32 << 10}
	log.Fatal(srv.ListenAndServe())
}
