import assert from 'node:assert/strict'
import test from 'node:test'
import {blank,batch,qty,status,match,groupMatch,adjust,daysLater,asDay,amount,names,deplete} from '../web/src/domain'
import {parseText,answer,draft,fromDraft,combine,sanitize,action} from '../web/src/intent'
import {photoActions} from '../web/src/photo'
const make=(name:string,q:number|null,unit:string,alias='')=>({...blank('child',name),alias,unit,batches:[batch(q)]})
const items=[make('蒙脱石散',4,'袋','思密达'),make('布洛芬混悬液',1,'瓶','美林'),make('开瑞坦',null,'盒')]
const read=(s:string)=>parseText(s,items)
test('有、用完、补货，三种状态互不混淆',()=>{
 const m=make('甲',null,'袋');m.limit=3
 assert.equal(qty(m),null);assert.equal(amount(m),'有')
 assert(!status(m).low&&!status(m).empty)
 assert.throws(()=>adjust(m,1))
 m.batches.push(batch(2));assert.equal(qty(m),null)
 deplete(m);assert(status(m).empty)
 adjust(m,1.5);assert(status(m).low)
})
test('实际批次的有效期，月底、闰年与空批次',()=>{
 assert.equal(asDay('2028-02'),'2028-02-29')
 const m=make('甲',null,'盒');m.batches=[batch(null,daysLater(-1)),batch(2,daysLater(30)),batch(0,daysLater(5))]
 assert(status(m).soon&&status(m).expired)
 assert(!status(m,10).soon)
 m.batches[0].qty=0;assert(!status(m).expired)
})
test('别名、拼音、首字母与共用分类',()=>{
 const m={...items[1],audience:'both' as const}
 assert(match(m,'mL'));assert(match(m,'blf'));assert(match(m,'meilin'));assert(match(m,'美林'))
 assert(groupMatch(m,'child')&&groupMatch(m,'adult')&&groupMatch(m,'all'))
 assert(!groupMatch(items[2],'adult'))
})
test('中文、半瓶、包装换算、日期、位置、默认有',()=>{
 let [a]=read('今天新买了两盒蒙脱石散，每盒十袋，放在客厅药箱第二层。')
 assert.deepEqual([a.name,a.qty,a.unit,a.place],['蒙脱石散',20,'袋','客厅药箱第二层'])
 assert.equal(read('新买了开瑞坦')[0].qty,null)
 assert.equal(read('蒙脱石散还剩3')[0].qty,3)
 assert.equal(read('开瑞坦有')[0].qty,null)
 assert.equal(read('美林只剩半瓶')[0].qty,.5)
 assert.equal(read('新买了两瓶美林，有效期至2027年5月')[0].expiry,'2027-05')
 assert.equal(read('新买了儿童用的蒙脱石散')[0].name,'蒙脱石散')
})
test('多药句与数量',()=>{
 for(const s of ['买了两盒蒙脱石散和三瓶美林','新买了美林、蒙脱石散和开瑞坦','美林还剩半瓶 蒙脱石散用完了'])assert(read(s).length>=2,s)
 const as=read('美林还剩半瓶，蒙脱石散还有三袋，之前买的那个开瑞坦已经用完了。')
 assert.deepEqual(as.map(a=>[a.name,a.qty]),[['美林',.5],['蒙脱石散',3],['开瑞坦',0]])
 assert.deepEqual(as.map(a=>amount(fromDraft(draft(a,items,'child'),items).after)),['0.5 瓶','3 袋','已用完'])
})
test('否定、问句、改口不写库存',()=>{
 for(const s of ['蒙脱石散没有用完','美林还剩几瓶','家里还有美林吗？','不要删除开瑞坦','美林用完了，改为有']){
 const a=read(s)[0];assert(a.op==='query'||a.uncertain,s)
 }
 assert.equal(answer('家里还有美林吗？',read('家里还有美林吗？'),items,90).length,1)
})
test('同名歧义、单位变化和未清点库存不误扣',()=>{
 const mixed=items.concat(make('蒙脱石散',2,'盒'))
 assert.equal(draft(read('蒙脱石散用完了')[0],mixed,'child').target,'')
 const d=draft(read('蒙脱石散还剩3盒')[0],items,'child')
 assert.equal(d.target,'');assert.throws(()=>fromDraft({...d,target:items[0].id},items))
 assert.throws(()=>fromDraft(draft(read('开瑞坦用了一盒')[0],items,'child'),items))
})
test('多盒合照按同款合并，不同规格保持独立',()=>{
 const a=action({name:'样本',qty:1,unit:'盒'})
 assert.deepEqual(combine([a,a,{...a,spec:'100ml'}]).map(x=>x.qty),[2,1])
 const lines=['蒙脱石散','蒙脱石散','小儿感冒颗粒','每盒10袋'].map((text,i)=>({text,w:220,h:40,x:i*300,y:45,confidence:.99}))
 const result=combine(photoActions(lines,'',[]))
 assert.deepEqual(result.map(a=>[a.name,a.qty]),[['蒙脱石散',2],['小儿感冒颗粒',1]])
 assert(result.every(a=>a.uncertain))
 assert(sanitize({qty:'2',op:'random'}).uncertain)
})
