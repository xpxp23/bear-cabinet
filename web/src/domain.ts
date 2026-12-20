import {pinyin} from 'pinyin-pro'
export type Audience='child'|'adult'|'both'
export type Group='child'|'adult'|'all'
export type Filter='all'|'soon'|'expired'|'low'|'empty'|'has'
export type Source='manual'|'quick'|'photo'|'text'|'voice'|'agent'|'import'|'ai'|'undo'|'shopping'
export type Batch={id:string;qty:number|null;expiry:string;opened:string;added:string;lot:string}
export type Med={reference?:string;id:string;version:number;name:string;alias:string;spec:string;audience:Audience;unit:string;place:string;note:string;photo:string;icon:number;limit:number|null;shopping:boolean;batches:Batch[];created:number;updated:number}
export type Patch={id:string;version:number;after:Med|null}
export type Entry={id:number;at:number;source:Source;changes:{before:Med|null;after:Med|null}[];undoOf:number;undone:number}
export type Pref={refs:boolean;days:number;service:string;model:string;baseUrl:string;cloud:boolean;custom:boolean;agent:boolean;lastBackup:string;backups:number}
export const labels:Record<Audience|'all',string>={child:'儿童',adult:'成人',both:'共用',all:'全部'}
export const sources:Record<Source,string>={manual:'手动编辑',quick:'快捷修改',photo:'拍照录入',text:'一句话记药',voice:'语音输入',agent:'Agent',import:'导入',ai:'在线识别',undo:'撤销',shopping:'补货清单'}
export const units=['盒','袋','瓶','支','片','粒','包','板','贴','管','个','罐','毫升','克','枚','条','颗']
export const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>v.toString(16).padStart(2,'0')).join('')
export const copy=<T>(x:T):T=>JSON.parse(JSON.stringify(x))
export const today=(t=Date.now())=>new Date(t+8*3600000).toISOString().slice(0,10)
export const daysLater=(d:number)=>today(Date.now()+d*86400000)
export function batch(qty:number|null=null,expiry=''):Batch{return {id:uid(),qty,expiry,opened:'',added:today(),lot:''}}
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
export function match(m:Med,search:string){
 const s=norm(search); if(!s)return true
 const n=m.name+' '+m.alias
 if(norm([n,m.spec,m.place,m.note,...m.batches.map(b=>b.lot)].join(' ')).includes(s))return true
 if(!/^[a-z]+$/.test(s))return false
 if(!cache.has(n))cache.set(n,norm(pinyin(n,{toneType:'none'})+' '+pinyin(n,{pattern:'first',toneType:'none'})))
 return cache.get(n)!.includes(s)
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
export function when(t:number){const d=new Date(t+28800000).toISOString();return d.slice(0,10).replaceAll('-','.')+' '+d.slice(11,16)}
export function validate(m:Med){
 if(!m.name.trim())return '请输入药品名称'
 if(!m.unit.trim())return '请选择库存单位'
 if(!m.batches.length)return '请保留至少一个批次'
 const bad=(q:number|null)=>q!==null&&(typeof q!=='number'||!Number.isFinite(q)||q<0||q>9999999||round(q)!==q)
 if(m.batches.some(b=>bad(b.qty))||bad(m.limit))return '请输入有效数量，最多保留三位小数'
 for(const b of m.batches)for(const d of [b.expiry,b.opened,b.added])if(d){
 if(!/^(19|20|21)\d\d-(0[1-9]|1[0-2])(-[0-3]\d)?$/.test(d)||!Number.isFinite(Date.parse(asDay(d)))||new Date(asDay(d)).toISOString().slice(0,10)!==asDay(d))return '日期有误，请重新选择'
 }
 return ''
}
