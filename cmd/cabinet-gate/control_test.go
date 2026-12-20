package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

const oldFixture = "fixture-old-AAA_0123456789"
const newFixture = "fixture-new-BBB_9876543210"

func rotateTest(s *codeState, old, next string) int {
	b, _ := json.Marshal(map[string]string{"current": old, "next": next})
	w := httptest.NewRecorder()
	s.control().ServeHTTP(w, httptest.NewRequest("POST", "http://local/rotate", strings.NewReader(string(b))))
	return w.Code
}
func loginTest(g http.Handler, code string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", "/_access", strings.NewReader(code))
	r.Host = "house.example:443"
	r.Header.Set("Origin", "https://house.example:443")
	r.Header.Set("X-Bear", "1")
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	return w
}
func TestRotatePersistsAndRevokes(t *testing.T) {
	d := t.TempDir()
	s, err := openCodeState(oldFixture, d)
	if err != nil {
		t.Fatal(err)
	}
	handler := gateway("house.example:443", "192.168.77.10:8786", s)
	oldLogin := loginTest(handler, oldFixture)
	if oldLogin.Code != 204 {
		t.Fatal(oldLogin.Code)
	}
	if status := rotateTest(s, "definitely wrong", newFixture); status != 403 {
		t.Fatal(status)
	}
	if status := rotateTest(s, oldFixture, "1234"); status != 400 {
		t.Fatal(status)
	}
	if status := rotateTest(s, oldFixture, newFixture); status != 200 {
		t.Fatal(status)
	}
	if status := loginTest(handler, oldFixture).Code; status != 401 {
		t.Fatal(status)
	}
	newLogin := loginTest(handler, newFixture)
	if newLogin.Code != 204 {
		t.Fatal(newLogin.Code)
	}
	r := httptest.NewRequest("GET", "/api/items", nil)
	r.Host = "house.example:443"
	r.AddCookie(oldLogin.Result().Cookies()[0])
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatal(w.Code)
	}
	reloaded, err := openCodeState(oldFixture, d)
	if err != nil || reloaded.value() != newFixture {
		t.Fatal("saved code was not reloaded")
	}
	for _, method := range []string{"GET", "POST"} {
		req := httptest.NewRequest(method, "/api/family-access", nil)
		req.Host = "house.example:443"
		req.AddCookie(newLogin.Result().Cookies()[0])
		req.Header.Set("Origin", "https://house.example:443")
		req.Header.Set("X-Cabinet", "1")
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, req)
		if out.Code != 403 {
			t.Fatalf("public %s = %d", method, out.Code)
		}
	}
}
func TestRotationSaveFailureDoesNotChangeActiveCode(t *testing.T) {
	s := &codeState{code: oldFixture, file: filepath.Join(t.TempDir(), "absent", "access-code")}
	if st := rotateTest(s, oldFixture, newFixture); st != 503 {
		t.Fatal(st)
	}
	if s.value() != oldFixture {
		t.Fatal("code changed after failed persistence")
	}
}
