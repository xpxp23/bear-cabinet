import {type Audience,type Med,type Group,type Patch,blank,batch,qty,adjust,patch,copy,deplete,guessIcon,guessUnit,names,norm,match,uid,until,validate,groupMatch,status,amount} from './domain'
export type Op='add'|'set'|'use'|'empty'|'delete'|'edit'|'query'
export const verbs:Record<Op,string>={add:'新买入',set:'还剩',use:'用掉',empty:'已用完',delete:'删除',edit:'修改',query:'查询'}
export interface Action{
 name:string;op:Op;qty:number|null;unit:string;alias:string;spec:string;place:string;expiry:string;audience:Audience|'';opened:string;lot:string;uncertain:boolean;evidence:string
}
export type Draft=Action & {key:string;target:string;options:string[];include:boolean;reason:string;verified:boolean}
export const action=(over:Partial<Action>={}):Action=>({op:'add',name:'',qty:null,unit:'',alias:'',spec:'',place:'',expiry:'',opened:'',lot:'',audience:'',uncertain:false,evidence:'',...over})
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
const queryWords=/多少|几(?!乎)|有没有|有没|还有吗|还在吗|哪里|在哪|什么药|哪些|何时|什么时候|查一?下|[?？吗呢]$/
const shopping=/买了|新买|买来|采购|新增|添加|进货|购入|买入|补货|再买|入库|新购|买回|买的|新添/
const finished=/用光|用完|吃完|吃光|喝完|没有了|没了|耗尽|空了|清零|已空|清空/
const set=/还剩|还剩下|剩余|只剩|剩下|还有|剩|改[成为]|现在是|数量|库存为|余量|设为|盘点/
const removing=/用掉|吃掉|用去|用了|吃了|喝了|消耗|减少|减掉|拿走|取走|扣掉/
function readClause(raw:string,items:Med[],fallback?:Op):Action{
 let s=raw.trim().replace(/[“”「」"'。\s]/g,'').replace(/^[和及跟]/,'')
 const a=action()
 if(queryWords.test(s)&&!/(什么药|哪些).*(买了|新买)/.test(s))a.op='query'
 else if(/删除|删掉|移除/.test(s))a.op='delete'
 else if(finished.test(s))a.op='empty'
 else if(removing.test(s))a.op='use'
 else if(set.test(s)||/有$/.test(s))a.op='set'
 else if(shopping.test(s)||/^买/.test(s))a.op='add'
 else if(/放在|放到|移到|有效期|过期|开封/.test(s))a.op='edit'
 else a.op=fallback||'add'
 const loc=s.match(/(?:放在|放到|移到|存在|位置是?|放进|放回)(.{1,60}?)(?=有效期|保质期|20\d\d|$)/)
 if(loc){a.place=loc[1];s=s.replace(loc[0],'')}
 const date=s.match(/(?:有效期(?:到|至|是)?|效期至?|到期日?|截止)?(20\d\d[年.\/ -]?\d{1,2}(?:[月.\/ -]?\d{1,2}日?|月)?)(?:到期|过期|开封)?/)
 if(date){if(date[0].includes('开封'))a.opened=normalizedDate(date[1]);else a.expiry=normalizedDate(date[1]);s=s.replace(date[0],'')}
 if(/给孩子|孩子的|给宝宝|儿童的|孩子用|儿童用|小孩的|给小孩|小朋友的/.test(s))a.audience='child'
 else if(/大人|成人的|给成人|成人用|^成人(?!药箱)/.test(s))a.audience='adult'
 else if(/全家|共用|都能用/.test(s))a.audience='both'
 const pack=s.match(/每(?:一)?(盒|瓶|包|板|箱|袋)(?:有|装)?([零一二两三四五六七八九十百\d]+)(袋|片|粒|支|小包|包|贴|瓶|板)/)
 if(pack){a.spec=pack[2]+pack[3]+'/'+pack[1];s=s.replace(pack[0],'')}
 const trailing=s.match(/(?:还剩|还有|剩余|只剩|剩下|剩|余量|改成|改为|数量)([零〇一二两三四五六七八九十百千半]+|\d+(?:\.\d+)?)$/)
 if(trailing){a.qty=number(trailing[1]);s=s.slice(0,-trailing[1].length)}
 const q=s.match(quant)
 if(q){a.qty=number(q[1])+(q[3]?0.5:0);a.unit=q[2].toLowerCase().replace('ml','毫升');s=s.replace(q[0],'')}
 if(pack&&a.qty!==null&&q?.[2]===pack[1]){a.qty*=number(pack[2]);a.unit=pack[3].replace('小包','包')}
 if(a.op==='empty')a.qty=0
 const cleaned=s.replace(/(儿童用的?|孩子的药|^儿童药(?=买|新)|^儿童的|^给孩子买的|^大人用的?|我家)/g,'')
 .replace(/(麻烦|帮我|请|咱家|今天|昨天|刚刚|刚才|刚|家里|之前买的|之前|那个|这个|这个药|现在|目前|总共|一共|只|再|给孩子的?|给宝宝的?|小孩的|儿童的|孩子的|大人用的?|成人用的?|成人的|大人的|成人|共用|全家|我们|我|把|将|新买回来了?|新买了?|又买了?|买了|买来|买回来|刚入手|新增|添了|新购入?|采购了?|添加了?|购入了?|入库了?|补货了?|有了|改为|改成|改到|数量|库存为?|设为|用了|吃了|喝了|用掉了?|吃掉了?|减掉了?|消耗了?|扣掉了?|拿走了?|还剩下?|只剩|剩余|剩下|余量|还有|剩|删除|删掉|移除|用完了?|已用完|吃完了?|喝完了?|吃光了?|用光了?|清零|没了|没有了|空了|用去|已空|耗尽|清空|已经|买入|有效期至?|开封|换到|仅剩|等于|的药品|盘点|：|:|也)/g,'')
 .replace(/^(有|买|多了|的|加上)|([了的有啊吧呀]|还|已|在|是|和|共|药品库存)$/g,'').replace(/^(有|的)/,'')
 const found=items.flatMap(m=>names(m)).filter(n=>norm(s).includes(n)).sort((a,b)=>b.length-a.length)
 a.name=cleaned
 if(found[0] && (a.op==='query'||a.op!=='add'&&found[0].length>=2&&cleaned.length-found[0].length<=3))a.name=found[0]
 if(a.op==='query'&&!found[0])a.name=cleaned.replace(/有没有|有没|还有吗|在哪儿?|放在哪|位置|在哪一层|哪里|哪|还有|还|几[盒袋瓶支包片粒]?|多少|[?？吗呢]|查一?下|什么时候|吗/g,'').replace(/有$/,'')
 if(/没有用完|没[有还]?(?:用|吃|喝|买)|不删|取消|撤销|不要|[不未别]|不是|别改|别动|不要|不确定|大概|好像|好象|可能|或者|差不多|[和、]|不对|错了|没用完|别删|别扣|不用|如果|不用了|还没|可以用|能吃|^能否|剂量/.test(raw)){a.uncertain=true;a.evidence='原话需要核对'}
 if(/(?:没有|没|未)(?:用|吃|喝)完|别(?:删除|改|扣)|不要|取消|不想/.test(raw)){a.op='query';a.name=found[0]||cleaned}
 if(/[吃喝用]几|能不能|该吃|用法|剂量|该不该|可以吃|用量/.test(raw))a.op='query'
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
 if(a.qty!==null){prev.qty=a.qty;prev.op=a.op;prev.unit=a.unit||prev.unit}
 continue
 }
 actions.push(a)
 }
 return actions
}
export function sanitize(raw:unknown):Action{
 const a=action()
 if(!raw||typeof raw!=='object'){a.uncertain=true;return a}
 const c=raw as Record<string,unknown>
 for(const k of ['name','alias','spec','unit','place','expiry','opened','lot','evidence'] as const)
 if(typeof c[k]==='string')a[k]=c[k].trim().slice(0,k==='unit'?12:k==='name'?80:100)
 if(typeof c.op==='string'&&Object.hasOwn(verbs,c.op))a.op=c.op as Op
 if(['child','adult','both'].includes(String(c.audience)))a.audience=c.audience as Audience
 if(typeof c.qty==='number'&&c.qty>=0&&c.qty<=9999999)a.qty=c.qty
 a.uncertain=c.uncertain===true||!a.name||(c.qty!==null&&a.qty===null)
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
 else if(one&&a.spec&&one.spec&&norm(a.spec)!==norm(one.spec))reason='规格不同，请分开记录'
 else if(one&&a.unit&&one.unit!==a.unit&&a.qty!==null&&a.op!=='empty')reason='现有库存单位为'+one.unit+'，请先换算或新增'
 else if(one&&a.audience&&!groupMatch(one,a.audience==='both'?'all':a.audience))reason='与原有分类不一致'
 if(reason)target=''
 if(!options.length&&a.op==='add')target='new'
 return {...a,key:uid(),target,options:options.map(m=>m.id),include:true,reason,verified:!a.uncertain,
 unit:a.unit||one?.unit||guessUnit(a.name),audience:a.audience||one?.audience||(g==='adult'?'adult':'child')}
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
 if(!old){m.unit=d.unit||'盒';m.icon=guessIcon(m.name,m.unit);m.alias=d.alias;m.spec=d.spec}
 if(d.place)m.place=d.place
 const b={...batch(d.qty,d.expiry),lot:d.lot,opened:d.opened}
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
 if(live.length>1 && (d.expiry||d.opened||d.lot||d.op==='set'&&(d.qty===null||qty(m)===null)))throw Error('有多个批次，请在药品详情里分批修改')
 if(d.op==='set'&&live.length===0&&d.qty!==0)m.batches.push(b)
 else if(live.length<=1){
 const t=live[0]||m.batches.at(-1)!
 if(d.op==='set')t.qty=d.qty
 if(d.expiry)t.expiry=d.expiry
 if(d.opened)t.opened=d.opened
 if(d.lot)t.lot=d.lot
 }else if(d.op==='set')adjust(m,d.qty!)
 }else throw Error('请选择库存操作')
 if(d.op==='add'&&qty(m)!==0)m.shopping=false
 const invalid=validate(m);if(invalid)throw Error(invalid)
 return patch(m)
}
export function answer(text:string,as:Action[],items:Med[],days:number){
 let list=items
 if(/儿童|孩子|小孩|宝宝/.test(text))list=list.filter(m=>groupMatch(m,'child'))
 if(/成人|大人/.test(text))list=list.filter(m=>groupMatch(m,'adult'))
 if(/过期|到期|临期/.test(text))list=list.filter(m=>/已过期/.test(text)?status(m,days).expired:(status(m,days).soon||status(m,days).expired))
 else if(/哪些.*(用完|没了)|什么药.*用完/.test(text))list=list.filter(m=>qty(m)===0)
 else if(/(库存不足|补货|不够了|快没了)/.test(text))list=list.filter(m=>m.shopping||qty(m)===0||status(m).low)
 else if(!/哪些|有什么药|什么药品|都有啥/.test(text))list=list.filter(m=>as.some(a=>!!a.name&&match(m,a.name)))
 return list
}
export function summary(m:Med){return [m.name,amount(m),m.place].filter(Boolean).join(' · ')}
