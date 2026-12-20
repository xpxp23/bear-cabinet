import {type Audience,type Med,type Group,type Patch,blank,batch,qty,round,adjust,patch,copy,deplete,guessIcon,guessUnit,names,norm,match,uid,until,validate,groupMatch,status,amount,active,utf8Slice,firstBrand,isOriginatorBrand,medBrands,mergeAliasList,parsePackSpec,resolveCommonUnit} from './domain'
export type Op='add'|'set'|'use'|'empty'|'delete'|'edit'|'query'
export const verbs:Record<Op,string>={add:'新买入',set:'还剩',use:'用掉',empty:'已用完',delete:'删除',edit:'修改',query:'查询'}
export interface Action{
 name:string;op:Op;qty:number|null;unit:string;alias:string;original?:boolean;spec:string;place:string;expiry:string;audience:Audience|'';opened:string;lot:string;note:string;uncertain:boolean;evidence:string
}
export type Draft=Action & {key:string;target:string;batchId:string;options:string[];include:boolean;reason:string;verified:boolean}
export const action=(over:Partial<Action>={}):Action=>({op:'add',name:'',qty:null,unit:'',alias:'',original:false,spec:'',place:'',expiry:'',opened:'',lot:'',note:'',audience:'',uncertain:false,evidence:'',...over})
const digits='零一二三四五六七八九'
export function number(s:string){
 if(/^\d+(\.\d+)?$/.test(s))return Number(s)
 if(s==='半')return 0.5
 let count=0,last=-1
 for(const c of s.replaceAll('两','二').replaceAll('〇','零')){
 const n=digits.indexOf(c)
 if(n>=0)last=last<0?n:last*10+n
 else{const mul=({十:10,百:100,千:1000} as Record<string,number>)[c];if(!mul)return NaN;count+=(last<0?1:last)*mul;last=-1}
 }
 return count+Math.max(last,0)
}
export function normalizedDate(s:string){
 const m=s.match(/(20\d\d)[.年\/ -]?([01]?\d)(?:[.月\/ -]?([0-3]?\d))?/)
 if(!m)return ''
 const d=m[1]+'-'+m[2].padStart(2,'0')+(m[3]?'-'+m[3].padStart(2,'0'):'')
 return isNaN(until(d))?'':d
}
const quant=/(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千半]+)(毫升|毫克|ml|mL|盒|袋|瓶|支|片|包|粒|板|贴|管|个|罐|克|枚|条|颗|箱|件|套|对|卷|块|次|喷)(半)?/i
const queryWords=/多少|(?:还有|剩|有|吃|喝|用)几|几(?:盒|袋|瓶|支|片|粒|个|包|管|板|贴|条|颗|罐|种)[?？吗呢]?$|有没有|有没|还有吗|还在吗|哪里|在哪|什么药|哪些|何时|什么时候|查一?下|[?？吗呢]$/
const shopping=/买了|新买|买来|采购|新增|添加|进货|购入|买入|补货|再买|入库|新购|买回|买的|新添/
const finished=/用光|用完|吃完|吃光|喝完|没有了|没了|耗尽|空了|清零|已空|清空/
const set=/还剩|还剩下|剩余|只剩|剩下|还有|剩|改[成为]|现在是|数量|库存为|余量|设为|盘点/
const removing=/用掉|吃掉|用去|用了|吃了|喝了|消耗|减少|减掉|拿走|取走|扣掉/
const editWords=/放在|放到|移到|有效期|过期|开封|改成|改为|备注/
function readClause(raw:string,items:Med[],fallback?:Op):Action{
 let s=raw.trim().replace(/[“”「」"'。\s]/g,'').replace(/^[和及跟]/,'')
 const a=action()
 if(queryWords.test(s)&&!/(什么药|哪些).*(买了|新买)/.test(s))a.op='query'
 else if(/删除|删掉|移除/.test(s))a.op='delete'
 else if(finished.test(s))a.op='empty'
 else if(removing.test(s))a.op='use'
 else if(set.test(s)||/有$/.test(s))a.op='set'
 else if(shopping.test(s)||/^买/.test(s))a.op='add'
 else if(editWords.test(s))a.op='edit'
 else a.op=fallback||'add'
 const loc=s.match(/(?:放在|放到|移到|存在|位置是?|放进|放回)(.{1,60}?)(?=有效期|保质期|20\d\d|$)/)
 if(loc){a.place=loc[1];s=s.replace(loc[0],'')}
 const date=s.match(/(?:有效期(?:到|至|是)?|效期至?|到期日?|截止)?(20\d\d[年.\/ -]?\d{1,2}(?:[月.\/ -]?\d{1,2}日?|月)?)(?:到期|过期|开封)?/)
 if(date){
  const nd=normalizedDate(date[1])
  if(date[0].includes('开封')){if(nd.length===10)a.opened=nd}
  else a.expiry=nd
  s=s.replace(date[0],'')
 }
 if(/给孩子|孩子的|给宝宝|儿童的|孩子用|儿童用|小孩的|给小孩|小朋友的|改成儿童|改为儿童/.test(s))a.audience='child'
 else if(/大人|成人的|给成人|成人用|^成人(?!药箱)|改成成人|改为成人/.test(s))a.audience='adult'
 else if(/全家|共用|都能用|改成共用|改为共用/.test(s))a.audience='both'
 const pack=s.match(/每(?:一)?(盒|瓶|包|板|箱|袋)(?:有|装)?([零一二两三四五六七八九十百\d]+)(袋|片|粒|支|小包|包|贴|瓶|板)/)
 if(pack){a.spec=pack[2]+pack[3]+'/'+pack[1];s=s.replace(pack[0],'')}
 const doseSpec=s.match(/\d+(?:\.\d+)?(?:ml|mL|mg|ug|μg|g|IU|毫升|毫克|微克|克)(?:[:：\/]\d+(?:\.\d+)?(?:ml|mL|mg|ug|μg|g|IU|毫升|毫克|微克|克))(?:[*×xX]\d+(?:支|袋|片|粒|贴|包|瓶|管|板)(?:\/[盒包瓶箱袋])?)?/i)
 if(doseSpec&&!a.spec){a.spec=doseSpec[0];s=s.replace(doseSpec[0],'')}
 const preFound=items.flatMap(m=>names(m)).filter(n=>n.length>=2&&norm(s).includes(n)).sort((a,b)=>b.length-a.length)
 const trailing=s.match(/(?:还剩|还有|剩余|只剩|剩下|剩|余量|改成|改为|数量)([零〇一二两三四五六七八九十百千半]+|\d+(?:\.\d+)?)$/)
 if(trailing){a.qty=number(trailing[1]);s=s.slice(0,-trailing[1].length)}
 // Avoid matching numbers/units embedded inside a known medicine name (e.g. "50ml生理盐水", "一贴灵")
 const scanSource=preFound[0]?s.replace(new RegExp(preFound[0].replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i'),''):s
 const q=scanSource.match(quant)
 if(q){a.qty=number(q[1])+(q[3]?0.5:0);a.unit=q[2].toLowerCase().replace('ml','毫升');s=s.replace(q[0],'')}
 if(pack&&a.qty!==null&&q?.[2]===pack[1]){a.qty*=number(pack[2]);a.unit=pack[3].replace('小包','包')}
 if(a.op==='empty')a.qty=0
 if(a.op==='set'&&a.qty===null&&(a.audience||a.place||a.expiry||a.opened)&&/(?:改成|改为)/.test(raw))a.op='edit'
 const cleaned=s.replace(/(儿童用的?|孩子的药|^儿童药(?=买|新)|^儿童的|^给孩子买的|^大人用的?|我家)/g,'')
 .replace(/(麻烦|帮我|请|咱家|今天|昨天|刚刚|刚才|刚|家里|之前买的|之前|那个|这个|这个药|现在|目前|总共|一共|只|再|给孩子的?|给宝宝的?|小孩的|儿童的|孩子的|大人用的?|成人用的?|成人的|大人的|成人|共用|全家|我们|我|把|将|新买回来了?|新买了?|又买了?|买了|买来|买回来|刚入手|新增|添了|新购入?|采购了?|添加了?|购入了?|入库了?|补货了?|有了|改为|改成|改到|数量|库存为?|设为|用了|吃了|喝了|用掉了?|吃掉了?|减掉了?|消耗了?|扣掉了?|拿走了?|还剩下?|只剩|剩余|剩下|余量|还有|剩|删除|删掉|移除|用完了?|已用完|吃完了?|喝完了?|吃光了?|用光了?|清零|没了|没有了|空了|用去|已空|耗尽|清空|已经|买入|有效期至?|开封|换到|仅剩|等于|的药品|盘点|：|:|也)/g,'')
 .replace(/^(有|买|多了|的|加上)|([了的有啊吧呀]|还|已|在|是|和|共|药品库存)$/g,'').replace(/^(有|的)/,'')
 const found=preFound.length?preFound:items.flatMap(m=>names(m)).filter(n=>norm(s).includes(n)).sort((a,b)=>b.length-a.length)
 a.name=cleaned
 if(found[0] && (a.op==='query'||a.op!=='add'&&found[0].length>=2&&cleaned.length-found[0].length<=3))a.name=found[0]
 if(a.op==='query'&&!found[0])a.name=cleaned.replace(/有没有|有没|还有吗|在哪儿?|放在哪|位置|在哪一层|哪里|哪|还有|还|几[盒袋瓶支包片粒]?|多少|[?？吗呢]|查一?下|什么时候|吗/g,'').replace(/有$/,'')
 if(/没有用完|没[有还]?(?:用|吃|喝|买)|不删|取消|撤销|不要|[不未别]|不是|别改|别动|不确定|大概|好像|好象|可能|或者|差不多|[和、]|不对|错了|没用完|别删|别扣|不用|如果|不用了|还没|可以用|能吃|^能否|剂量/.test(raw)){a.uncertain=true;a.evidence='原话需要核对'}
 if(/(?:没有|没|未)(?:用|吃|喝)完|别(?:删除|改|扣)|不要|取消|不想/.test(raw)&&!/(?:还剩|只剩|剩下|新买|买了|新增|入库|改成|改为)/.test(raw)){a.op='query';a.name=found[0]||cleaned}
 if(/[吃喝用]几|能不能|该吃|用法|剂量|该不该|可以吃|用量/.test(raw)&&!shopping.test(raw)&&!set.test(raw)){a.op='query'}
 return a
}
export function parseText(text:string,items:Med[]):Action[]{
 const pieces=text.normalize('NFKC').replace(/(?:,|，|\s)*(?=每盒|每瓶|每板|每箱|放在|放到|有效期|放进|开封日期)/g,'')
 .replace(/(然后|另外|以及|还有一个是|、|并且)/g,'，').replace(/([袋粒片包瓶盒支]|完了)\s+(?=[\u4e00-\u9fa5]{1,20}(?:还剩|用完|吃完|买了|还有|剩下))/g,'$1，').replace(/(散|液|林|片|膏|粒|囊|坦|丸|剂|粉|霜|贴|水|糖浆)和(?=[\u4e00-\u9fa5])/g,'$1，').replace(/(和|、|跟)(?=.{0,18}(?:还剩|用完|买了|剩下|[\d一二两三四五六七八九十半][袋包盒瓶支片粒]))/g,'，')
 .split(/[，,；;\n。！]+/).map(t=>t.trim()).filter(Boolean)
 const actions:Action[]=[]
 for(const s of pieces){
 if(actions.length&&/^(这些|都|全部|给孩子的|给大人的|是给|儿童用$|成人用$|孩子用$)/.test(s)){
 if(/孩子|儿童|宝宝/.test(s))actions.forEach(a=>a.audience='child')
 if(/大人|成人/.test(s))actions.forEach(a=>a.audience='adult')
 if(s.match(/放在(.+)/))actions.forEach(a=>a.place=s.match(/放在(.+)/)![1])
 continue
 }
 const a=readClause(s,items,actions[0]?.op)
 if(!a.name&&actions.length){
 const prev=actions.at(-1)!
 if(/(改为|改成|换成|不对|错了)/.test(s)){prev.uncertain=true;prev.op='set';prev.qty=a.qty;prev.evidence='原话有更正，请核对';continue}
 if(a.place)prev.place=a.place
 if(a.expiry)prev.expiry=a.expiry
 if(a.audience)prev.audience=a.audience
 if(a.qty!==null){prev.qty=a.qty;prev.op=a.op;prev.unit=a.unit||prev.unit}
 continue
 }
 actions.push(a)
 }
 return actions
}
const opAliases:Record<string,Op>={
 add:'add',buy:'add',create:'add',new:'add',insert:'add',
 set:'set',stock:'set',count:'set',
 use:'use',consume:'use',take:'use',reduce:'use',
 empty:'empty',deplete:'empty',depleted:'empty',clear:'empty',
 delete:'delete',remove:'delete',del:'delete',
 edit:'edit',update:'edit',modify:'edit',change:'edit',move:'edit',
 query:'query',search:'query',find:'query',list:'query',check:'query',
}
export function sanitize(raw:unknown):Action{
 const a=action()
 if(!raw||typeof raw!=='object'){a.uncertain=true;return a}
 const c=raw as Record<string,unknown>
 for(const k of ['name','alias','spec','unit','place','expiry','opened','lot','note','evidence'] as const)
 if(typeof c[k]==='string')a[k]=c[k].trim().slice(0,k==='unit'?12:k==='name'?80:k==='note'?1000:100)
 if(a.lot)a.lot=utf8Slice(a.lot,180)
 if(a.expiry)a.expiry=normalizedDate(a.expiry)
 if(a.opened){const nd=normalizedDate(a.opened);a.opened=nd.length===10?nd:''}
 let badOp=false
 if(typeof c.op==='string'){
  const mapped=opAliases[c.op.trim().toLowerCase()]
  if(mapped)a.op=mapped
  else badOp=true
 }
 if(['child','adult','both'].includes(String(c.audience)))a.audience=c.audience as Audience
 if(c.original===true||isOriginatorBrand(a.alias))a.original=true
 let coercedQty=false
 if(typeof c.qty==='number'&&Number.isFinite(c.qty)&&c.qty>=0&&c.qty<=9999999){
  a.qty=c.qty
 }else if(typeof c.qty==='string'&&c.qty.trim()!==''){
  const parsed=Number(c.qty.trim())
  if(Number.isFinite(parsed)&&parsed>=0&&parsed<=9999999){a.qty=parsed;coercedQty=true}
 }
 a.uncertain=c.uncertain===true||badOp||coercedQty||!a.name||(c.qty!==null&&c.qty!==undefined&&a.qty===null)
 return a
}
export function combine(as:Action[]){
 const out:Action[]=[]
 for(const it of as){
 const prev=out.find(a=>a.op==='add'&&it.op==='add'&&a.name&&(['name','alias','unit','spec','expiry','lot','audience','place'] as const).every(k=>norm(a[k])===norm(it[k])))
 if(!prev)out.push(copy(it))
 else{
 prev.qty=prev.qty===null||it.qty===null?null:prev.qty+it.qty
 prev.uncertain=true;prev.evidence='相同包装已合并，请核对总数'
 }
 }
 return out
}
export function draft(a:Action,items:Med[],g:Group):Draft{
 const keys=[a.name,a.alias].map(norm).filter(Boolean)
 const exact=items.filter(m=>names(m).some(n=>keys.includes(n)))
 const possible=exact.length?exact:items.filter(m=>keys.some(k=>k.length>1&&names(m).some(n=>n.includes(k))))
 let options=possible
 if(a.spec&&possible.length>1){
 const narrow=possible.filter(m=>norm(m.spec)===norm(a.spec))
 if(narrow.length===1)options=narrow
 }
 const one=options.length===1?options[0]:undefined
 let reason='',target=one?.id||''
 if(!one&&options.length)reason='同名或相近，请选择药品'
 else if(!one&&a.op!=='add')reason='药箱里没找到这条记录'
 else if(one && !exact.length)reason='药名不完全一致'
 let adjQty=a.qty,adjUnit=a.unit,convNote=''
 if(one&&a.op==='add'&&a.unit&&one.unit!==a.unit&&a.qty!==null){
  const parsed=parsePackSpec(a.spec,a.unit)
  if(parsed&&parsed.subUnit===one.unit){adjQty=round(a.qty*parsed.factor);adjUnit=one.unit;convNote=`已按 ${a.spec} 换算为 ${adjQty}${one.unit}`}
 }
 if(!reason&&one&&adjUnit&&one.unit!==adjUnit&&adjQty!==null&&a.op!=='empty'&&a.op!=='edit')reason='现有库存单位为'+one.unit+'，请先换算或新增'
 else if(one&&a.audience&&a.op!=='edit'&&!groupMatch(one,a.audience==='both'?'all':a.audience))reason='与原有分类不一致'
 if(reason)target=''
 if(!options.length&&a.op==='add')target='new'
 const specNote=one&&!reason&&a.spec&&one.spec&&norm(a.spec)!==norm(one.spec)&&a.op==='add'?'规格不同，将并入同药新批次':''
 const brandNote=one&&!reason&&a.alias&&one.alias&&!names(one).includes(norm(a.alias))&&a.op==='add'?'不同品牌，将并入同药新批次':''
 const evidence=[a.evidence,convNote,brandNote,specNote].filter(Boolean).join(' · ')
 const live=one?active(one):[]
 return {...a,qty:adjQty,original:Boolean(a.original||isOriginatorBrand(a.alias)),evidence,key:uid(),target,batchId:live.length===1?live[0].id:'',options:options.map(m=>m.id),include:true,reason,verified:!a.uncertain,
 unit:adjUnit||one?.unit||guessUnit(a.name),audience:a.audience||one?.audience||(g==='adult'?'adult':'child')}
}
export function fromDraft(d:Draft,items:Med[]):Patch{
 if(!d.name.trim())throw Error('请补全药名')
 if(!d.target)throw Error(d.reason||'请选择要更新的药品')
 if(!d.verified)throw Error('请确认待核对的药品和数量')
 const old=items.find(m=>m.id===d.target)
 if(!old&&d.target!=='new')throw Error('药品已更改，请重新识别')
 if(!old&&!['add','set'].includes(d.op))throw Error('这个操作需要先选择已有药品')
 const m=old?copy(old):blank(d.audience||'child',d.name.trim())
 if(d.op==='delete')return patch(m,true)
 if(d.op==='empty'){deplete(m);return patch(m)}
 if(old&&d.qty!==null&&d.unit!==old.unit&&d.op!=='edit')throw Error('「'+m.name+'」的库存单位为'+m.unit+'，请换算数量或新增记录')
 if(!old){m.unit=d.unit||'盒';m.icon=guessIcon(m.name,m.unit);m.alias=d.alias;m.spec=d.spec;m.note=d.note}
 else if(d.op==='edit'){
  if(d.audience)m.audience=d.audience
  if(d.alias)m.alias=d.alias
  if(d.spec)m.spec=d.spec
  if(d.note)m.note=d.note
 }
 if(d.place)m.place=d.place
 const lotVal=old&&d.op==='add'&&d.spec&&old.spec&&norm(d.spec)!==norm(old.spec)&&!d.lot.includes(d.spec)?utf8Slice([d.lot,d.spec].filter(Boolean).join(' · '),180):d.lot
 const brandVal=firstBrand(d.alias)
 const isOrig=Boolean(d.original||isOriginatorBrand(brandVal))
 const b={...batch(d.qty,d.expiry,brandVal,isOrig),lot:lotVal,opened:d.opened}
 if(old&&d.op==='add'&&brandVal){
  const prevBrand=firstBrand(old.alias)
  if(prevBrand){
   for(const eb of m.batches){if(!eb.brand){eb.brand=prevBrand;if(isOriginatorBrand(prevBrand))eb.original=true}}
  }
  const combined=medBrands({...m,batches:[...m.batches,b]})
  m.alias=mergeAliasList(combined)
 }
 if(!old)m.batches=[b]
 else if(d.op==='add'){
 if(d.qty===0)throw Error('买入数量应大于 0，也可选择「有」')
 m.batches.push(b)
 }else if(d.op==='use'){
 if(!d.qty)throw Error('请填写用掉的具体数量')
 if(qty(m)===null)throw Error('「有」不能直接扣减，请改为记录「还剩」')
 adjust(m,qty(m)!-d.qty)
 }else if(d.op==='set'||d.op==='edit'){
 const live=m.batches.filter(b=>b.qty!==0)
 const picked=d.batchId?m.batches.find(x=>x.id===d.batchId):undefined
 if(live.length>1&&!picked&&(d.expiry||d.opened||d.lot||d.op==='set'&&(d.qty===null||qty(m)===null)))throw Error('有多个批次，请在上方选择目标批次或在药品详情里分批修改')
 if(d.op==='set'&&live.length===0&&d.qty!==0)m.batches.push(b)
 else if(picked||(live.length<=1)){
 const t=picked||live[0]||m.batches.at(-1)!
 if(d.op==='set')t.qty=d.qty
 if(d.expiry)t.expiry=d.expiry
 if(d.opened)t.opened=d.opened
 if(d.lot)t.lot=d.lot
 }else if(d.op==='set')adjust(m,d.qty!)
 }else throw Error('请选择库存操作')
 if((d.op==='add'||d.op==='set')&&qty(m)!==0&&(m.limit===null||(qty(m)!==null&&qty(m)!>m.limit)))m.shopping=false
 const invalid=validate(m);if(invalid)throw Error(invalid)
 return patch(m)
}
export function mergeDrafts(list:Draft[],snapshot:Med[]):Patch[]{
 const normalized=copy(list)
 // Pre-convert units across new 'add' drafts sharing the same medicine name when specs share a common sub-unit (e.g. 5支/包 + 10支/盒 -> 支)
 const newGroups=new Map<string,Draft[]>()
 for(const d of normalized){
  if(d.target==='new'&&d.op==='add'&&norm(d.name)){
   const k=norm(d.name);const g=newGroups.get(k);if(g)g.push(d);else newGroups.set(k,[d])
  }
 }
 for(const g of newGroups.values()){
  if(g.length<2)continue
  const conv=resolveCommonUnit(g.map(x=>({unit:x.unit||'盒',spec:x.spec})))
  if(conv&&new Set(g.map(x=>x.unit||'盒')).size>1){
   g.forEach((d,i)=>{
    const f=conv.factors[i]
    if(d.qty!==null&&f!==1)d.qty=round(d.qty*f)
    if(d.spec&&!d.lot.includes(d.spec))d.lot=utf8Slice([d.lot,d.spec].filter(Boolean).join(' · '),180)
    d.unit=conv.unit
   })
  }
 }
 const state=copy(snapshot)
 const byId=new Map<string,Patch>()
 const newByKey=new Map<string,string>()
 const order:string[]=[]
 for(const d of normalized){
  const key=norm(d.name)
  const existingNewId=d.target==='new'&&d.op==='add'&&key?newByKey.get(key):undefined
  let cur=existingNewId?{...d,target:existingNewId}:d
  if(existingNewId){
   const prevMed=state.find(m=>m.id===existingNewId)
   if(prevMed&&cur.unit&&cur.unit!==prevMed.unit){
    const origQtyText=cur.qty===null?'有':`${cur.qty}${cur.unit}`
    const tag=[cur.spec,origQtyText].filter(Boolean).join(' ')
    cur={...cur,qty:null,unit:prevMed.unit,lot:utf8Slice([cur.lot,'原 '+tag].filter(Boolean).join(' · '),180)}
   }
  }
  const p=fromDraft(cur,state)
  if(existingNewId&&p.after){
   const prevMed=state.find(m=>m.id===existingNewId)
   if(prevMed&&d.audience&&prevMed.audience!==d.audience)p.after.audience='both'
  }else if(d.target==='new'&&d.op==='add'&&key){
   newByKey.set(key,p.id)
  }
  const prev=byId.get(p.id)
  if(prev){
   if(prev.after===null)throw Error('同一药品已被标记删除，无法再叠加其他修改')
   byId.set(p.id,{id:p.id,version:prev.version,after:p.after})
  }else{
   byId.set(p.id,p);order.push(p.id)
  }
  const idx=state.findIndex(m=>m.id===p.id)
  if(p.after){
   if(idx>=0)state[idx]=copy(p.after)
   else state.push(copy(p.after))
  }else if(idx>=0){
   state.splice(idx,1)
  }
 }
 return order.map(id=>byId.get(id)!)
}
export function answer(text:string,as:Action[],items:Med[],days:number){
 let list=items
 const wantChild=/儿童|孩子|小孩|宝宝/.test(text)
 const wantAdult=/成人|大人/.test(text)
 if(wantChild&&!wantAdult)list=list.filter(m=>groupMatch(m,'child'))
 else if(wantAdult&&!wantChild)list=list.filter(m=>groupMatch(m,'adult'))
 if(/过期|到期|临期/.test(text))list=list.filter(m=>/已过期/.test(text)?status(m,days).expired:(status(m,days).soon||status(m,days).expired))
 else if(/哪些.*(用完|没了)|什么药.*用完/.test(text))list=list.filter(m=>qty(m)===0)
 else if(/(库存不足|补货|不够了|快没了)/.test(text))list=list.filter(m=>m.shopping||qty(m)===0||status(m).low)
 else if(!/哪些|有什么药|什么药品|都有啥/.test(text))list=list.filter(m=>as.some(a=>!!a.name&&match(m,a.name)))
 return list
}
export function summary(m:Med){return [m.name,amount(m),m.place].filter(Boolean).join(' · ')}
