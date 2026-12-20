import {type Med,labels,qty,today,when,status} from './domain'
import type {SheetData} from 'write-excel-file/browser'
export async function copyText(text:string){
 if(navigator.clipboard&&window.isSecureContext){try{await navigator.clipboard.writeText(text);return}catch{}}
 const t=document.createElement('textarea')
 t.value=text;t.style.cssText='position:fixed;top:10px;left:0;opacity:0.01;font-size:16px'
 ;(document.querySelector('dialog[open]')||document.body).appendChild(t)
 t.focus();t.select();t.setSelectionRange(0,text.length)
 const ok=document.execCommand('copy');t.remove()
 if(!ok)throw Error('浏览器未允许复制，请使用系统分享或截屏')
}
export async function excel(items:Med[],days:number){
 const {default:write}=await import('write-excel-file/browser')
 const rows=items.map(m=>{
 const s=status(m,days)
 const state=[s.empty?'已用完':'',s.low?'库存不足':'',s.expired?'已过期':'',s.soon?'即将过期':'',m.shopping?'待补货':''].filter(Boolean).join('、')
 return [m.name,m.alias,m.spec,labels[m.audience],qty(m)??'有',m.unit,state,m.place,m.limit,m.note,when(m.updated)]
 })
 const list=items.flatMap(m=>m.batches.map((b,i)=>[m.name,m.alias,b.brand||'',b.original?'是':'',m.spec,i+1,b.lot,b.qty??'有',m.unit,b.expiry,b.opened,b.added,m.place]))
 const sheet=(names:string[],data:(string|number|null)[][]):SheetData=>[
 names.map(value=>({value,fontWeight:'bold',height:28,color:'#ffffff',backgroundColor:'#108A75',alignVertical:'center'})),
 ...data.map((r,k)=>r.map(v=>({value:v??'',height:22,backgroundColor:k%2?'#F2F8F7':'#FFFFFF'})))]
 const widths=(n:number[])=>n.map(width=>({width}))
 await write([{sheet:'家庭库存',stickyRowsCount:1,columns:widths([28,16,20,12,10,10,20,24,12,36,22]),data:sheet(['药品名称','品牌 / 别名','规格','家庭分类','数量','单位','状态','存放位置','提醒阈值','备注','最后更新'],rows)},
 {sheet:'药品批次',stickyRowsCount:1,columns:widths([28,16,16,8,20,12,16,12,10,16,16,16,24]),data:sheet(['药品名称','通用名别名','本批品牌','原研','规格','批次序号','批号','剩余数量','单位','有效期至','开封日期','购入日期','存放位置'],list)}],{fontFamily:'Microsoft YaHei',fontSize:11}).toFile('小熊药箱-'+today()+'.xlsx')
}
