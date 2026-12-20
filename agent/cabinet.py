"""Local stdio MCP server and CLI for 小熊药箱. Requires Python 3.10+ only."""
import datetime as dt
import ipaddress
import json
import math
import os
from pathlib import Path
import secrets
import sys
import urllib.error
import urllib.request
from urllib.parse import urlparse

CONFIG = Path(__file__).resolve().parents[1] / '.local' / 'agent.json'
TEXT = {'type':'string'}
VERSION = {'type':'integer', 'minimum':1, 'description':'Use the version from a recent search result'}
NUM = {'type':['number','null'],'minimum':0,'maximum':9999999,'description':'null=有（数量未知），0=用完，不要将有填成1'}
GROUP = {'enum':['child','adult','both']}
TARGET = {'id':TEXT,'version':VERSION}
FIELDS = {'name':TEXT,'unit':TEXT,'alias':TEXT,'spec':TEXT,'audience':GROUP,'place':TEXT,
          'note':TEXT,'limit':NUM,'shopping':{'type':'boolean'},'icon':{'type':'integer','minimum':0,'maximum':8}}
LOT = {'expiry':TEXT,'opened':TEXT,'lot':TEXT,'added':TEXT,'brand':TEXT,'original':{'type':'boolean'}}
TOOLS = []
def tool(name, description, props, required=(), read=False):
    TOOLS.append({'name':name,'description':description,
       'inputSchema':{'type':'object','properties':props,'additionalProperties':False,'required':list(required)},
       'annotations':{'readOnlyHint':read,'destructiveHint':not read,'openWorldHint':False}})

tool('search_medicines','查库存、品牌别名、批次和位置。先查后改。共用标签计入成人和儿童。标签不是用药建议。',
     {'query':TEXT,'group':{'enum':['child','adult','all']},'restock':{'type':'boolean'}},read=True)
tool('list_expiring','查询有效期，返回未用完且已过期或在指定天数内到期的批次。仅有年月时按月底。',
     {'days':{'type':'integer','minimum':0,'maximum':3650}},read=True)
tool('get_history','查询最近40次库存变化。',{},read=True)
tool('add_medicine','新增一种药。只说有或未报数量时，省略 qty。日期格式 YYYY-MM-DD，有效期也可以只填 YYYY-MM。',
     {**FIELDS,**LOT,'qty':NUM},['name'])
tool('update_stock','记录库存。set 设置剩余数量或 null 表示有，buy 增加一个新批次，use 扣减指定批次。注意药品现有计量单位。',
     {**TARGET,'mode':{'enum':['set','buy','use']},'qty':NUM,'batch_id':TEXT,'unit':TEXT,**LOT},['id','version','mode','qty'])
tool('mark_depleted','将指定批次（提供 batch_id）或该药所有批次标记为已用完，保留历史。',{**TARGET,'batch_id':TEXT},TARGET.keys())
tool('edit_medicine','修改药名、分类、存放位置、包装规格、提醒或批次信息。多批次时修改日期请给 batch_id。',
     {**TARGET,**FIELDS,**LOT,'batch_id':TEXT},TARGET.keys())
tool('delete_medicine','仅在用户明确删除时删除整条记录，已用完请使用 mark_depleted。',TARGET,TARGET.keys())
tool('undo_change','按操作记录编号撤销一次变更，若有新改动先撤销新改动。',{'event_id':VERSION},['event_id'])
tool('batch_changes','在一个事务里新增或更新多种药，每种药只操作一次。参数 changes 中每项为 {"tool":"add_medicine","args":{...}} 等。',
     {'changes':{'type':'array','minItems':1,'maxItems':50,'items':{'type':'object','properties':{'tool':{'enum':['add_medicine','update_stock','mark_depleted','edit_medicine','delete_medicine']},'args':{'type':'object'}},'required':['tool','args']}}},['changes'])

def uid():
    return secrets.token_hex(12)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):
        raise ValueError('药箱地址不能重定向')

class Cabinet:
    def __init__(self):
        cfg = {}
        if not os.getenv('CABINET_URL') and CONFIG.is_file():
            cfg=json.loads(CONFIG.read_text(encoding='utf-8-sig'))
        self.url=os.getenv('CABINET_URL',cfg.get('url','')).rstrip('/')
        self.token=os.getenv('CABINET_AGENT_TOKEN',cfg.get('token',''))
        u=urlparse(self.url)
        if not u.hostname or u.scheme not in ('http','https') or not self.token or not ipaddress.ip_address(u.hostname).is_private:
            raise ValueError('请配置本地药箱地址和独立的 Agent 令牌')
        self.http=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())

    def call(self,path,data=None):
        req=urllib.request.Request(self.url+'/api/'+path,
             data=None if data is None else json.dumps(data,ensure_ascii=False,allow_nan=False).encode(),
             headers={'Authorization':'Bearer '+self.token,'Content-Type':'application/json','X-Cabinet':'1'})
        try:
            with self.http.open(req,timeout=15) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            raise ValueError(json.load(e).get('error','请求失败')) from None
        except OSError:
            raise ValueError('无法连接药箱，请确认在家里的网络中') from None

def total(m):
    qs=[b['qty'] for b in m['batches']]
    return None if None in qs else round(sum(qs),3)
def describe(m):
    n=total(m)
    return {**m,'total':n,'display':'有' if n is None else ('已用完' if n==0 else str(n)+m['unit'])}

def check(name,a):
    schema=next((t['inputSchema'] for t in TOOLS if t['name']==name),None)
    if not schema or not isinstance(a,dict) or not set(schema['required'])<=a.keys() or a.keys()-schema['properties'].keys():
        raise ValueError('工具参数不完整或存在不支持的字段')
    for k,v in a.items():
        p=schema['properties'][k]
        if 'enum' in p and v not in p['enum']:raise ValueError('无效选项 '+k)
        if p==NUM and v is not None and (type(v) not in (int,float) or not math.isfinite(v) or v<0 or v>9999999 or round(v,3)!=v):raise ValueError('数量格式错误')
        if p.get('type')=='integer' and (type(v)!=int or v<p['minimum'] or v>p.get('maximum',2**53)):raise ValueError('无效数字 '+k)
        if p.get('type')=='string' and not isinstance(v,str):raise ValueError('请输入文字 '+k)
        if p.get('type')=='boolean' and not isinstance(v,bool):raise ValueError('需使用布尔值 '+k)

def build(name,a,items,today):
    check(name,a)
    lot={'id':uid(),'qty':a.get('qty'),'added':today,'expiry':'','opened':'','lot':'',
         **{k:a[k] for k in LOT if k in a}}
    if name=='add_medicine':
        m={'id':uid(),'version':0,'batches':[lot],'audience':'child','unit':'盒','icon':8,
           **{k:a[k] for k in FIELDS if k in a}}
        if any(x['name']==m['name'] and x['spec']==m.get('spec','') and x['alias']==m.get('alias','') for x in items):
            raise ValueError('已有同名同规格药品，请查询后用 buy 补货')
    else:
        m=next((i for i in items if i['id']==a['id']),None)
        if not m or m['version']!=a['version']:raise ValueError('未找到药品或库存已变化，请重新查询')
        if name=='mark_depleted':
            if a.get('batch_id'):
                target_b=next((b for b in m['batches'] if b['id']==a['batch_id']),None)
                if not target_b:raise ValueError('未找到指定批次 batch_id')
                target_b['qty']=0
            else:
                for b in m['batches']:b['qty']=0
        elif name=='delete_medicine':
            return {'id':m['id'],'version':m['version'],'after':None}
        elif name in ('edit_medicine','update_stock'):
            if name=='edit_medicine':
                if 'unit' in a and a['unit']!=m['unit'] and total(m)!=0:raise ValueError('请在网页核对单位和余量后修改')
                m.update({k:a[k] for k in FIELDS if k in a})
            elif a.get('unit',m['unit'])!=m['unit']:raise ValueError('请按现有单位 '+m['unit']+' 记录，禁止直接混合单位')
            if a.get('mode')=='buy':
                if lot['qty']==0:raise ValueError('购买量应为正数或有')
                m['batches'].append(lot);m['shopping']=False
            elif name=='update_stock' or a.keys()&LOT.keys():
                lots=[b for b in m['batches'] if b['id']==a['batch_id']] if a.get('batch_id') else [b for b in m['batches'] if b['qty']!=0]
                if not lots and not a.get('batch_id') and a.get('mode')=='set' and a['qty']!=0:
                    m['batches'].append(lot);lots=[lot]
                if len(lots)!=1:raise ValueError('请确认批次并指定 batch_id')
                b=lots[0]
                if a.get('mode')=='use':
                    if b['qty'] is None or not a['qty'] or a['qty']>b['qty']:raise ValueError('数量未知或不足，请清点后用 set')
                    b['qty']=round(b['qty']-a['qty'],3)
                if a.get('mode')=='set':b['qty']=a['qty']
                b.update({k:a[k] for k in LOT if k in a})
        else:raise ValueError('只接受库存操作')
    return {'id':m['id'],'version':m['version'],'after':m}

def execute(name,a):
    check(name,a)
    api=Cabinet()
    if name=='get_history':return api.call('history')
    if name=='undo_change':return api.call('undo',{'id':a['event_id'],'requestId':uid()})
    state=api.call('items');items=state['items'];today=state['today']
    if name=='search_medicines':
        results=[]
        for m in items:
            if a.get('group','all')!='all' and m['audience'] not in (a['group'],'both'):continue
            qtext=a.get('query','').strip().casefold()
            hay=' '.join([*(m.get(k,'') for k in ('name','alias','place','spec','note')),*(b.get('lot','')+' '+b.get('brand','') for b in m.get('batches',[]))]).casefold()
            syns={'雾化':('吸入用','雾化'),'雾化药':('吸入用','雾化'),'雾化液':('吸入用','雾化')}.get(qtext,())
            if qtext and qtext not in hay and not any(s in hay for s in syns):continue
            q=total(m)
            if a.get('restock') and not (m['shopping'] or q==0 or q is not None and m['limit'] is not None and q<=m['limit']):continue
            results.append(describe(m))
        return results
    if name=='list_expiring':
        results=[]
        for m in items:
            for b in m['batches']:
                expiry=b['expiry']
                if not expiry or b['qty']==0:continue
                if len(expiry)==7:
                    import calendar
                    expiry+='-'+str(calendar.monthrange(*map(int,expiry.split('-')))[1])
                days=(dt.date.fromisoformat(expiry)-dt.date.fromisoformat(today)).days
                if days<=a.get('days',state['days']):results.append({'name':m['name'],'id':m['id'],'batch':b,'unit':m['unit'],'days':days})
        return sorted(results,key=lambda r:r['days'])
    actions=a['changes'] if name=='batch_changes' else [{'tool':name,'args':a}]
    if not isinstance(actions,list) or not 1<=len(actions)<=50:raise ValueError('一次更新 1 到 50 种药品')
    patches=[build(c['tool'],c['args'],items,today) for c in actions]
    result=api.call('changes',{'patches':patches,'requestId':uid(),'source':'agent'})
    return {'event_id':result['id'],'records':[{'id':p['id'],'name':p['after']['name'],'stock':describe(p['after'])['display']} if p['after'] else {'deleted':p['id']} for p in patches]}

def rpc(req):
    method=req['method'];params=req.get('params',{})
    if method=='initialize':
        v=params.get('protocolVersion')
        return {'protocolVersion':v if v in ('2024-11-05','2025-03-26','2025-06-18','2025-11-25') else '2025-11-25',
                'serverInfo':{'name':'bear-cabinet','version':'1.0.0'},'capabilities':{'tools':{}},
                'instructions':'只管理家庭库存。先搜索精确药品。数量 null 表示有，绝不推测数量或用药适用性。'}
    if method=='tools/list':return {'tools':TOOLS}
    if method=='tools/call':
        try:
            data=execute(params['name'],params.get('arguments',{}))
            return {'content':[{'type':'text','text':json.dumps(data,ensure_ascii=False)}],'isError':False}
        except Exception as e:
            return {'content':[{'type':'text','text':str(e)}],'isError':True}
    if method=='ping':return {}
    raise LookupError(method)

def main():
    if len(sys.argv)>1:
        if sys.argv[1]=='tools':print(json.dumps(TOOLS,ensure_ascii=False,indent=2));return
        try:
            raw=sys.argv[2] if len(sys.argv)>2 else sys.stdin.read() if not sys.stdin.isatty() else ''
            print(json.dumps(execute(sys.argv[1],json.loads(raw.strip() or '{}')),ensure_ascii=False,indent=2))
        except Exception as e:
            print(e,file=sys.stderr);sys.exit(1)
        return
    for raw in sys.stdin.buffer:
        resp={'jsonrpc':'2.0','id':None}
        try:
            req=json.loads(raw)
            if 'id' not in req:continue
            resp['id']=req['id']
            resp['result']=rpc(req)
        except LookupError:resp['error']={'code':-32601,'message':'Method not found'}
        except Exception:resp['error']={'code':-32600,'message':'Invalid request'}
        sys.stdout.buffer.write((json.dumps(resp,ensure_ascii=False)+'\n').encode());sys.stdout.buffer.flush()

if __name__=='__main__':main()
