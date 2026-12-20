package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	_ "modernc.org/sqlite"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// A null quantity means explicitly present, uncounted. Zero is depleted.
type Batch struct {
	ID       string   `json:"id"`
	Qty      *float64 `json:"qty"`
	Expiry   string   `json:"expiry"`
	Opened   string   `json:"opened"`
	Added    string   `json:"added"`
	Lot      string   `json:"lot"`
	Brand    string   `json:"brand,omitempty"`
	Original bool     `json:"original,omitempty"`
}
type Medicine struct {
	ID        string   `json:"id"`
	Version   int64    `json:"version"`
	Name      string   `json:"name"`
	Alias     string   `json:"alias"`
	Spec      string   `json:"spec"`
	Audience  string   `json:"audience"`
	Unit      string   `json:"unit"`
	Place     string   `json:"place"`
	Note      string   `json:"note"`
	Photo     string   `json:"photo"`
	Icon      int      `json:"icon"`
	Reference string   `json:"reference,omitempty"`
	Limit     *float64 `json:"limit"`
	Shopping  bool     `json:"shopping"`
	Batches   []Batch  `json:"batches"`
	Created   int64    `json:"created"`
	Updated   int64    `json:"updated"`
}
type Patch struct {
	ID      string    `json:"id"`
	Version int64     `json:"version"`
	After   *Medicine `json:"after"`
}
type Change struct {
	Patches   []Patch `json:"patches"`
	Source    string  `json:"source"`
	RequestID string  `json:"requestId"`
}
type Delta struct {
	Parent int64     `json:"parent"`
	Before *Medicine `json:"before"`
	After  *Medicine `json:"after"`
}
type Event struct {
	ID      int64   `json:"id"`
	At      int64   `json:"at"`
	Source  string  `json:"source"`
	Changes []Delta `json:"changes"`
	UndoOf  int64   `json:"undoOf"`
	Undone  int64   `json:"undone"`
}

var validID = regexp.MustCompile(`^[a-zA-Z0-9_-]{8,72}$`)
var photoKey = regexp.MustCompile(`^[a-f0-9]{64}\.jpg$`)
var errConflict = errors.New("记录已在其他地方变更，请刷新后再操作")
var errInvalid = errors.New("请检查药名、分类、库存与日期")
var errMissing = errors.New("记录不存在或已撤销")
var errQuantity = errors.New("库存数量必填，请填数字，或选「有」")
var errRequestMismatch = errors.New("请求编号已用于其他修改，请刷新后再试")

func (b *Batch) UnmarshalJSON(data []byte) error {
	type plain Batch
	var v struct {
		*plain
		Qty json.RawMessage `json:"qty"`
	}
	v.plain = (*plain)(b)
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	if len(v.Qty) == 0 {
		return errQuantity
	}
	return json.Unmarshal(v.Qty, &b.Qty)
}
func dateOK(d string, month bool) bool {
	if d == "" {
		return true
	}
	f := "2006-01-02"
	if len(d) == 7 && month {
		f = "2006-01"
	}
	v, e := time.Parse(f, d)
	return e == nil && v.Year() > 1900 && v.Year() < 2200
}
func validNum(n *float64) bool { return n == nil || (*n >= 0 && *n <= 9999999) }
func (a *App) validate(m *Medicine) error {
	m.Name = strings.TrimSpace(m.Name)
	m.Unit = strings.TrimSpace(m.Unit)
	if !validID.MatchString(m.ID) || m.Name == "" || m.Unit == "" || !validNum(m.Limit) || m.Icon < 0 || m.Icon > 8 {
		return errInvalid
	}
	if m.Audience != "child" && m.Audience != "adult" && m.Audience != "both" {
		return errInvalid
	}
	for _, entry := range []struct {
		s string
		n int
	}{{m.Name, 80}, {m.Unit, 12}, {m.Note, 1000}, {m.Place, 100}, {m.Spec, 100}, {m.Alias, 100}} {
		if utf8.RuneCountInString(entry.s) > entry.n || strings.ContainsRune(entry.s, 0) {
			return errInvalid
		}
	}
	if m.Reference != "" && m.Reference != "icon" && !drugLink.MatchString(m.Reference) {
		return errInvalid
	}
	if m.Photo != "" {
		if !photoKey.MatchString(m.Photo) {
			return errInvalid
		}
		if _, err := os.Stat(filepath.Join(a.dir, "photos", m.Photo)); err != nil {
			return errors.New("找不到药品照片，请重新上传")
		}
	}
	if len(m.Batches) == 0 || len(m.Batches) > 120 {
		return errInvalid
	}
	ids := map[string]bool{}
	for i := range m.Batches {
		b := &m.Batches[i]
		if !validID.MatchString(b.ID) || ids[b.ID] || !validNum(b.Qty) || !dateOK(b.Expiry, true) || !dateOK(b.Opened, false) || !dateOK(b.Added, false) || len(b.Lot) > 180 || utf8.RuneCountInString(b.Brand) > 60 || strings.ContainsRune(b.Brand, 0) {
			return errInvalid
		}
		if b.Added == "" {
			b.Added = time.Now().Format(time.DateOnly)
		}
		ids[b.ID] = true
	}
	return nil
}
func openDB(dir string) (*sql.DB, error) {
	for _, d := range []string{"photos", "backups", "staging"} {
		if err := os.MkdirAll(filepath.Join(dir, d), 0700); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, "cabinet.db"))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA cache_size=-1536;
 CREATE TABLE IF NOT EXISTS medicines(id TEXT PRIMARY KEY, version INTEGER NOT NULL, body TEXT);
 CREATE TABLE IF NOT EXISTS heads(id TEXT PRIMARY KEY, version INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, source TEXT, changes TEXT, undoOf INTEGER NOT NULL DEFAULT 0, undone INTEGER NOT NULL DEFAULT 0, requestID TEXT UNIQUE, requestHash TEXT NOT NULL DEFAULT '');
 CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY, v TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS auth_sessions(token TEXT PRIMARY KEY, expires INTEGER NOT NULL);`)
	if err != nil {
		db.Close()
		return nil, err
	}
	_, _ = db.Exec("ALTER TABLE events ADD COLUMN requestHash TEXT NOT NULL DEFAULT ''")
	return db, nil
}
func (a *App) cfg(k string) string {
	var v string
	_ = a.db.QueryRow("SELECT v FROM config WHERE k=?", k).Scan(&v)
	return v
}
func (a *App) saveCfg(k, v string) error {
	_, e := a.db.Exec("INSERT OR REPLACE INTO config(k,v) VALUES(?,?)", k, v)
	return e
}
func (a *App) list() ([]Medicine, error) {
	items := []Medicine{}
	rows, e := a.db.Query("SELECT body FROM medicines WHERE body IS NOT NULL ORDER BY version DESC, rowid DESC")
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	for rows.Next() {
		var s []byte
		var m Medicine
		if e = rows.Scan(&s); e != nil {
			return nil, e
		}
		if e = json.Unmarshal(s, &m); e != nil {
			return nil, e
		}
		items = append(items, m)
	}
	return items, rows.Err()
}
func (a *App) events(before int64, limit int) ([]Event, error) {
	if before <= 0 {
		before = 1 << 62
	}
	result := []Event{}
	rows, e := a.db.Query("SELECT id,at,source,changes,undoOf,undone FROM events WHERE id < ? ORDER BY id DESC LIMIT ?", before, limit)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	for rows.Next() {
		var v Event
		var changes []byte
		if e = rows.Scan(&v.ID, &v.At, &v.Source, &changes, &v.UndoOf, &v.Undone); e != nil {
			return nil, e
		}
		if e = json.Unmarshal(changes, &v.Changes); e != nil {
			return nil, e
		}
		result = append(result, v)
	}
	return result, rows.Err()
}
func requestDigest(c Change, undo int64) string {
	patches := make([]Patch, len(c.Patches))
	for i, p := range c.Patches {
		patches[i] = p
		if p.After != nil {
			copied := *p.After
			copied.Version = 0
			copied.Updated = 0
			copied.Created = 0
			copied.Batches = append([]Batch(nil), p.After.Batches...)
			patches[i].After = &copied
		}
	}
	reqSig, _ := json.Marshal(struct {
		Undo    int64   `json:"undo"`
		Source  string  `json:"source"`
		Patches []Patch `json:"patches"`
	}{Undo: undo, Source: c.Source, Patches: patches})
	return hash(string(reqSig))
}
func (a *App) apply(c Change, undo int64) (int64, error) {
	if !validID.MatchString(c.RequestID) {
		return 0, errInvalid
	}
	tx, e := a.db.Begin()
	if e != nil {
		return 0, e
	}
	defer tx.Rollback()
	parents := map[string]int64{}
	reqHash := requestDigest(c, undo)
	var previous int64
	var prevHash string
	e = tx.QueryRow("SELECT id, requestHash FROM events WHERE requestID=?", c.RequestID).Scan(&previous, &prevHash)
	if e == nil {
		if prevHash != "" && prevHash != reqHash {
			return 0, errRequestMismatch
		}
		return previous, nil
	}
	if e != sql.ErrNoRows {
		return 0, e
	}
	if undo > 0 {
		var packed []byte
		e = tx.QueryRow("SELECT changes FROM events WHERE id=? AND undone=0 AND undoOf=0", undo).Scan(&packed)
		if e == sql.ErrNoRows {
			return 0, errMissing
		}
		if e != nil {
			return 0, e
		}
		var prev []Delta
		if e = json.Unmarshal(packed, &prev); e != nil {
			return 0, e
		}
		c.Source = "undo"
		c.Patches = nil
		for _, d := range prev {
			m := d.After
			if m == nil {
				m = d.Before
			}
			parents[m.ID] = d.Parent
			c.Patches = append(c.Patches, Patch{m.ID, undo, d.Before})
		}
	}
	if len(c.Patches) == 0 || len(c.Patches) > 500 {
		return 0, errInvalid
	}
	switch c.Source {
	case "manual", "quick", "photo", "text", "voice", "agent", "import", "ai", "undo", "shopping":
	default:
		return 0, errInvalid
	}
	now := time.Now().UnixMilli()
	res, e := tx.Exec("INSERT INTO events(at,source,undoOf,requestID,requestHash) VALUES(?,?,?,?,?)", now, c.Source, undo, c.RequestID, reqHash)
	if e != nil {
		return 0, e
	}
	id, e := res.LastInsertId()
	if e != nil {
		return 0, e
	}
	changes := []Delta{}
	seen := map[string]bool{}
	for _, p := range c.Patches {
		if !validID.MatchString(p.ID) || seen[p.ID] {
			return 0, errInvalid
		}
		seen[p.ID] = true
		var old []byte
		var ver int64
		e = tx.QueryRow("SELECT body,version FROM medicines WHERE id=?", p.ID).Scan(&old, &ver)
		if e != nil && e != sql.ErrNoRows {
			return 0, e
		}
		// Device edits compare the monotonic revision. Undo follows the logical
		// change chain, so two consecutive undo actions work without permitting stale writes.
		var parent int64
		e = tx.QueryRow("SELECT version FROM heads WHERE id=?", p.ID).Scan(&parent)
		if e != nil && e != sql.ErrNoRows {
			return 0, e
		}
		if e == sql.ErrNoRows {
			parent = ver
		}
		if undo > 0 {
			ver = parent
		}
		if ver != p.Version || (len(old) == 0 && ver != 0 && undo == 0 && c.Source != "import") {
			return 0, errConflict
		}
		var before *Medicine
		if len(old) > 0 {
			if e = json.Unmarshal(old, &before); e != nil {
				return 0, e
			}
		}
		head := id
		if undo > 0 {
			head = parents[p.ID]
		}
		if _, e = tx.Exec("INSERT OR REPLACE INTO heads(id,version) VALUES(?,?)", p.ID, head); e != nil {
			return 0, e
		}
		var body any
		var after *Medicine
		if p.After != nil {
			copied := *p.After
			copied.Batches = append([]Batch(nil), p.After.Batches...)
			after = &copied
			if after.ID != p.ID {
				return 0, errInvalid
			}
			if e = a.validate(after); e != nil {
				return 0, e
			}
			after.Version = id
			after.Updated = now
			if before != nil {
				after.Created = before.Created
			} else if undo == 0 && (c.Source != "import" || after.Created <= 0) {
				after.Created = now
			}
			raw, err := json.Marshal(after)
			if err != nil {
				return 0, err
			}
			body = string(raw)
		} else if before == nil {
			return 0, errMissing
		}
		_, e = tx.Exec("INSERT OR REPLACE INTO medicines(id,version,body) VALUES(?,?,?)", p.ID, id, body)
		if e != nil {
			return 0, e
		}
		changes = append(changes, Delta{parent, before, after})
	}
	data, e := json.Marshal(changes)
	if e != nil {
		return 0, e
	}
	if _, e = tx.Exec("UPDATE events SET changes=? WHERE id=?", string(data), id); e != nil {
		return 0, e
	}
	if undo != 0 {
		if _, e = tx.Exec("UPDATE events SET undone=? WHERE id=?", id, undo); e != nil {
			return 0, e
		}
	}
	if e = tx.Commit(); e != nil {
		return 0, fmt.Errorf("commit: %w", e)
	}
	for _, p := range c.Patches {
		if p.After != nil {
			p.After.Version = id
		}
	}
	return id, nil
}
