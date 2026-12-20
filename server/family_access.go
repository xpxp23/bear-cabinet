package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var gatewayAdmin = &http.Client{
	Timeout:       5 * time.Second,
	CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", "/run/bear-cabinet-gate/admin.sock")
		},
	},
}

type familyCodeChange struct {
	Current string
	Next    string
}

// Control is restricted to same-origin direct LAN use even by an authenticated remote caller.
func (a *App) familyAccess(w http.ResponseWriter, r *http.Request) {
	a.serveFamilyAccess(w, r, gatewayAdmin)
}
func (a *App) serveFamilyAccess(w http.ResponseWriter, r *http.Request, client *http.Client) {
	if !a.isLAN(r) || r.Header.Get("Authorization") != "" {
		fail(w, 403, "请在家庭 Wi-Fi 下打开局域网药箱")
		return
	}
	for _, k := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "X-Forwarded-Port", "X-Real-IP", "CF-Connecting-IP"} {
		if r.Header.Get(k) != "" {
			fail(w, 403, "请使用局域网直连地址")
			return
		}
	}
	var payload []byte
	target := "http://gateway/status"
	if r.Method == "POST" {
		origin, err := url.Parse(r.Header.Get("Origin"))
		scheme := "http"
		if r.TLS != nil {
			scheme = "https"
		}
		if err != nil || origin.Scheme != scheme || !strings.EqualFold(origin.Host, r.Host) ||
			origin.User != nil || origin.Path != "" || origin.RawQuery != "" || origin.Fragment != "" || r.Header.Get("X-Cabinet") != "1" {
			fail(w, 403, "请在药箱设置页修改")
			return
		}
		var input familyCodeChange
		if !readBody(w, r, &input, 1024) {
			return
		}
		payload, _ = json.Marshal(map[string]string{"current": input.Current, "next": input.Next})
		target = "http://gateway/rotate"
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, target, bytes.NewReader(payload))
	if err != nil {
		fail(w, 503, "外网网关暂不可用")
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		if r.Method == "GET" {
			ok(w, map[string]bool{"enabled": false})
			return
		}
		fail(w, 503, "无法确认保存结果。请先用新码验证，不要反复提交")
		return
	}
	defer resp.Body.Close()
	var result struct {
		Enabled bool
		OK      bool
		Error   string
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 2048)).Decode(&result) != nil {
		fail(w, 503, "外网网关未返回有效结果")
		return
	}
	if r.Method == "GET" {
		ok(w, map[string]bool{"enabled": resp.StatusCode == 200 && result.Enabled})
		return
	}
	if resp.StatusCode == 200 && result.OK {
		ok(w, map[string]bool{"ok": true})
		return
	}
	if (resp.StatusCode == 400 || resp.StatusCode == 403 || resp.StatusCode == 503) && result.Error != "" {
		fail(w, resp.StatusCode, result.Error)
		return
	}
	fail(w, 503, "无法确认保存结果。请先用新码验证")
}
