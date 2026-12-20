import {pinyin} from 'pinyin-pro'
export type Audience='child'|'adult'|'both'
export type Group='child'|'adult'|'all'
export type Filter='all'|'soon'|'expired'|'low'|'empty'|'has'
export type Source='manual'|'quick'|'photo'|'text'|'voice'|'agent'|'import'|'ai'|'undo'|'shopping'
export type Batch={id:string;qty:number|null;expiry:string;opened:string;added:string;lot:string;brand?:string;original?:boolean}
export type Med={reference?:string;id:string;version:number;name:string;alias:string;spec:string;audience:Audience;unit:string;place:string;note:string;photo:string;icon:number;limit:number|null;shopping:boolean;batches:Batch[];created:number;updated:number}
export type Patch={id:string;version:number;after:Med|null}
export type Entry={id:number;at:number;source:Source;changes:{before:Med|null;after:Med|null}[];undoOf:number;undone:number}
export type Pref={refs:boolean;days:number;service:string;model:string;baseUrl:string;cloud:boolean;providerVersion?:string;custom:boolean;agent:boolean;lastBackup:string;backups:number;backupDays?:number;backupBytes?:number;hasPassword?:boolean}
export const labels:Record<Audience|'all',string>={child:'儿童',adult:'成人',both:'共用',all:'全部'}
export const sources:Record<Source,string>={manual:'手动编辑',quick:'快捷修改',photo:'拍照录入',text:'一句话记药',voice:'语音输入',agent:'Agent',import:'导入',ai:'在线识别',undo:'撤销',shopping:'补货清单'}
export const units=['盒','袋','瓶','支','片','粒','包','板','贴','管','个','罐','毫升','克','枚','条','颗']
export const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('')
export const copy=<T>(x:T):T=>JSON.parse(JSON.stringify(x))
const pad2=(n:number)=>String(n).padStart(2,'0')
export const today=(t=Date.now())=>{const d=new Date(t);return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`}
export const daysLater=(d:number)=>today(Date.now()+d*86400000)
export function batch(qty:number|null=null,expiry='',brand='',original=false):Batch{return {id:uid(),qty,expiry,opened:'',added:today(),lot:'',...(brand?{brand}:{}),...(original?{original}:{})}}
export function blank(a:Audience='child',name=''):Med{
 return {id:uid(),version:0,name,alias:'',spec:'',audience:a,unit:'盒',place:'',note:'',photo:'',icon:guessIcon(name),limit:null,shopping:false,batches:[batch()],created:0,updated:0}
}
export function guessIcon(name:string,unit=''){
 if(/喷|鼻腔|气雾/.test(name))return 3
 if(/滴|眼液|眼药水/.test(name))return 7
 if(/膏|霜|凝胶|乳剂|乳酸乳液/.test(name))return 5
 if(/口服|糖浆|混悬|溶液|美林|泰诺林|水$/.test(name))return 0
 if(/胶囊|维生素|钙|软糖|鱼肝油|丸$/.test(name))return 2
 if(/片$|含片|咀嚼/.test(name))return 6
 if(/颗粒|冲剂|益生菌/.test(name))return 1
 if(/粉|散$|补液盐|思密达/.test(name))return 4
 return ({瓶:0,袋:1,包:4,粒:2,片:6,管:5,支:3} as Record<string,number>)[unit]??8
}
export function guessUnit(name:string){return ['瓶','袋','粒','瓶','袋','支','片','瓶','盒'][guessIcon(name)]}
export const picture=(m:Med)=>m.photo?(m.photo.startsWith('blob:')?m.photo:'/api/photos/'+m.photo):'/media/'+m.icon+'.webp'
export function patch(m:Med,remove=false):Patch{return {id:m.id,version:m.version,after:remove?null:copy(m)}}
export const round=(x:number)=>Math.round(x*1000)/1000
export const qty=(m:Med)=>m.batches.some(b=>b.qty===null)?null:round(m.batches.reduce((s,b)=>s+(b.qty??0),0))
export function amount(m:Med|null){if(!m)return '未入库'; const q=qty(m);return q===null?'有':q===0?'已用完':q+' '+m.unit}
export function active(m:Med){return m.batches.filter(b=>b.qty!==0)}
export function asDay(d:string){
 if(!d)return ''
 if(d.length===7){const [y,m]=d.split('-').map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)}
 return d
}
export function until(d:string,now=today()){
 return d?Math.round((Date.parse(asDay(d))-Date.parse(now))/86400000):Infinity
}
export function sorted(m:Med){return [...active(m)].sort((a,b)=>(asDay(a.expiry)||'9999').localeCompare(asDay(b.expiry)||'9999')||a.added.localeCompare(b.added))}
export function firstDate(m:Med){return sorted(m).find(b=>b.expiry)?.expiry||''}
export function expiryHint(d:string,now=today(),days=90){
 if(!d)return ''
 const left=until(d,now)
 if(!Number.isFinite(left))return fmtDate(d)+' 到期'
 if(left<0)return `已过期 ${-left} 天`
 if(left===0)return '今天到期'
 if(left<=days)return `${left} 天后到期`
 return fmtDate(d)+' 到期'
}
export function status(m:Med,days=90,now=today()){
 const q=qty(m),left=active(m).map(b=>until(b.expiry,now))
 return {all:true,has:q!==0,empty:q===0,low:q!==null&&q>0&&m.limit!==null&&q<=m.limit,
  expired:left.some(d=>d<0),soon:left.some(d=>d>=0&&d<=days)}
}
export function needs(m:Med){return m.shopping||qty(m)===0||status(m).low}
export function groupMatch(m:Med,g:Group){return g==='all'||m.audience==='both'||m.audience===g}
export const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s、，·,。！!、:：?？（）()【】《》“”‘’「」]/g,'')
export function names(m:Med){return [m.name,...m.alias.split(/[,，、\/\s;；]+/)].map(norm).filter(Boolean)}
const cache=new Map<string,string>()
const categorySynonyms:Record<string,string[]>={
 '雾化':['吸入用','雾化'],
 '雾化药':['吸入用','雾化'],
 '雾化液':['吸入用','雾化'],
 '吸入药':['吸入用','吸入'],
}
export function match(m:Med,search:string){
 const s=norm(search); if(!s)return true
 const n=m.name+' '+m.alias
 const hay=norm([n,m.spec,m.place,m.note,...m.batches.map(b=>b.lot+' '+(b.brand||''))].join(' '))
 if(hay.includes(s))return true
 const syns=categorySynonyms[s]
 if(syns&&syns.some(k=>hay.includes(norm(k))))return true
 if(!/^[a-z]+$/.test(s))return false
 if(!cache.has(n))cache.set(n,norm(pinyin(n,{toneType:'none'})+' '+pinyin(n,{pattern:'first',toneType:'none'})))
 return cache.get(n)!.includes(s)
}
export function batchLabel(b:Batch,unit:string,index?:number){
 const parts:string[]=[]
 if(index!==undefined)parts.push(`批次 ${index+1}`)
 if(b.brand)parts.push(b.brand+(b.original||isOriginatorBrand(b.brand)?'(原研)':''))
 if(b.lot)parts.push(`批号 ${b.lot}`)
 if(b.expiry)parts.push(`${fmtDate(b.expiry)} 到期`)
 parts.push(b.qty===null?'有':b.qty===0?'已用完':`余 ${b.qty}${unit}`)
 return parts.join(' · ')
}
export function brandBatches(m:Med,brand:string){
 const k=norm(brand);if(!k)return []
 return m.batches.filter(b=>b.brand&&norm(b.brand)===k)
}
export function brandSummary(m:Med,brand:string){
 const bs=brandBatches(m,brand)
 if(!bs.length)return null
 const q=bs.some(b=>b.qty===null)?null:round(bs.reduce((s,b)=>s+(b.qty??0),0))
 return {batches:bs,qty:q,display:q===null?'有':q===0?'已用完':`${q} ${m.unit}`}
}
function extractStrength(spec:string){
 const s=spec.normalize('NFKC').toLowerCase().replace(/\s+/g,'').replace(/：/g,':').replace(/毫克/g,'mg').replace(/毫升/g,'ml').replace(/微克/g,'ug').replace(/μg/g,'ug').replace(/克/g,'g')
 const m=s.match(/\d+(?:\.\d+)?(?:ml|mg|ug|g|iu)(?:[:\/]\d+(?:\.\d+)?(?:ml|mg|ug|g|iu))+/)
 return m?m[0]:''
}
export function hasDoseStrengthConflict(specA:string,specB:string){
 if(!specA||!specB)return false
 const a=extractStrength(specA),b=extractStrength(specB)
 return Boolean(a&&b&&a!==b)
}
// Preserve batch metadata. When decreasing, consume the earliest recorded expiry first.
// Unknown counts can never be turned into an assumed single item.
export function adjust(m:Med,n:number){
 const original=qty(m)
 if(original===null)throw Error('原库存是「有」，请先填写清点后的数量')
 if(n<0)throw Error('减少的数量超过了库存')
 const lots=sorted(m)
 if(n>original){
 if(lots.length===0)m.batches.push(batch(n))
 else lots[lots.length-1].qty=round(lots[lots.length-1].qty!+n-original)
 } else {
 let rest=round(original-n)
 for(const b of lots){const taken=Math.min(b.qty!,rest);b.qty=round(b.qty!-taken);rest=round(rest-taken);if(rest<=0)break}
 }
 if(n>0&&n>original)m.shopping=false
}
export function deplete(m:Med){m.batches.forEach(b=>b.qty=0)}
export const fmtDate=(s:string)=>s?s.replaceAll('-','.'):'未记录'
export function when(t:number){const d=new Date(t);return `${d.getFullYear()}.${pad2(d.getMonth()+1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`}
export function utf8Slice(s:string,maxBytes:number){
 let bytes=0,out=''
 for(const ch of s){
  const n=ch.codePointAt(0)!<=0x7f?1:ch.codePointAt(0)!<=0x7ff?2:ch.codePointAt(0)!<=0xffff?3:4
  if(bytes+n>maxBytes)break
  bytes+=n;out+=ch
 }
 return out
}
function validDateStr(d:string,allowMonth:boolean){
 const re=allowMonth?/^(19|20|21)\d\d-(0[1-9]|1[0-2])(-[0-3]\d)?$/:/^(19|20|21)\d\d-(0[1-9]|1[0-2])-[0-3]\d$/
 return re.test(d)&&Number.isFinite(Date.parse(asDay(d)))&&new Date(asDay(d)).toISOString().slice(0,10)===asDay(d)
}
export function validate(m:Med){
 if(!m.name.trim())return '请输入药品名称'
 if(!m.unit.trim())return '请选择库存单位'
 if(!m.batches.length)return '请保留至少一个批次'
 const bad=(q:number|null)=>q!==null&&(typeof q!=='number'||!Number.isFinite(q)||q<0||q>9999999||round(q)!==q)
 if(m.batches.some(b=>bad(b.qty))||bad(m.limit))return '请输入有效数量，最多保留三位小数'
 for(const b of m.batches){
  if(b.expiry&&!validDateStr(b.expiry,true))return '有效期有误，请重新选择'
  if(b.opened&&!validDateStr(b.opened,false))return '开封日期有误，请填完整年月日'
  if(b.added&&!validDateStr(b.added,false))return '购入日期有误，请填完整年月日'
  if(utf8Slice(b.lot,180)!==b.lot)return '批号过长，请精简后再试'
  if((b.brand||'').length>60)return '批次品牌过长，请精简后再试'
 }
 return ''
}
const originatorSet=new Set([
 '普米克令舒','普米克','万托林','辅舒酮','辅舒良','舒利迭','信必可','爱全乐','可必特','思力华','内舒拿','顺尔宁','沐舒坦',
 '美林','泰诺林','泰诺','芬必得','扶他林','散利痛','必理通','西乐葆','安康信',
 '开瑞坦','仙特明','仙特敏','西可韦','爱赛平',
 '思密达','达喜','耐信','洛赛克','波利特','吗丁啉','亿活','杜密克','得舒特','易蒙停',
 '希舒美','希刻劳','达菲','速福达','可乐必妥','拜复乐','奥格门汀','力百汀','世福素','罗氏芬',
 '百多邦','艾洛松','达克宁','派瑞松','兰美抒','喜辽妥','立思丁','爱宁达','普特彼',
 '托百士','典必殊','海露','帕坦洛','丽爱思',
 '立普妥','可定','络活喜','拜新同','代文','安博维','科素亚','波立维','拜阿司匹灵','拜阿司匹林','格华止','拜唐苹','安达唐','优甲乐','倍他乐克','康忻'
].map(norm))
export function splitBrands(alias:string){return alias.split(/[,，、\/;；]+/).map(s=>s.trim()).filter(Boolean)}
export function firstBrand(alias:string){return splitBrands(alias)[0]||''}
export function isOriginatorBrand(brand?:string){
 if(!brand)return false
 return splitBrands(brand).some(b=>originatorSet.has(norm(b)))
}
export function medBrands(m:Med):{name:string;original:boolean}[]{
 const map=new Map<string,{name:string;original:boolean}>()
 const add=(raw:string,orig?:boolean)=>{
  const name=raw.trim();if(!name)return
  const k=norm(name);if(!k)return
  const isOrig=Boolean(orig||isOriginatorBrand(name))
  const prev=map.get(k)
  if(prev)prev.original=prev.original||isOrig
  else map.set(k,{name,original:isOrig})
 }
 for(const b of m.batches)if(b.brand)add(b.brand,b.original)
 for(const a of splitBrands(m.alias))add(a)
 return [...map.values()].sort((a,b)=>Number(b.original)-Number(a.original))
}
export function mergeAliasList(brands:{name:string;original:boolean}[]):string{
 const sortedBrands=[...brands].sort((a,b)=>Number(b.original)-Number(a.original))
 let out=''
 for(const b of sortedBrands){
  const next=out?out+'、'+b.name:b.name
  if(next.length>100)break
  out=next
 }
 return out
}
const packContainers=new Set(['盒','包','瓶','箱','板','袋','罐'])
export function parsePackSpec(spec:string,unit:string):{factor:number;subUnit:string}|null{
 if(!spec)return null
 const s=spec.normalize('NFKC').replace(/\s+/g,'')
 const m=s.match(/(\d+(?:\.\d+)?)(支|袋|片|粒|贴|包|瓶|管|颗|枚|条|板)\/(盒|包|瓶|箱|板|袋|罐)/)
 if(m){
  const factor=Number(m[1]),subUnit=m[2],outer=m[3]
  if(Number.isFinite(factor)&&factor>0&&subUnit!==outer&&(!unit||outer===unit))return {factor,subUnit}
 }
 const m2=s.match(/每(?:一)?(盒|包|瓶|箱|板|袋|罐)(?:装|有)?(\d+(?:\.\d+)?)(支|袋|片|粒|贴|包|瓶|管|颗|枚|条|板)/)
 if(m2){
  const factor=Number(m2[2]),subUnit=m2[3],outer=m2[1]
  if(Number.isFinite(factor)&&factor>0&&subUnit!==outer&&(!unit||outer===unit))return {factor,subUnit}
 }
 // Flexible formats like "2ml:1mg*5支", "0.5mg×10片", "10支装" when outer unit is a container
 if(unit&&packContainers.has(unit)){
  const m3=s.match(/(?:[*×xX]|^)(\d+(?:\.\d+)?)(支|袋|片|粒|贴|包|瓶|管|颗|枚|条|板)(?:装|$)/)
  if(m3){
   const factor=Number(m3[1]),subUnit=m3[2]
   if(Number.isFinite(factor)&&factor>0&&subUnit!==unit)return {factor,subUnit}
  }
 }
 return null
}
export function resolveCommonUnit(items:{unit:string;spec:string}[]):{unit:string;factors:number[]}|null{
 const units=new Set(items.map(i=>i.unit))
 if(units.size<=1)return {unit:items[0]?.unit||'盒',factors:items.map(()=>1)}
 const candidates=new Set<string>()
 for(const i of items){
  candidates.add(i.unit)
  const p=parsePackSpec(i.spec,i.unit)
  if(p)candidates.add(p.subUnit)
 }
 for(const cand of candidates){
  const factors:number[]=[]
  let ok=true
  for(const i of items){
   if(i.unit===cand){factors.push(1);continue}
   const p=parsePackSpec(i.spec,i.unit)
   if(p&&p.subUnit===cand){factors.push(p.factor);continue}
   ok=false;break
  }
  if(ok)return {unit:cand,factors}
 }
 return null
}
export function duplicateGroups(items:Med[]):Med[][]{
 const map=new Map<string,Med[]>()
 for(const m of items){
  const k=norm(m.name)
  if(!k)continue
  const list=map.get(k);if(list)list.push(m);else map.set(k,[m])
 }
 return [...map.values()].filter(g=>g.length>=2)
}
export function buildMergePatches(group:Med[]):Patch[]{
 if(group.length<2)return []
 const hasOrig=(m:Med)=>isOriginatorBrand(m.alias)||m.batches.some(b=>b.original||isOriginatorBrand(b.brand))
 const score=(m:Med)=>(hasOrig(m)?200:0)+(m.photo?100:0)+[m.alias,m.spec,m.place,m.note].filter(Boolean).length*10+(m.limit!==null?5:0)
 const ordered=[...group].sort((a,b)=>score(b)-score(a)||(a.created-b.created))
 const conv=resolveCommonUnit(ordered)
 const primary=copy(ordered[0])
 const targetUnit=conv?conv.unit:primary.unit
 const unitChanged=targetUnit!==primary.unit
 primary.unit=targetUnit
 const seenIds=new Set<string>()
 const mergedBatches:Batch[]=[]
 const brandMap=new Map<string,{name:string;original:boolean}>()
 const recordBrand=(raw:string,orig?:boolean)=>{
  const name=raw.trim();if(!name)return
  const k=norm(name);if(!k)return
  const isOrig=Boolean(orig||isOriginatorBrand(name))
  const prev=brandMap.get(k)
  if(prev)prev.original=prev.original||isOrig
  else brandMap.set(k,{name,original:isOrig})
 }
 for(let idx=0;idx<ordered.length;idx++){
  const rec=ordered[idx]
  const factor=conv?conv.factors[idx]:(rec.unit===targetUnit?1:0)
  const fallbackBrand=firstBrand(rec.alias)
  for(const a of splitBrands(rec.alias))recordBrand(a)
  if(idx>0){
   if(!primary.spec&&rec.spec)primary.spec=rec.spec
   if(!primary.place&&rec.place)primary.place=rec.place
   if(!primary.photo&&rec.photo)primary.photo=rec.photo
   if(primary.limit===null&&rec.limit!==null)primary.limit=rec.limit
   if(rec.note&&!primary.note.includes(rec.note))primary.note=[primary.note,rec.note].filter(Boolean).join('；').slice(0,1000)
   if(rec.shopping)primary.shopping=true
   if(rec.audience!==primary.audience)primary.audience='both'
  }
  for(const raw of rec.batches){
   const b=copy(raw)
   if(seenIds.has(b.id))b.id=uid()
   seenIds.add(b.id)
   const br=(b.brand||fallbackBrand).trim()
   if(br){
    b.brand=br
    b.original=Boolean(b.original||isOriginatorBrand(br))
    recordBrand(br,b.original)
   }
   if(factor>0){
    if(b.qty!==null&&factor!==1)b.qty=round(b.qty*factor)
    if((unitChanged||idx>0)&&rec.spec&&(unitChanged||norm(rec.spec)!==norm(primary.spec))&&!b.lot.includes(rec.spec)){
     b.lot=utf8Slice([b.lot,rec.spec].filter(Boolean).join(' · '),180)
    }
   }else{
    const origQtyText=b.qty===null?'有':`${b.qty}${rec.unit}`
    if(b.qty!==0)b.qty=null
    const tag=[rec.spec,origQtyText].filter(Boolean).join(' ')
    if(tag&&!b.lot.includes(tag))b.lot=utf8Slice([b.lot,'原 '+tag].filter(Boolean).join(' · '),180)
   }
   mergedBatches.push(b)
  }
 }
 if(unitChanged&&primary.limit!==null&&conv&&conv.factors[0]>1)primary.limit=round(primary.limit*conv.factors[0])
 primary.batches=mergedBatches
 primary.alias=mergeAliasList([...brandMap.values()])
 return [patch(primary),...ordered.slice(1).map(m=>patch(m,true))]
}
