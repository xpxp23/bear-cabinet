import {ref,reactive} from 'vue'
import {type Group,type Med,type Source,type Patch,type Entry,type Pref,type Filter,daysLater,copy,uid,blank,amount,today,qty,batch,guessUnit} from './domain'
import type {Photo} from './photo'
export const demo=ref(false), busy=ref(false),ready=ref(false),error=ref(''),authRequired=ref(false),accessMode=ref<'lan'|'remote'>('lan')
export const page=ref<'cabinet'|'shopping'|'history'>('cabinet'),group=ref<Group>('child'),filter=ref<Filter>('all'),search=ref(''),now=ref(today())
export const items=ref<Med[]>([]),history=ref<Entry[]>([]),more=ref(false)
export const pref=ref<Pref>({days:90,service:'',model:'',baseUrl:'',refs:false,cloud:false,custom:false,agent:false,lastBackup:'',backups:0,backupDays:14,backupBytes:0,hasPassword:false})
export const toast=ref<{text:string;undo?:number;bad?:boolean}>()
let dismiss:number
export function note(text:string,undo?:number,bad=false){
 clearTimeout(dismiss);toast.value={text,undo,bad}
 dismiss=window.setTimeout(()=>toast.value=undefined,undo?6500:3800)
}
export const warning=(e:unknown)=>note(e instanceof Error?e.message:String(e),undefined,true)
export const current=()=>group.value==='adult'?'adult':'child'
let epoch=0
let itemsEtag=''
export async function api<T=any>(path:string,payload?:unknown,method?:string,signal?:AbortSignal):Promise<T>{
 const binary=payload instanceof Blob
 const headers:Record<string,string>={'X-Cabinet':'1'}
 if(payload)headers['Content-Type']=binary?(payload.type||'application/octet-stream'):'application/json'
 let r:Response
 try{r=await fetch('/api/'+path,{method:method??(payload?'POST':'GET'),headers,body:binary?payload as Blob:payload?JSON.stringify(payload):undefined,cache:'no-store',credentials:'same-origin',signal})}
 catch(e){
  if((e as DOMException)?.name==='AbortError')throw Error('已取消识别')
  throw Error('连不上药箱，请检查家庭 Wi-Fi 后重试')
 }
 let result
 try{result=await r.json()}catch{throw Error('服务暂时不可用，请刷新重试')}
 if(r.status===401&&result?.authRequired){authRequired.value=true;throw Error(result.error||'请输入访问密码')}
 if(!r.ok)throw Error(result.error||'操作没有完成，请重试')
 return result
}
export async function init(){
 ready.value=false;error.value=''
 try{
  const sess=await api<{access?:'lan'|'remote';authRequired?:boolean;authenticated?:boolean;hasPassword?:boolean}>('session')
  accessMode.value=sess.access||'lan'
  if(sess.hasPassword!==undefined)pref.value.hasPassword=sess.hasPassword
  if(sess.authRequired&&!sess.authenticated){authRequired.value=true;return}
  authRequired.value=false
  await Promise.all([refresh(true),settings()])
 }
 catch(e){error.value=(e as Error).message}
 finally{ready.value=true}
}
export async function login(password:string){
 await api('auth/login',{password})
 authRequired.value=false
 await init()
}
export async function logout(){
 try{await api('auth/logout',{})}catch{}
 reset()
 authRequired.value=true
}
export function reset(){
 epoch++;itemsEtag='';demo.value=false;items.value=[];history.value=[];filter.value='all';search.value='';group.value='child';page.value='cabinet';toast.value=undefined
}
export async function exitDemo(){
 reset();await init()
}
export async function settings(){
 if(!demo.value)pref.value=await api<Pref>('settings')
}
export async function refresh(force=false){
 if(demo.value)return
 const id=++epoch
 const headers:Record<string,string>={'X-Cabinet':'1'}
 if(!force&&itemsEtag)headers['If-None-Match']=itemsEtag
 let r:Response
 try{r=await fetch('/api/items',{headers,cache:'no-store',credentials:'same-origin'})}
 catch{throw Error('连不上药箱，请检查家庭 Wi-Fi 后重试')}
 if(epoch!==id)return
 if(r.status===304){error.value='';return}
 let result:{items:Med[];days:number;today:string;error?:string;authRequired?:boolean}
 try{result=await r.json()}catch{throw Error('服务暂时不可用，请刷新重试')}
 if(r.status===401&&result?.authRequired){authRequired.value=true;throw Error(result.error||'请输入访问密码')}
 if(!r.ok)throw Error(result.error||'操作没有完成，请重试')
 if(epoch!==id)return
 itemsEtag=r.headers.get('ETag')||''
 items.value=result.items;pref.value.days=result.days;now.value=result.today;error.value=''
}
export async function records(next=false){
 if(demo.value)return
 const events=await api<Entry[]>('history'+(next?'?before='+history.value.at(-1)?.id:''))
 if(demo.value)return
 history.value=next?[...history.value,...events]:events;more.value=events.length===40
}
export async function upload(p:Photo){
 if(demo.value)return p.url
 if(!p.key)p.key=(await api('photos',p.blob)).key
 return p.key!
}
export function activateDemo(){
 reset();demo.value=true;pref.value={...pref.value,days:90,refs:false,cloud:false}
 const sample:[string,string,string,number|null,string,number,number,string,Med['audience']][]=[
 ['布洛芬混悬液','美林','100 ml / 瓶',1,'瓶',0,415,'客厅药箱 · 上层','child'],
 ['小儿氨酚黄那敏颗粒','护彤','6 g × 10 袋',6,'袋',1,23,'客厅药箱 · 上层','child'],
 ['维生素 D 滴剂','悦而','400 IU × 30 粒',null,'粒',2,310,'卧室抽屉','child'],
 ['生理性海水鼻腔喷雾器','','50 ml / 瓶',1,'瓶',3,193,'卧室抽屉','both'],
 ['蒙脱石散','思密达','3 g × 10 袋',2,'袋',4,352,'客厅药箱 · 下层','both'],
 ['氧化锌软膏','','15 g / 支',null,'支',5,512,'儿童房收纳柜','child'],
 ['氯雷他定糖浆','','60 ml / 瓶',0,'瓶',0,260,'客厅药箱 · 上层','child'],
 ['医用退热贴','','4 贴 / 盒',4,'贴',1,-14,'客厅药箱 · 下层','child'],
 ['氯雷他定片','开瑞坦','10 mg × 6 片',6,'片',6,121,'成人药箱','adult'],
 ['玻璃酸钠滴眼液','','5 ml / 支',2,'支',7,65,'客厅药箱 · 右侧','adult'],
 ['复合维生素片','','60 片 / 瓶',null,'瓶',2,191,'成人药箱','adult']]
 items.value=sample.map(([name,alias,spec,q,unit,icon,days,place,audience],i)=>{
 const t=Date.now()-3600000*(i+2)
 const m={...blank(audience,name),unit:unit||guessUnit(name),alias,spec,icon,batches:[batch(q,daysLater(days))],place,created:t,updated:t,version:sample.length-i,limit:i===4?3:null}
 return m
 })
 history.value=items.value.map(m=>({id:m.version,at:m.updated,changes:[{after:copy(m),before:null}],source:'manual',undoOf:0,undone:0}))
 more.value=false
}
function sandbox(patches:Patch[],source:Source,undoOf=0){
 const event:Entry={id:(history.value[0]?.id||0)+1,at:Date.now(),changes:[],undoOf,undone:0,source}
 for(const p of patches){
 const before=copy(items.value.find(m=>m.id===p.id)??null)
 if(!undoOf&&before&&before.version!==p.version)throw Error('记录已有变化')
 if(p.after){p.after.version=event.id;p.after.created||=event.at;p.after.updated=event.at}
 event.changes.push({before,after:copy(p.after)})
 }
 for(const p of patches){
 const index=items.value.findIndex(m=>m.id===p.id)
 if(index>=0)items.value.splice(index,1)
 if(p.after)items.value.unshift(copy(p.after))
 }
 history.value.unshift(event);return event.id
}
export async function commit(patches:Patch[],source:Source='manual',info?:string,requestId=uid()){
 if(busy.value)throw Error('请稍等，正在保存')
 if(!patches.length)throw Error('没有选择要保存的药品')
 if(new Set(patches.map(p=>p.id)).size!==patches.length)throw Error('同一条药品有多次修改，请合并后保存')
 busy.value=true
 try{
 const id=demo.value?sandbox(patches,source):(await api('changes',{source,patches,requestId})).id
 if(!demo.value)try{await refresh(true);if(page.value==='history')await records()}catch{error.value='已保存，刷新失败，请重新加载'}
 const actual=patches[0].after?(items.value.find(x=>x.id===patches[0].id)||patches[0].after):null
 note(info||(patches.length>1?'已更新 '+patches.length+' 种药品':actual?actual.name+' · '+amount(actual):'已删除药品'),id)
 return id
 }catch(e){
 if((e as Error).message.includes('变更'))await refresh(true)
 throw e
 }finally{busy.value=false}
}
export async function undo(id:number){
 if(busy.value)return
 busy.value=true
 try{
 if(demo.value){
 const e=history.value.find(h=>h.id===id)
 if(!e||e.undone)throw Error('该操作已撤销')
 const patches=e.changes.map(d=>({id:(d.before||d.after)!.id,version:e.id,after:copy(d.before)}))
 if(patches.some(p=>items.value.some(m=>m.id===p.id&&m.version!==id)))throw Error('此记录已有新变更，不能直接撤销')
 e.undone=sandbox(patches,'undo',id)
 }else{
 await api('undo',{id,requestId:uid()});await refresh(true);if(page.value==='history')await records()
 }
 note('已撤销，库存已恢复')
 }catch(e){warning(e)}finally{busy.value=false}
}
export type Reference={image:string;source:string;name:string}
export const references=reactive<Record<string,Reference[]>>({})
const fetching=new Set<string>()
const refQueue:{key:string;id:string}[]=[]
let refRunning=0
const MAX_REF_CONCURRENCY=2
function pumpRefs(){
 while(refRunning<MAX_REF_CONCURRENCY&&refQueue.length){
  const job=refQueue.shift()!
  if(job.key in references){fetching.delete(job.key);continue}
  refRunning++
  api<Reference[]>('reference/'+job.id)
   .then(list=>{references[job.key]=list})
   .catch(()=>{references[job.key]=[]})
   .finally(()=>{fetching.delete(job.key);refRunning--;pumpRefs()})
 }
}
export function refKey(m:Med){return [m.id,m.name,m.alias].join('/')}
export function selectedRef(m:Med){
 if(!pref.value.refs||demo.value||m.photo||m.reference==='icon')return
 const all=references[refKey(m)]
 return (m.reference?all?.find(x=>x.source===m.reference):null)??all?.[0]
}
export function loadRefs(m:Med){
 const key=refKey(m)
 if(m.photo||!pref.value.refs||demo.value||!m.version||key in references||fetching.has(key))return
 fetching.add(key)
 refQueue.push({key,id:m.id})
 pumpRefs()
}
