"""CLI/MCP verification uses isolated test databases only. --live-read never writes."""
import argparse, json, os, subprocess, sys, uuid
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument('--live-read',action='store_true')
parser.add_argument('--test-url',default='http://127.0.0.1:8088')
args=parser.parse_args()
env=os.environ.copy()
if not args.live_read:
    assert args.test_url.startswith('http://127.0.0.1:')
    env.update(CABINET_URL=args.test_url,CABINET_AGENT_TOKEN='local-test-123456789012345678901234567')
p=subprocess.Popen([sys.executable,'agent/cabinet.py'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,env=env)
n=0
def rpc(method,params=None):
    global n
    n+=1
    p.stdin.write((json.dumps(dict(jsonrpc='2.0',id=n,method=method,params=params or {}))+'\n').encode())
    p.stdin.flush()
    resp=json.loads(p.stdout.readline())
    assert resp['id']==n and 'error' not in resp
    return resp['result']
def call(name,**args):
    r=rpc('tools/call',{'name':name,'arguments':args})
    assert not r['isError'],r['content'][0]['text']
    return json.loads(r['content'][0]['text'])
try:
    info=rpc('initialize',{'protocolVersion':'2025-11-25'})
    tools=rpc('tools/list')['tools']
    print('initialized',info['serverInfo']['name'],len(tools),'tools')
    assert len(tools)==10
    matches=call('search_medicines',query='__no_such_drug__')
    assert not matches
    print('search OK')
    if not args.live_read:
        key='样本'+uuid.uuid4().hex[:6]
        call('batch_changes',changes=[{'tool':'add_medicine','args':{'name':key,'unit':'袋'}},{'tool':'add_medicine','args':{'name':key+'乙','qty':2,'unit':'瓶','expiry':'2025-12'}}])
        def first():
            return next(x for x in call('search_medicines',query=key) if x['name']==key)
        m=first()
        assert m['display']=='有'
        def target():
            m=first()
            return dict(id=m['id'],version=m['version'])
        call('update_stock',**target(),qty=3,mode='set')
        call('update_stock',**target(),qty=1,mode='use')
        assert first()['total']==2
        call('edit_medicine',**target(),place='抽屉')
        assert first()['place']=='抽屉'
        call('update_stock',**target(),qty=4,mode='buy',expiry='2029-06')
        assert first()['total']==6
        ev=call('mark_depleted',**target())
        assert first()['total']==0
        call('undo_change',event_id=ev['event_id'])
        assert first()['total']==6
        assert any(r['name']==key+'乙' for r in call('list_expiring'))
        for m in call('search_medicines',query=key):
            call('delete_medicine',id=m['id'],version=m['version'])
        assert not call('search_medicines',query=key)
        assert call('get_history')[0]['source']=='agent'
        print('all MCP operations OK')
finally:
    p.stdin.close();p.wait(5)
