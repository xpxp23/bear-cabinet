package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

const controlSocket = "/run/bear-cabinet-gate/admin.sock"
const storedCode = "access-code"

var validCode = regexp.MustCompile("^[A-Za-z0-9_-]{24,64}$")

type codeState struct {
	mu         sync.RWMutex
	code, file string
}

func openCodeState(initial, dir string) (*codeState, error) {
	s := &codeState{code: initial}
	if dir == "" {
		return s, nil
	}
	s.file = filepath.Join(dir, storedCode)
	f, err := os.Open(s.file)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 67))
	if err != nil || !validCode.MatchString(strings.TrimSuffix(string(b), "\n")) {
		return nil, errors.New("invalid saved access code")
	}
	s.code = strings.TrimSuffix(string(b), "\n")
	return s, nil
}
func (s *codeState) value() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.code
}
func (s *codeState) rotate(current, next string) (int, string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !validCode.MatchString(next) || current == next {
		return 400, "新访问码须为 24–64 位字母、数字、短横线或下划线，且不能与旧码相同"
	}
	if subtle.ConstantTimeCompare([]byte(current), []byte(s.code)) != 1 {
		return 403, "当前家庭访问码不正确"
	}
	if err := replaceCode(s.file, next); err != nil {
		return 503, "无法保存新的家庭访问码，原访问码仍然有效"
	}
	s.code = next
	return 200, ""
}
func replaceCode(file, next string) error {
	f, err := os.CreateTemp(filepath.Dir(file), ".access-code-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = io.WriteString(f, next+"\n")
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), file)
}
func (s *codeState) control() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, `{"enabled":true}`)
	})
	mux.HandleFunc("POST /rotate", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
		dec.DisallowUnknownFields()
		var body struct {
			Current string `json:"current"`
			Next    string `json:"next"`
		}
		if err := dec.Decode(&body); err != nil || dec.Decode(&struct{}{}) != io.EOF {
			deny(w, 400, "访问码格式无效")
			return
		}
		status, msg := s.rotate(body.Current, body.Next)
		if status != 200 {
			deny(w, status, msg)
			return
		}
		io.WriteString(w, `{"ok":true}`)
	})
	return mux
}
func (s *codeState) startControl() (*http.Server, net.Listener, error) {
	l, err := net.Listen("unix", controlSocket)
	if err != nil {
		return nil, nil, err
	}
	if err := os.Chmod(controlSocket, 0660); err != nil {
		l.Close()
		return nil, nil, err
	}
	return &http.Server{Handler: s.control(), ReadHeaderTimeout: 2 * time.Second, ReadTimeout: 4 * time.Second, WriteTimeout: 6 * time.Second, MaxHeaderBytes: 4096}, l, nil
}
