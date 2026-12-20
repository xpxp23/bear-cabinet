"""Restore a Bear Cabinet ZIP to a NEW directory; never overwrite a live database."""
from __future__ import annotations
import argparse
from pathlib import Path
import hashlib, json, os, re, sqlite3, tempfile, zipfile


def require(ok, msg):
    if not ok:
        raise ValueError(msg)


def restore(source: Path, dest: Path):
    require(not dest.exists(), '目标已存在，请指定一个全新目录')
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(source) as z, tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        root = Path(tmp) / 'cabinet'
        root.mkdir(mode=0o700)
        photos = root / 'photos'
        photos.mkdir(mode=0o700)
        def read(name):
            require(z.getinfo(name).file_size < 128*1024*1024, '存档过大，请人工检查')
            return json.loads(z.read(name))
        cfg = read('manifest.json')
        require(cfg.get('format') == 'bear-v1', '无法识别备份格式')
        meds = read('items.json')
        events = read('history.json')
        files = set()
        def pack(v):
            return json.dumps(v, ensure_ascii=False, allow_nan=False, separators=(',',':'))
        last = 0
        state, heads = {}, {}
        db = sqlite3.connect(root/'cabinet.db')
        try:
            db.executescript("""
                CREATE TABLE medicines(id TEXT PRIMARY KEY, version INTEGER NOT NULL, body TEXT);
                CREATE TABLE heads(id TEXT PRIMARY KEY, version INTEGER NOT NULL);
                CREATE TABLE events(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, source TEXT,
                                   changes TEXT, undoOf INTEGER NOT NULL DEFAULT 0, undone INTEGER NOT NULL DEFAULT 0, requestID TEXT UNIQUE);
                CREATE TABLE config(k TEXT PRIMARY KEY, v TEXT NOT NULL);
            """)
            db.execute("INSERT INTO config VALUES ('days',?)",(str(int(cfg['days'])),))
            # A restored cabinet is local only until its owner opts into reference images again.
            db.execute("INSERT INTO config VALUES ('references','off')")
            by_id={}
            for e in events:
                n = e['id']
                require(n>last, '历史记录序号异常')
                last = n
                by_id[n]=e
                db.execute('INSERT INTO events VALUES (?,?,?,?,?,?,?)',
                           (n,e['at'],e['source'],pack(e['changes']),e['undoOf'],e['undone'],'restored-'+str(n)))
                for d in e['changes']:
                    prev, new = d['before'], d['after']
                    mid = (prev or new)['id']
                    require(re.fullmatch('[a-zA-Z0-9_-]{8,72}',mid), '药品编号无效')
                    require(state.get(mid)==prev,'历史记录不完整')
                    if new:
                        require(new['id']==mid and new['version']==n,'版本不一致')
                        require(new['batches'] and all('qty' in b for b in new['batches']), '库存批次不完整')
                        if new.get('photo'): files.add(new['photo'])
                    state[mid]=new
                    if e['undoOf']:
                        undid=by_id[e['undoOf']]
                        d0=next(i for i in undid['changes'] if (i['before'] or i['after'])['id']==mid)
                        heads[mid]=d0.get('parent',(d0['before'] or {}).get('version',0))
                    else:
                        heads[mid]=n
                    db.execute('INSERT OR REPLACE INTO medicines VALUES (?,?,?)',(mid,n,pack(new) if new else None))
            for mid,ver in heads.items():
                db.execute('INSERT INTO heads VALUES (?,?)',(mid,ver))
            require(len(meds)==sum(1 for m in state.values() if m) and
                    {m['id']:m for m in meds}=={k:v for k,v in state.items() if v},'库存清单与历史不符')
            for key in files:
                require(re.fullmatch(r'[0-9a-f]{64}\.jpg',key),'照片编号无效')
                name='photos/'+key
                require(z.getinfo(name).file_size<=1280*1024,'照片太大')
                raw=z.read(name)
                require(hashlib.sha256(raw).hexdigest()+'.jpg'==key,'照片校验未通过')
                (photos/key).write_bytes(raw)
            db.commit()
            require(db.execute('PRAGMA integrity_check').fetchone()==('ok',),'数据库完整性检查未通过')
        finally:
            db.close()
        os.rename(root,dest)
    print(f'恢复完成，{len(meds)} 种药品、{len(events)} 条操作、{len(files)} 张照片。新实例应限制为家庭网段访问。')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zip',type=Path)
    parser.add_argument('destination',type=Path)
    args=parser.parse_args()
    restore(args.zip,args.destination)
