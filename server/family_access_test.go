package main

import (
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
)

func TestFamilyAccessRequiresDirectSameOriginLAN(t *testing.T) {
	a := &App{lan: netip.MustParsePrefix("192.168.77.0/24"), host: "192.168.77.10:8786"}
	calls := 0
	g := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Method == "GET" {
			w.Write([]byte("{\"enabled\":true}"))
			return
		}
		w.Write([]byte("{\"ok\":true}"))
	}))
	defer g.Close()
	transport := g.Client().Transport
	client := g.Client()
	client.Transport = routeTestTransport{base: transport, host: strings.TrimPrefix(g.URL, "http://")}
	for _, tc := range []struct {
		method, peer, origin, forwarded, token string
		status                                 int
	}{
		{"GET", "192.168.77.5:8888", "", "", "", 200},
		{"POST", "192.168.77.5:8888", "http://192.168.77.10:8786", "", "", 200},
		{"POST", "192.168.77.5:8888", "", "", "", 403},
		{"POST", "192.168.77.5:8888", "https://somewhere.example", "", "", 403},
		{"GET", "192.168.77.5:8888", "", "192.168.77.9", "", 403},
		{"GET", "203.0.113.9:8888", "", "", "", 403},
		{"GET", "192.168.77.5:8888", "", "", "Bearer fixture", 403},
	} {
		req := httptest.NewRequest(tc.method, "http://192.168.77.10:8786/api/family-access", strings.NewReader("{}"))
		req.RemoteAddr = tc.peer
		req.Header.Set("Origin", tc.origin)
		req.Header.Set("X-Cabinet", "1")
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", tc.forwarded)
		req.Header.Set("Authorization", tc.token)
		w := httptest.NewRecorder()
		a.serveFamilyAccess(w, req, client)
		if w.Code != tc.status {
			t.Fatalf("%+v: %d", tc, w.Code)
		}
	}
	if calls != 2 {
		t.Fatalf("unexpected gateway calls: %d", calls)
	}
}

type routeTestTransport struct {
	base http.RoundTripper
	host string
}

func (t routeTestTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	c := r.Clone(r.Context())
	c.URL.Host = t.host
	return t.base.RoundTrip(c)
}
