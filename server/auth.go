package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const sessionCookie = "bear_session"
const sessionTTL = 30 * 24 * time.Hour

func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	prf := func(msg []byte) []byte {
		h := hmac.New(sha256.New, password)
		h.Write(msg)
		return h.Sum(nil)
	}
	numBlocks := (keyLen + sha256.Size - 1) / sha256.Size
	out := make([]byte, 0, numBlocks*sha256.Size)
	buf := make([]byte, len(salt)+4)
	copy(buf, salt)
	for block := 1; block <= numBlocks; block++ {
		binary.BigEndian.PutUint32(buf[len(salt):], uint32(block))
		u := prf(buf)
		t := make([]byte, len(u))
		copy(t, u)
		for i := 1; i < iter; i++ {
			u = prf(u)
			for j := range t {
				t[j] ^= u[j]
			}
		}
		out = append(out, t...)
	}
	return out[:keyLen]
}

func hashPassword(pw string) string {
	saltHex := random(16)
	salt, _ := hex.DecodeString(saltHex)
	dk := pbkdf2SHA256([]byte(pw), salt, 100000, 32)
	return "pbkdf2$100000$" + saltHex + "$" + hex.EncodeToString(dk)
}

func verifyPassword(stored, pw string) bool {
	parts := strings.Split(stored, "$")
	if len(parts) != 4 || parts[0] != "pbkdf2" {
		return false
	}
	iter, err := strconv.Atoi(parts[1])
	if err != nil || iter < 10000 || iter > 500000 {
		return false
	}
	salt, err1 := hex.DecodeString(parts[2])
	want, err2 := hex.DecodeString(parts[3])
	if err1 != nil || err2 != nil || len(salt) < 8 || len(want) != 32 {
		return false
	}
	got := pbkdf2SHA256([]byte(pw), salt, iter, len(want))
	return subtle.ConstantTimeCompare(got, want) == 1
}

func (a *App) hasPassword() bool {
	return a.cfg("remote_pass") != ""
}

func (a *App) isLANAddr(addr netip.Addr) bool {
	return addr.IsValid() && (addr.IsLoopback() || a.lan.Contains(addr))
}

func firstForwardedIP(raw string) netip.Addr {
	first := strings.TrimSpace(strings.Split(raw, ",")[0])
	if first == "" {
		return netip.Addr{}
	}
	if h, _, err := net.SplitHostPort(first); err == nil {
		first = h
	}
	first = strings.Trim(first, "[]")
	addr, _ := netip.ParseAddr(first)
	return addr.Unmap()
}

// isLAN returns true only for direct household LAN / loopback requests without external forwarding or host mismatch.
func (a *App) isLAN(r *http.Request) bool {
	remote := ip(r)
	if !a.isLANAddr(remote) {
		return false
	}
	if r.Header.Get("CF-Connecting-IP") != "" || r.Header.Get("Forwarded") != "" {
		return false
	}
	for _, hdr := range []string{"X-Forwarded-For", "X-Real-IP"} {
		if v := strings.TrimSpace(r.Header.Get(hdr)); v != "" {
			fwd := firstForwardedIP(v)
			if !a.isLANAddr(fwd) {
				return false
			}
		}
	}
	if a.host != "" && r.Host != a.host {
		bindHost, userPort, _ := net.SplitHostPort(a.host)
		h, port, e := net.SplitHostPort(r.Host)
		if e != nil {
			h = strings.Trim(r.Host, "[]")
			port = ""
		}
		wildcard := bindHost == "" || bindHost == "0.0.0.0" || bindHost == "::"
		portOK := port == userPort || (port == "" && (userPort == "80" || userPort == "443"))
		if wildcard {
			addr, err := netip.ParseAddr(strings.Trim(h, "[]"))
			if !portOK || (h != "localhost" && (err != nil || !a.isLANAddr(addr.Unmap()))) {
				return false
			}
		} else if e != nil || !remote.IsLoopback() || h != "localhost" || port != userPort {
			return false
		}
	}
	return true
}

func (a *App) clientKey(r *http.Request) string {
	remote := ip(r)
	if a.isLANAddr(remote) {
		for _, hdr := range []string{"CF-Connecting-IP", "X-Real-IP", "X-Forwarded-For"} {
			if fwd := firstForwardedIP(r.Header.Get(hdr)); fwd.IsValid() {
				return fwd.String()
			}
		}
	}
	if remote.IsValid() {
		return remote.String()
	}
	return r.RemoteAddr
}

func (a *App) authBlocked(key string) bool {
	a.authMu.Lock()
	defer a.authMu.Unlock()
	if a.authFails == nil {
		return false
	}
	cutoff := time.Now().Add(-10 * time.Minute)
	list := a.authFails[key]
	kept := list[:0]
	for _, t := range list {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(a.authFails, key)
		return false
	}
	a.authFails[key] = kept
	return len(kept) >= 5
}

func (a *App) recordAuthFail(key string) {
	a.authMu.Lock()
	defer a.authMu.Unlock()
	if a.authFails == nil {
		a.authFails = map[string][]time.Time{}
	}
	a.authFails[key] = append(a.authFails[key], time.Now())
}

func (a *App) clearAuthFails(key string) {
	a.authMu.Lock()
	defer a.authMu.Unlock()
	delete(a.authFails, key)
}

func isHTTPS(r *http.Request) bool {
	if r.TLS != nil {
		return true
	}
	proto := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0])
	return strings.EqualFold(proto, "https")
}

func (a *App) createSession(w http.ResponseWriter, r *http.Request) error {
	token := random(32)
	exp := time.Now().Add(sessionTTL).Unix()
	_, _ = a.db.Exec("DELETE FROM auth_sessions WHERE expires<=?", time.Now().Unix())
	if _, err := a.db.Exec("INSERT INTO auth_sessions(token,expires) VALUES(?,?)", hash(token), exp); err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isHTTPS(r),
		MaxAge:   int(sessionTTL.Seconds()),
	})
	return nil
}

func (a *App) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   isHTTPS(r),
		MaxAge:   -1,
	})
}

func (a *App) validSession(r *http.Request) bool {
	c, err := r.Cookie(sessionCookie)
	if err != nil || len(c.Value) < 32 {
		return false
	}
	var exp int64
	if err := a.db.QueryRow("SELECT expires FROM auth_sessions WHERE token=?", hash(c.Value)).Scan(&exp); err != nil {
		return false
	}
	return exp > time.Now().Unix()
}

func (a *App) login(w http.ResponseWriter, r *http.Request) {
	if !a.hasPassword() {
		fail(w, 403, "未设置访问密码，当前仅限家庭网络访问")
		return
	}
	key := a.clientKey(r)
	if a.authBlocked(key) {
		fail(w, 429, "密码错误次数过多，请 10 分钟后再试")
		return
	}
	var input struct {
		Password string `json:"password"`
		Code     string `json:"code"`
	}
	if !readBody(w, r, &input, 4096) {
		return
	}
	pw := input.Password
	if pw == "" {
		pw = input.Code
	}
	if !verifyPassword(a.cfg("remote_pass"), pw) {
		a.recordAuthFail(key)
		fail(w, 401, "访问密码不正确")
		return
	}
	a.clearAuthFails(key)
	if err := a.createSession(w, r); err != nil {
		internal(w, err)
		return
	}
	ok(w, map[string]any{"authenticated": true})
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil && c.Value != "" {
		_, _ = a.db.Exec("DELETE FROM auth_sessions WHERE token=?", hash(c.Value))
	}
	a.clearSessionCookie(w, r)
	ok(w, map[string]any{"ok": true})
}

func (a *App) changePassword(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Current string `json:"current"`
		Next    string `json:"next"`
	}
	if !readBody(w, r, &input, 4096) {
		return
	}
	stored := a.cfg("remote_pass")
	if stored != "" {
		if !a.isLAN(r) || input.Current != "" {
			if !verifyPassword(stored, input.Current) {
				fail(w, 400, "当前密码不正确")
				return
			}
		}
	}
	if input.Next == "" {
		if err := a.saveCfg("remote_pass", ""); err != nil {
			internal(w, err)
			return
		}
		_, _ = a.db.Exec("DELETE FROM auth_sessions")
		a.clearSessionCookie(w, r)
		ok(w, map[string]any{"hasPassword": false})
		return
	}
	n := utf8.RuneCountInString(input.Next)
	if n < 6 || n > 128 || strings.ContainsRune(input.Next, 0) {
		fail(w, 400, "访问密码长度应为 6 至 128 位")
		return
	}
	if err := a.saveCfg("remote_pass", hashPassword(input.Next)); err != nil {
		internal(w, err)
		return
	}
	_, _ = a.db.Exec("DELETE FROM auth_sessions")
	if !a.isLAN(r) {
		if err := a.createSession(w, r); err != nil {
			internal(w, err)
			return
		}
	}
	ok(w, map[string]any{"hasPassword": true})
}
