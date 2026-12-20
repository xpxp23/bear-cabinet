package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image/jpeg"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const maxPhoto = 1280 * 1024
const maxImportZip = 50 << 20

func (a *App) photo(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if !photoKey.MatchString(key) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeFile(w, r, filepath.Join(a.dir, "photos", key))
}
func (a *App) upload(w http.ResponseWriter, r *http.Request) {
	dir := "photos"
	if r.URL.Path == "/api/staging" {
		dir = "staging"
	}
	f, e := os.CreateTemp(filepath.Join(a.dir, dir), ".upload-")
	if e != nil {
		internal(w, e)
		return
	}
	defer os.Remove(f.Name())
	defer f.Close()
	h := sha256.New()
	n, e := io.Copy(io.MultiWriter(f, h), http.MaxBytesReader(w, r.Body, maxPhoto))
	if e != nil || n < 10 {
		fail(w, 400, "请上传压缩后的药品照片，最大 1.25 MB")
		return
	}
	if _, e = f.Seek(0, 0); e != nil {
		internal(w, e)
		return
	}
	c, e := jpeg.DecodeConfig(f)
	if e != nil || c.Width > 2400 || c.Height > 2400 {
		fail(w, 400, "请使用清晰的 JPG 照片，最长边不超过 2400 像素")
		return
	}
	key := hex.EncodeToString(h.Sum(nil)) + ".jpg"
	if e = f.Sync(); e != nil {
		internal(w, e)
		return
	}
	if e = f.Close(); e != nil {
		internal(w, e)
		return
	}
	if dir == "staging" {
		key = random(32) + ".jpg"
	}
	dest := filepath.Join(a.dir, dir, key)
	if _, e = os.Stat(dest); os.IsNotExist(e) {
		if e = os.Rename(f.Name(), dest); e != nil {
			internal(w, e)
			return
		}
	}
	ok(w, map[string]string{"key": key})
}
func (a *App) backupList() []string {
	list := []string{}
	dir, err := os.ReadDir(filepath.Join(a.dir, "backups"))
	if err != nil {
		return list
	}
	for _, f := range dir {
		if !f.IsDir() && strings.HasPrefix(f.Name(), "bear-") && strings.HasSuffix(f.Name(), ".db") {
			list = append(list, f.Name())
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(list)))
	return list
}

// Snapshots reference immutable photo files by content hash. They never contain API keys in downloads.
func (a *App) snapshot(now time.Time) error {
	a.backup.Lock()
	defer a.backup.Unlock()
	dir := filepath.Join(a.dir, "backups")
	file := "bear-" + now.Format("2006-01-02") + ".db"
	tmp := filepath.Join(dir, file+".tmp")
	if err := os.Remove(tmp); err != nil && !os.IsNotExist(err) {
		return err
	}
	defer os.Remove(tmp)
	if _, err := a.db.Exec("VACUUM INTO ?", tmp); err != nil {
		return err
	}
	if e := os.Rename(tmp, filepath.Join(dir, file)); e != nil {
		return e
	}
	if e := a.saveCfg("lastBackup", now.Format(time.RFC3339)); e != nil {
		return e
	}
	return a.pruneBackupsLocked(now)
}
func (a *App) backupDays() int {
	if n, e := strconv.Atoi(a.cfg("backupDays")); e == nil && n >= 1 && n <= 90 {
		return n
	}
	return 14
}
func (a *App) backupSize() int64 {
	var total int64
	dir := filepath.Join(a.dir, "backups")
	for _, name := range a.backupList() {
		if info, err := os.Stat(filepath.Join(dir, name)); err == nil {
			total += info.Size()
		}
	}
	return total
}
func (a *App) pruneBackups(now time.Time) error {
	a.backup.Lock()
	defer a.backup.Unlock()
	return a.pruneBackupsLocked(now)
}
func (a *App) pruneBackupsLocked(now time.Time) error {
	dir := filepath.Join(a.dir, "backups")
	entries, err := os.ReadDir(dir)
	if err == nil {
		for _, f := range entries {
			if !f.IsDir() && strings.HasSuffix(f.Name(), ".tmp") {
				if info, e := f.Info(); e == nil && now.Sub(info.ModTime()) >= time.Hour {
					_ = os.Remove(filepath.Join(dir, f.Name()))
				}
			}
		}
	}
	keep := a.backupDays()
	list := a.backupList()
	cutoff := now.AddDate(0, 0, -keep)
	for i, name := range list {
		if i == 0 {
			continue // always keep the latest snapshot
		}
		tooMany := i >= keep
		tooOld := false
		if ds := strings.TrimSuffix(strings.TrimPrefix(name, "bear-"), ".db"); len(ds) == 10 {
			if dt, e := time.ParseInLocation("2006-01-02", ds, now.Location()); e == nil && dt.Before(cutoff) {
				tooOld = true
			}
		}
		if tooMany || tooOld {
			if e := os.Remove(filepath.Join(dir, name)); e != nil && !os.IsNotExist(e) {
				return e
			}
		}
	}
	return nil
}
func (a *App) daily(ctx context.Context) {
	tick := time.NewTicker(30 * time.Minute)
	defer tick.Stop()
	for {
		now := time.Now()
		a.sweep(now)
		_ = a.pruneBackups(now)
		if !strings.HasPrefix(a.cfg("lastBackup"), now.Format(time.DateOnly)) {
			if err := a.snapshot(now); err != nil {
				log.Print("backup: ", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
func (a *App) sweep(now time.Time) {
	// Interrupted uploads expire. Do not remove files referenced by old events or snapshots.
	var candidates []string
	for _, dir := range []string{"staging", "photos"} {
		path := filepath.Join(a.dir, dir)
		files, e := os.ReadDir(path)
		if e != nil {
			continue
		}
		for _, f := range files {
			if f.IsDir() {
				continue
			}
			info, e := f.Info()
			if e != nil || now.Sub(info.ModTime()) < time.Hour {
				continue
			}
			if dir == "staging" || strings.HasPrefix(f.Name(), ".upload-") {
				_ = os.Remove(filepath.Join(path, f.Name()))
				continue
			}
			if photoKey.MatchString(f.Name()) && now.Sub(info.ModTime()) >= 48*time.Hour {
				candidates = append(candidates, f.Name())
			}
		}
	}
	if len(candidates) == 0 {
		return
	}
	used := map[string]bool{}
	rows, e := a.db.Query(`SELECT DISTINCT value FROM events, json_tree(events.changes) WHERE json_tree.key='photo' AND value!=''`)
	if e != nil {
		return
	}
	for rows.Next() {
		var key string
		if rows.Scan(&key) == nil && key != "" {
			used[key] = true
		}
	}
	if rows.Close() != nil {
		return
	}
	for _, name := range candidates {
		if !used[name] {
			_ = os.Remove(filepath.Join(a.dir, "photos", name))
		}
	}
}
func (a *App) backupNow(w http.ResponseWriter, r *http.Request) {
	if e := a.snapshot(time.Now()); e != nil {
		internal(w, e)
		return
	}
	ok(w, a.cfg("lastBackup"))
}
func writeRows(tx *sql.Tx, output io.Writer, query string) error {
	rows, e := tx.Query(query)
	if e != nil {
		return e
	}
	defer rows.Close()
	if _, e = io.WriteString(output, "["); e != nil {
		return e
	}
	first := true
	for rows.Next() {
		var value string
		if e = rows.Scan(&value); e != nil {
			return e
		}
		if !first {
			if _, e = io.WriteString(output, ","); e != nil {
				return e
			}
		}
		first = false
		if _, e = io.WriteString(output, value); e != nil {
			return e
		}
	}
	if e = rows.Err(); e != nil {
		return e
	}
	_, e = io.WriteString(output, "]")
	return e
}
func (a *App) export(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment; filename=bear-"+time.Now().Format(time.DateOnly)+".zip")
	if err := a.archive(w); err != nil {
		log.Printf("export: %v", err)
		panic(http.ErrAbortHandler)
	}
}
func (a *App) importArchive(w http.ResponseWriter, r *http.Request) {
	raw, e := io.ReadAll(http.MaxBytesReader(w, r.Body, maxImportZip))
	if e != nil || len(raw) < 22 {
		fail(w, 400, "请上传有效的备份 ZIP 文件（最大 50 MB）")
		return
	}
	zr, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if e != nil {
		fail(w, 400, "ZIP 文件损坏或格式不正确")
		return
	}
	var manifest struct {
		Format string `json:"format"`
	}
	var imported []Medicine
	var hasManifest, hasItems bool
	photoFiles := map[string]*zip.File{}
	for _, f := range zr.File {
		switch {
		case f.Name == "manifest.json":
			rc, err := f.Open()
			if err != nil {
				fail(w, 400, "无法读取备份清单")
				return
			}
			err = json.NewDecoder(io.LimitReader(rc, 65536)).Decode(&manifest)
			rc.Close()
			if err != nil || manifest.Format != "bear-v1" {
				fail(w, 400, "不是小熊药箱的备份数据包")
				return
			}
			hasManifest = true
		case f.Name == "items.json":
			rc, err := f.Open()
			if err != nil {
				fail(w, 400, "无法读取库存数据")
				return
			}
			err = json.NewDecoder(io.LimitReader(rc, 10<<20)).Decode(&imported)
			rc.Close()
			if err != nil {
				fail(w, 400, "库存数据格式有误")
				return
			}
			hasItems = true
		case strings.HasPrefix(f.Name, "photos/"):
			name := strings.TrimPrefix(f.Name, "photos/")
			if photoKey.MatchString(name) {
				photoFiles[name] = f
			}
		}
	}
	if !hasManifest || !hasItems {
		fail(w, 400, "备份包缺少必要文件")
		return
	}
	if len(imported) == 0 {
		ok(w, map[string]int{"imported": 0})
		return
	}
	if len(imported) > 500 {
		fail(w, 400, "单次最多导入 500 条药品记录")
		return
	}
	rows, e := a.db.Query("SELECT id, version, body FROM medicines")
	if e != nil {
		internal(w, e)
		return
	}
	versions := map[string]int64{}
	existing := map[string]*Medicine{}
	for rows.Next() {
		var id string
		var ver int64
		var rawBody sql.NullString
		if e = rows.Scan(&id, &ver, &rawBody); e != nil {
			rows.Close()
			internal(w, e)
			return
		}
		versions[id] = ver
		if rawBody.Valid && rawBody.String != "" {
			var cur Medicine
			if json.Unmarshal([]byte(rawBody.String), &cur) == nil {
				existing[id] = &cur
			}
		}
	}
	if e = rows.Close(); e != nil {
		internal(w, e)
		return
	}
	medStockLabel := func(m *Medicine) string {
		if m == nil {
			return "无"
		}
		var sum float64
		for _, b := range m.Batches {
			if b.Qty == nil {
				return "有"
			}
			sum += *b.Qty
		}
		if sum == 0 {
			return "已用完"
		}
		return strconv.FormatFloat(sum, 'f', -1, 64) + " " + m.Unit
	}
	sameMed := func(aMed, bMed *Medicine) bool {
		if aMed == nil || bMed == nil {
			return false
		}
		c1, c2 := *aMed, *bMed
		c1.Version, c2.Version = 0, 0
		c1.Updated, c2.Updated = 0, 0
		c1.Created, c2.Created = 0, 0
		b1, _ := json.Marshal(c1)
		b2, _ := json.Marshal(c2)
		return bytes.Equal(b1, b2)
	}
	if r.URL.Query().Get("preview") == "1" {
		type diffItem struct {
			ID     string `json:"id"`
			Name   string `json:"name"`
			Before string `json:"before"`
			After  string `json:"after"`
		}
		added, updated, unchanged := []diffItem{}, []diffItem{}, []diffItem{}
		seen := map[string]bool{}
		for i := range imported {
			m := imported[i]
			if seen[m.ID] {
				continue
			}
			seen[m.ID] = true
			cur := existing[m.ID]
			item := diffItem{ID: m.ID, Name: m.Name, Before: medStockLabel(cur), After: medStockLabel(&m)}
			if cur == nil {
				added = append(added, item)
			} else if sameMed(cur, &m) {
				unchanged = append(unchanged, item)
			} else {
				updated = append(updated, item)
			}
		}
		ok(w, map[string]any{"preview": true, "total": len(seen), "added": added, "updated": updated, "unchanged": unchanged})
		return
	}
	// Automatically save a pre-restore snapshot so nothing can be lost
	_ = a.snapshot(time.Now())
	// Restore referenced photos first
	for i := range imported {
		key := imported[i].Photo
		if key == "" {
			continue
		}
		if !photoKey.MatchString(key) {
			imported[i].Photo = ""
			continue
		}
		dest := filepath.Join(a.dir, "photos", key)
		if _, err := os.Stat(dest); err == nil {
			continue
		}
		zf, exists := photoFiles[key]
		if !exists {
			imported[i].Photo = ""
			continue
		}
		rc, err := zf.Open()
		if err != nil {
			imported[i].Photo = ""
			continue
		}
		data, err := io.ReadAll(io.LimitReader(rc, maxPhoto+1))
		rc.Close()
		if err != nil || len(data) == 0 || len(data) > maxPhoto {
			imported[i].Photo = ""
			continue
		}
		if c, err := jpeg.DecodeConfig(bytes.NewReader(data)); err != nil || c.Width > 2400 || c.Height > 2400 {
			imported[i].Photo = ""
			continue
		}
		if err := os.WriteFile(dest, data, 0600); err != nil {
			imported[i].Photo = ""
		}
	}
	patches := make([]Patch, 0, len(imported))
	seen := map[string]bool{}
	unchangedCount := 0
	for i := range imported {
		m := imported[i]
		if seen[m.ID] {
			continue
		}
		seen[m.ID] = true
		if cur := existing[m.ID]; cur != nil && sameMed(cur, &m) {
			unchangedCount++
			continue
		}
		ver := versions[m.ID]
		m.Version = ver
		copyMed := m
		patches = append(patches, Patch{ID: m.ID, Version: ver, After: &copyMed})
	}
	if len(patches) == 0 {
		ok(w, map[string]any{"imported": 0, "unchanged": unchangedCount})
		return
	}
	id, e := a.apply(Change{Patches: patches, Source: "import", RequestID: random(12)}, 0)
	if e != nil {
		fail(w, 400, e.Error())
		return
	}
	ok(w, map[string]any{"imported": len(patches), "unchanged": unchangedCount, "id": id})
}
func (a *App) archive(output io.Writer) error {
	z := zip.NewWriter(output)
	d := a.days()
	tx, e := a.db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	meta, e := z.Create("manifest.json")
	if e != nil {
		return e
	}
	if e = json.NewEncoder(meta).Encode(map[string]any{"format": "bear-v1", "days": d, "at": time.Now()}); e != nil {
		return e
	}
	items, e := z.Create("items.json")
	if e != nil {
		return e
	}
	if e = writeRows(tx, items, "SELECT body FROM medicines WHERE body IS NOT NULL ORDER BY rowid"); e != nil {
		return e
	}
	history, e := z.Create("history.json")
	if e != nil {
		return e
	}
	if e = writeRows(tx, history, `SELECT json_object('id',id,'at',at,'source',source,'changes',json(changes),'undoOf',undoOf,'undone',undone) FROM events ORDER BY id`); e != nil {
		return e
	}
	photos := map[string]bool{}
	rows, e := tx.Query(`SELECT DISTINCT value FROM events,json_tree(events.changes) WHERE json_tree.key='photo' AND value!=''`)
	if e != nil {
		return e
	}
	for rows.Next() {
		var key string
		if e = rows.Scan(&key); e != nil {
			rows.Close()
			return e
		}
		if photoKey.MatchString(key) {
			photos[key] = true
		}
	}
	if e = rows.Close(); e != nil {
		return e
	}
	if e = tx.Commit(); e != nil {
		return e
	}
	for key := range photos {
		f, e := os.Open(filepath.Join(a.dir, "photos", key))
		if e != nil {
			return e
		}
		piece, err := z.CreateHeader(&zip.FileHeader{Name: fmt.Sprintf("photos/%s", key), Method: zip.Store})
		if err == nil {
			_, err = io.Copy(piece, f)
		}
		f.Close()
		if err != nil {
			return err
		}
	}
	return z.Close()
}
