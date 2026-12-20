package main

import (
	"context"
	"encoding/json"
	"golang.org/x/net/html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

type Ref struct {
	Name   string `json:"name"`
	Image  string `json:"image"`
	Source string `json:"source"`
}
type cachedRefs struct {
	At    int64
	Links []Ref
}

var drugLink = regexp.MustCompile(`^https://ypk\.39\.net/[0-9]{3,12}/$`)
var imageLink = regexp.MustCompile(`^https://(image|pimg)\.39\.net/[-A-Za-z0-9_./]+\.(jpg|png|webp|jpeg)$`)
var drugTerm = regexp.MustCompile(`^[\p{Han}a-zA-Z0-9Ⅰ-ⅫⅡ+\-·]{2,36}$`)
var refMu sync.Mutex
var nextQuery time.Time

func splitTitle(s string) (string, string) {
	s = strings.TrimSpace(strings.NewReplacer("（", "(", "）", ")", " ", "").Replace(s))
	main, alias, _ := strings.Cut(s, "(")
	return main, strings.TrimSuffix(alias, ")")
}
func readRefs(reader io.Reader, name, alias string) []Ref {
	links := []Ref{}
	token := html.NewTokenizer(io.LimitReader(reader, 750000))
	var v Ref
	var title bool
	seen := map[string]bool{}
	for {
		t := token.Next()
		if t == html.ErrorToken {
			break
		}
		elem := token.Token()
		switch t {
		case html.StartTagToken, html.SelfClosingTagToken:
			var href, src, class, alt string
			for _, attr := range elem.Attr {
				switch attr.Key {
				case "href":
					href = attr.Val
				case "src":
					src = attr.Val
				case "class":
					class = attr.Val
				case "alt":
					alt = attr.Val
				}
			}
			if elem.Data == "a" {
				v = Ref{}
				if drugLink.MatchString(href) {
					v.Source = href
				}
			}
			if v.Source == "" {
				continue
			}
			if elem.Data == "img" && (class == "commonly-drug-img" || class == "drugs-ul-img") {
				src = strings.Replace(src, "http://", "https://", 1)
				if imageLink.MatchString(src) && !strings.Contains(src, "/dist/") {
					v.Image = src
					v.Name = alt
				}
			}
			if elem.Data == "p" && class == "commonly-drug-title" {
				title = true
				v.Name = ""
			}
		case html.TextToken:
			if title {
				v.Name += strings.TrimSpace(elem.Data)
			}
		case html.EndTagToken:
			if elem.Data == "p" {
				title = false
			}
			if elem.Data == "a" {
				generic, brand := splitTitle(v.Name)
				if v.Image != "" && v.Source != "" && generic == name && !seen[v.Image] && len(v.Name) < 240 && (alias == "" || brand == alias) {
					links = append(links, v)
					seen[v.Image] = true
				}
				title = false
				v = Ref{}
			}
		}
		if len(links) >= 6 {
			break
		}
	}
	return links
}

// Never forward the cabinet, quantity, family tags, addresses or private notes.
// Only the base name is searched. A supplied brand must also match locally.
func (a *App) reference(w http.ResponseWriter, r *http.Request) {
	empty := []Ref{}
	if a.cfg("references") == "off" {
		ok(w, empty)
		return
	}
	var body []byte
	var m Medicine
	if a.db.QueryRow("SELECT body FROM medicines WHERE id=?", r.PathValue("id")).Scan(&body) != nil || json.Unmarshal(body, &m) != nil || m.Photo != "" {
		ok(w, empty)
		return
	}
	name, brand := splitTitle(m.Name)
	if brand == "" {
		alias := strings.FieldsFunc(m.Alias, func(c rune) bool { return strings.ContainsRune("，,、/;； ", c) })
		if len(alias) > 0 {
			brand = alias[0]
		}
	}
	if !drugTerm.MatchString(name) {
		ok(w, empty)
		return
	}
	key := "ref-" + hash(name+"#"+brand)

	// Narrow lock scope: only protect cache read and rate-limit slot reservation,
	// never hold refMu across sleep or external HTTP I/O.
	refMu.Lock()
	var cached cachedRefs
	if json.Unmarshal([]byte(a.cfg(key)), &cached) == nil && time.Now().Unix() < cached.At {
		refMu.Unlock()
		ok(w, cached.Links)
		return
	}
	now := time.Now()
	slot := now
	if nextQuery.After(now) {
		slot = nextQuery
	}
	nextQuery = slot.Add(800 * time.Millisecond)
	refMu.Unlock()

	if wait := time.Until(slot); wait > 0 {
		select {
		case <-r.Context().Done():
			return
		case <-time.After(wait):
		}
	}
	if r.Context().Err() != nil || a.cfg("references") == "off" {
		ok(w, empty)
		return
	}
	// Re-check cache in case another request populated it while we waited.
	refMu.Lock()
	if json.Unmarshal([]byte(a.cfg(key)), &cached) == nil && time.Now().Unix() < cached.At {
		refMu.Unlock()
		ok(w, cached.Links)
		return
	}
	refMu.Unlock()

	ctx, cancel := context.WithTimeout(r.Context(), 7*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://ypk.39.net/search/"+url.PathEscape(name)+"/", nil)
	req.Header.Set("User-Agent", "FamilyCabinet/1.0 (household package reference)")
	client := http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	ttl := time.Hour
	cached.Links = empty
	if e == nil {
		defer res.Body.Close()
		if res.StatusCode == 200 {
			cached.Links = readRefs(res.Body, name, brand)
			if len(cached.Links) > 0 {
				ttl = 7 * 24 * time.Hour
			} else {
				ttl = 24 * time.Hour
			}
		}
	}
	if r.Context().Err() != nil {
		return
	}
	cached.At = time.Now().Add(ttl).Unix()
	packed, _ := json.Marshal(cached)
	refMu.Lock()
	_ = a.saveCfg(key, string(packed))
	refMu.Unlock()
	ok(w, cached.Links)
}
