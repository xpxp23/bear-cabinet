"""Exercise the freshly built ARM binary against an isolated temporary database."""
import http.server, urllib.request, json, os, subprocess, secrets, time, sys
import socket, tempfile, http.cookiejar, threading, concurrent.futures, pathlib, zipfile, io

def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]

class Model(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        req=json.loads(self.rfile.read(int(self.headers['Content-length'])))
        assert req['messages'][1]['content'][1]['image_url']['url'].startswith('data:image/jpeg')
        content=json.dumps({'actions':[{'op':'add','name':'本地模拟包装','qty':2,'unit':'盒'}]})
        self.send_response(200);self.end_headers()
        self.wfile.write(json.dumps({'choices':[{'message':{'content':content}}]}).encode())
    def log_message(self,*args):
        pass

def mem(p):
    r={}
    for line in pathlib.Path('/proc/'+str(p.pid)+'/status').read_text().splitlines():
        if line.startswith(('VmHWM:','VmRSS:')):
            r[line.split(':')[0]]=int(line.split()[1])//1024
    return r

with tempfile.TemporaryDirectory(dir='.') as work:
    with http.server.HTTPServer(('127.0.0.1',0),Model) as mock:
        threading.Thread(target=mock.serve_forever,daemon=True).start()
        addr='127.0.0.1:'+str(port())
        env=dict(os.environ,CABINET_AI_URL='http://127.0.0.1:'+str(mock.server_port),GOMAXPROCS='2',GOMEMLIMIT='42MiB',GOGC='70')
        def launch():
            return subprocess.Popen(['./cabinet','-listen',addr,'-data',work,'-web','web'],env=env,stdout=subprocess.DEVNULL)
        jar=http.cookiejar.CookieJar()
        conn=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(jar))
        def req(path,data=None):
            obj=urllib.request.Request('http://'+addr+'/api/'+path,headers={'X-Cabinet':'1','Content-Type':'application/json'})
            if data is not None:obj.data=data if isinstance(data,bytes) else json.dumps(data).encode()
            with conn.open(obj,timeout=20) as stream:
                return json.load(stream) if path!='export' else stream.read()
        def ready(p):
            for _ in range(60):
                if p.poll()!=None:raise RuntimeError('ARM binary exited')
                try:
                    if req('session')['build']:return
                except OSError:time.sleep(.15)
            raise RuntimeError('start timeout')
        p=launch()
        try:
            ready(p);print('Idle (MiB)',mem(p))
            t=time.monotonic()
            assert req('session')['access']=='lan' and not req('items')['items']
            print('First read ms',round((time.monotonic()-t)*1000))
            assert req('settings',{'days':60,'refs':False,'provider':{'service':'custom','model':'stub','key':'not-a-key'}})['cloud']
            def token():return secrets.token_hex(12)
            data=pathlib.Path('label.jpg').read_bytes()
            photo=req('photos',data)['key']
            total=0
            for k in range(5):
                patches=[]
                for j in range(24):
                    id=token()
                    m={'id':id,'name':'演示样本'+str(k*24+j),'unit':'盒','audience':'child',
                       'batches':[{'id':token(),'qty':None if j%2 else j,'expiry':'2028-01'}],'photo':photo if j==0 else ''}
                    patches.append({'id':id,'version':0,'after':m})
                event=req('changes',{'source':'manual','patches':patches,'requestId':token()})['id']
                total+=24
            assert len(req('items')['items'])==total
            assert req('backup',{})
            with zipfile.ZipFile(io.BytesIO(req('export'))) as z:
                assert len(json.loads(z.read('items.json')))==total and z.read('photos/'+photo)==data
            def timed(i):
                t=time.monotonic()
                assert len(req('items')['items'])==total
                return round(1000*(time.monotonic()-t))
            with concurrent.futures.ThreadPoolExecutor(3) as pool:
                times=sorted(pool.map(timed,range(21)))
            print('120 records, 3 readers median/p95 ms',times[10],times[19],mem(p))
            keys=[req('staging',data)['key'] for _ in range(3)]
            assert req('recognize',{'text':'新买','photos':keys})['actions'][0]['qty']==2
            assert not list((pathlib.Path(work)/'staging').iterdir())
            assert len(req('items')['items'])==total
            print('After 3 test photos, local mock',len(data),'bytes each',mem(p))
            p.terminate();p.wait(9);p=launch();ready(p)
            assert len(req('items')['items'])==total
            req('undo',{'id':event,'requestId':token()})
            assert len(req('items')['items'])==total-24
            print('ARM restart, LAN, undo and isolated backup verified')
        finally:
            p.terminate();p.wait(10)
            mock.shutdown()
