package main

import (
	"archive/zip"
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
	"strings"
	"time"
)

const maxPhoto = 1280 * 1024

func (a *App) photo(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if !photoKey.MatchString(key) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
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
	list := a.backupList()
	if len(list) > 14 {
		for _, name := range list[14:] {
			if e := os.Remove(filepath.Join(dir, name)); e != nil {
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
			if !photoKey.MatchString(f.Name()) || now.Sub(info.ModTime()) < 48*time.Hour {
				continue
			}
			var used bool
			if a.db.QueryRow("SELECT EXISTS(SELECT 1 FROM events WHERE instr(changes,?)>0)", f.Name()).Scan(&used) == nil && !used {
				_ = os.Remove(filepath.Join(path, f.Name()))
			}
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
