package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const completionPath = "/chat/completions"

var badBase = errors.New("请填写 HTTPS 的 Base URL，或同一家庭网段内的模型服务器 IP 地址，不要附带密钥或查询参数")

func (p Provider) endpoint() string {
	if p.Service != "compatible" {
		return endpoints[p.Service]
	}
	if p.BaseURL == "" {
		return ""
	}
	if strings.HasSuffix(p.BaseURL, completionPath) {
		return p.BaseURL
	}
	return p.BaseURL + completionPath
}

func publicIP(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() || addr.IsLoopback() || addr.Zone() != "" {
		return false
	}
	if addr.Is6() {
		return netip.MustParsePrefix("2000::/3").Contains(addr)
	}
	return !netip.MustParsePrefix("0.0.0.0/8").Contains(addr) && !netip.MustParsePrefix("100.64.0.0/10").Contains(addr) && !netip.MustParsePrefix("198.18.0.0/15").Contains(addr) && !netip.MustParsePrefix("240.0.0.0/4").Contains(addr)
}

// Local model servers must be selected explicitly by their numeric household address.
// A public hostname is never allowed to resolve to a private address at connection time.
func (a *App) modelLAN(addr netip.Addr) bool {
	host, _, _ := net.SplitHostPort(a.host)
	self, _ := netip.ParseAddr(host)
	return addr.IsPrivate() && addr.Zone() == "" && a.lan.Contains(addr) && addr != self && addr != a.lan.Masked().Addr()
}
func (a *App) normalizeBase(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, e := url.Parse(raw)
	if e != nil || len(raw) > 700 || u.User != nil || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") || strings.ContainsAny(raw, "?#%\\") || strings.IndexFunc(raw, unicode.IsSpace) >= 0 {
		return "", badBase
	}
	if port := u.Port(); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			return "", badBase
		}
	}
	u.Host = strings.ToLower(u.Host)
	host := strings.TrimSuffix(u.Hostname(), ".")
	addr, err := netip.ParseAddr(host)
	local := err == nil && a.modelLAN(addr)
	if !local && (u.Scheme != "https" || err == nil && !publicIP(addr) || err != nil && (!strings.Contains(host, ".") || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local"))) {
		return "", badBase
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return "", badBase
	}
	for _, s := range strings.Split(u.Path, "/") {
		if s == ".." || s == "." {
			return "", badBase
		}
	}
	u.Path = strings.TrimRight(u.Path, "/")
	if u.Path == "" {
		u.Path = "/v1"
	}
	if u.Path != completionPath {
		u.Path = strings.TrimSuffix(u.Path, completionPath)
	}
	return u.String(), nil
}

func (a *App) compatibleTransport() http.RoundTripper {
	return &http.Transport{TLSHandshakeTimeout: 10 * time.Second, IdleConnTimeout: 30 * time.Second, MaxIdleConns: 2, MaxResponseHeaderBytes: 64 << 10,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, e := net.SplitHostPort(address)
			if e != nil {
				return nil, e
			}
			literal, _ := netip.ParseAddr(host)
			addrs, e := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if e != nil {
				return nil, e
			}
			dial := net.Dialer{Timeout: 7 * time.Second}
			for _, addr := range addrs {
				addr = addr.Unmap()
				if !publicIP(addr) && !(literal == addr && a.modelLAN(addr)) {
					continue
				}
				c, err := dial.DialContext(ctx, network, net.JoinHostPort(addr.String(), port))
				if err == nil {
					return c, nil
				}
			}
			return nil, badBase
		},
	}
}

// Reuse a saved key only for its exact service and outgoing destination.
func (a *App) prepareProvider(p *Provider) error {
	p.Model = strings.TrimSpace(p.Model)
	p.Key = strings.TrimSpace(p.Key)
	if p.Service == "compatible" {
		norm, e := a.normalizeBase(p.BaseURL)
		if e != nil {
			return e
		}
		p.BaseURL = norm
	} else {
		p.BaseURL = ""
	}
	if p.endpoint() == "" {
		return errors.New("请选择已支持的识别服务")
	}
	if p.Key == "" {
		old := a.provider()
		if p.Service != old.Service || p.endpoint() != old.endpoint() {
			return errors.New("服务或地址已更改，请重新输入 API 密钥")
		}
		p.Key = old.Key
	}
	if p.Key == "" || len(p.Key) > 2048 || strings.IndexFunc(p.Key, func(r rune) bool { return r < 33 || r > 126 }) >= 0 || p.Model == "" || len(p.Model) > 250 || strings.IndexFunc(p.Model, unicode.IsControl) >= 0 {
		return errors.New("请检查模型名称和 API 密钥")
	}
	return nil
}
