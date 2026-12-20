import assert from 'node:assert/strict'
import test from 'node:test'
import {blank,batch,qty,status,match,groupMatch,adjust,daysLater,asDay,amount,names,deplete,copy,validate,expiryHint,duplicateGroups,buildMergePatches,medBrands,parsePackSpec,isOriginatorBrand} from '../web/src/domain'
import {parseText,answer,answerDetail,draft,fromDraft,combine,sanitize,action,mergeDrafts,previewDrafts} from '../web/src/intent'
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
test('修复本地查询误判、药名内数字与儿童成人联合查询',()=>{
 assert.equal(read('买了几盒蒙脱石散')[0].op,'add')
 const remain=read('蒙脱石散没用完，还剩3袋')
 assert(remain.every(a=>a.op!=='query'))
 assert.equal(remain.at(-1)!.qty,3)
 const editAud=read('把美林改成成人药')[0]
 assert.equal(editAud.op,'edit');assert.equal(editAud.audience,'adult')
 const withNum=items.concat(make('50ml生理盐水',1,'瓶'))
 const parsed=parseText('50ml生理盐水还剩2瓶',withNum)[0]
 assert.equal(parsed.qty,2);assert.equal(parsed.unit,'瓶')
 const mixed=[make('儿童药A',1,'盒'),{...make('成人药B',1,'盒'),audience:'adult' as const}]
 assert.equal(answer('儿童和成人有哪些药',[],mixed,90).length,2)
})
test('AI 字段容错、全字段修改、多批次编辑与同药多草稿合并',()=>{
 const u=sanitize({name:'美林',op:'update',qty:'2',opened:'2026-05',lot:'甲'.repeat(80)})
 assert.equal(u.op,'edit');assert.equal(u.qty,2);assert.equal(u.uncertain,true);assert.equal(u.opened,'')
 assert(new TextEncoder().encode(u.lot).length<=180)
 const del=sanitize({name:'开瑞坦',op:'remove'})
 assert.equal(del.op,'delete')
 const edited=fromDraft(draft(action({name:'美林',op:'edit',audience:'adult',place:'卧室抽屉',spec:'100ml',alias:'美林滴剂'}),items,'child'),items).after!
 assert.equal(edited.audience,'adult');assert.equal(edited.place,'卧室抽屉');assert.equal(edited.spec,'100ml')
 const multi=copy(items[0])
 multi.batches.push(batch(2,'2028-01'))
 const targetBatch=multi.batches[1].id
 const dBatch={...draft(action({name:'蒙脱石散',op:'edit',expiry:'2029-06'}),[multi],'child'),batchId:targetBatch,verified:true}
 const updatedMulti=fromDraft(dBatch,[multi]).after!
 assert.equal(updatedMulti.batches[1].expiry,'2029-06')
 const d1=draft(action({name:'蒙脱石散',op:'use',qty:1,unit:'袋'}),items,'child')
 const d2=draft(action({name:'蒙脱石散',op:'edit',place:'客厅上层'}),items,'child')
 const merged=mergeDrafts([d1,d2],items)
 assert.equal(merged.length,1)
 assert.equal(qty(merged[0].after!),3)
 assert.equal(merged[0].after!.place,'客厅上层')
})
test('前后端日期校验一致与相对到期倒计时',()=>{
 const m=make('测试药',1,'盒')
 m.batches[0].opened='2026-05'
 assert.notEqual(validate(m),'')
 m.batches[0].opened='2026-05-01'
 m.batches[0].expiry='2027-05'
 assert.equal(validate(m),'')
 assert.equal(expiryHint('2026-12-20','2026-12-20',90),'今天到期')
 assert.equal(expiryHint('2026-12-10','2026-12-20',90),'已过期 10 天')
 assert.equal(expiryHint('2027-01-10','2026-12-20',90),'21 天后到期')
})
test('多批次设置总库存不误覆盖首批次（P0-1 回归）',()=>{
 const m=make('蒙脱石散',2,'袋')
 m.batches.push(batch(3,'2028-01'))
 const d=draft(action({name:'蒙脱石散',op:'set',qty:4,unit:'袋'}),[m],'child')
 assert.equal(d.batchId,'')
 const after=fromDraft(d,[m]).after!
 assert.equal(qty(after),4)
})
test('同种药品多包装入库自动合并为多批次，规格差异保留到批号备注',()=>{
 const a1=action({name:'吸入用布地奈德混悬液',alias:'普米克令舒',spec:'5支/包',op:'add',qty:1,unit:'包',expiry:'2029-05'})
 const a2=action({name:'吸入用布地奈德混悬液',alias:'普米克令舒',spec:'4支/包',op:'add',qty:1,unit:'包',expiry:'2029-05'})
 const a3=action({name:'吸入用布地奈德混悬液',alias:'普米克令舒',spec:'4支/包',op:'add',qty:1,unit:'包',expiry:'2028-04'})
 const ds=[a1,a2,a3].map(a=>draft(a,[],'child'))
 const patches=mergeDrafts(ds,[])
 assert.equal(patches.length,1)
 const med=patches[0].after!
 assert.equal(med.batches.length,3)
 assert.equal(qty(med),3)
 assert.equal(med.batches[1].lot,'4支/包')
 assert.equal(med.batches[2].expiry,'2028-04')
 // Existing medicine with slightly different spec also matches into a new batch
 const dNext=draft(action({name:'吸入用布地奈德混悬液',spec:'3支/包',op:'add',qty:1,unit:'包',expiry:'2029-08'}),[med],'child')
 assert.equal(dNext.target,med.id)
 const nextMed=fromDraft(dNext,[med]).after!
 assert.equal(nextMed.batches.length,4)
 assert.equal(nextMed.batches[3].lot,'3支/包')
})
test('历史重复同名药品检测与一键原子合并',()=>{
 const m1={...make('吸入用布地奈德混悬液',1,'包','普米克令舒'),spec:'5支/包',batches:[batch(1,'2029-05')]}
 const m2={...make('吸入用布地奈德混悬液',1,'包','普米克令舒'),spec:'4支/包',batches:[batch(1,'2029-05')]}
 const m3={...make('吸入用布地奈德混悬液',1,'包','普米克令舒'),spec:'4支/包',audience:'adult' as const,batches:[batch(1,'2028-04')]}
 const groups=duplicateGroups([m1,m2,m3,items[0]])
 assert.equal(groups.length,1)
 assert.equal(groups[0].length,3)
 const patches=buildMergePatches(groups[0])
 assert.equal(patches.length,3)
 const kept=patches[0].after!
 assert.equal(kept.batches.length,3)
 assert.equal(qty(kept),3)
 assert.equal(kept.audience,'both')
 assert.equal(patches[1].after,null)
 assert.equal(patches[2].after,null)
 assert(kept.batches.some(b=>b.lot.includes('4支/包')))
})
test('同药多品牌跨单位合并并高亮原研药品牌（普米克令舒+雾舒+怡坦舒）',()=>{
 const m1={...make('吸入用布地奈德混悬液',3,'包','普米克令舒'),spec:'5支/包',batches:[batch(3,'2028-04')]}
 const m2={...make('吸入用布地奈德混悬液',1,'盒','雾舒'),spec:'10支/盒',batches:[batch(1,'2028-05')]}
 const m3={...make('吸入用布地奈德混悬液',1,'盒','怡坦舒'),spec:'10支/盒',batches:[batch(1,'2028-01')]}
 const groups=duplicateGroups([m2,m1,m3])
 assert.equal(groups.length,1);assert.equal(groups[0].length,3)
 const patches=buildMergePatches(groups[0])
 assert.equal(patches.length,3)
 const kept=patches[0].after!
 assert.equal(kept.unit,'支')
 assert.equal(qty(kept),35)
 assert.equal(kept.batches.length,3)
 assert.equal(kept.batches[0].brand,'普米克令舒')
 assert.equal(kept.batches[0].original,true)
 assert.equal(kept.batches[1].brand,'雾舒')
 assert.equal(kept.batches[1].original,false)
 const bs=medBrands(kept)
 assert.equal(bs.length,3)
 assert.equal(bs[0].name,'普米克令舒')
 assert.equal(bs[0].original,true)
 assert(match(kept,'雾舒')&&match(kept,'怡坦舒')&&match(kept,'普米克令舒'))
 assert.equal(validate(kept),'')
})
test('任意非常规规格（2ml:1mg、100ml、2ml:1mg*5支）不苛求格式且安全合并',()=>{
 assert.equal(parsePackSpec('2ml:1mg','包'),null)
 assert.equal(parsePackSpec('100ml','瓶'),null)
 assert.deepEqual(parsePackSpec('2ml:1mg*5支','包'),{factor:5,subUnit:'支'})
 assert.deepEqual(parsePackSpec('2ml:0.5mg×10支/盒','盒'),{factor:10,subUnit:'支'})
 // Different dose strengths (2ml:1mg vs 2ml:0.5mg) stay separate for safety
 const diffStrength=mergeDrafts([
  draft(action({name:'吸入用布地奈德混悬液',alias:'普米克令舒',spec:'2ml:1mg',op:'add',qty:2,unit:'包',expiry:'2028-04'}),[],'child'),
  draft(action({name:'吸入用布地奈德混悬液',alias:'雾舒',spec:'2ml:0.5mg',op:'add',qty:1,unit:'盒',expiry:'2028-05'}),[],'child')
 ],[])
 assert.equal(diffStrength.length,2)
 // Same dose strength unconvertible cross-unit records still merge cleanly without fake math
 const a1=action({name:'吸入用布地奈德混悬液',alias:'普米克令舒',spec:'2ml:1mg',op:'add',qty:2,unit:'包',expiry:'2028-04'})
 const a2=action({name:'吸入用布地奈德混悬液',alias:'雾舒',spec:'2ml:1mg',op:'add',qty:1,unit:'盒',expiry:'2028-05'})
 const merged=mergeDrafts([draft(a1,[],'child'),draft(a2,[],'child')],[])
 assert.equal(merged.length,1)
 const med=merged[0].after!
 assert.equal(med.batches.length,2)
 assert.equal(med.batches[0].qty,2)
 assert.equal(med.batches[1].qty,null)
 assert(med.batches[1].lot.includes('2ml:1mg')&&med.batches[1].lot.includes('1盒'))
 assert.equal(med.batches[0].original,true)
 // Local parser does not mistake 2ml in "2ml:1mg" for qty
 const parsed=parseText('买入吸入用布地奈德混悬液 2ml:1mg 2盒',[])[0]
 assert.equal(parsed.spec,'2ml:1mg')
 assert.equal(parsed.qty,2)
 assert.equal(parsed.unit,'盒')
 assert.equal(isOriginatorBrand('普米克令舒'),true)
 assert.equal(isOriginatorBrand('雾舒'),false)
})

test('诊断复测：雾化药分类查询、组合交集、品牌余量与多问句拆分（T01-T13, T52）',()=>{
 const b1={...batch(10,'2028-01','怡坦舒',false),lot:'L1'}
 const b2={...batch(10,'2028-05','雾舒',false),lot:'L2'}
 const b3={...batch(15,'2028-04','普米克令舒',true),lot:'L3'}
 const b6={...batch(5,'2029-05','普米克令舒',true),lot:'L6'}
 const bud={...blank('child','吸入用布地奈德混悬液'),alias:'普米克令舒、雾舒、怡坦舒',spec:'2ml:1mg',unit:'支',batches:[b1,b2,b3,b6]}
 const ipr={...blank('child','吸入用复方异丙托溴铵溶液'),alias:'可必特、坦量舒',spec:'2.5ml',unit:'支',batches:[batch(10,'2028-02','坦量舒'),batch(8,'2028-03','可必特',true),batch(10,'2028-06','可必特',true)]}
 const band={...blank('child','测试创口贴'),unit:'片',batches:[batch(7,'2029-01')]}
 const old={...blank('child','测试旧库存'),unit:'支',batches:[batch(4,'2025-02')]}
 const cab=[bud,ipr,band,old]
 // T01/T03: 查雾化药进入只读查询且命中两种雾化药
 assert.equal(parseText('查雾化药',cab)[0].op,'query')
 assert.equal(answer('查雾化药',[action({op:'query',name:'雾化药'})],cab,90).length,2)
 // T04/T05: 儿童雾化药有哪些 / 儿童有哪些雾化药 不被「哪些」冲掉名称条件
 assert.equal(answer('儿童雾化药有哪些',[action({op:'query',name:'雾化药',audience:'child'})],cab,90).length,2)
 assert.equal(answer('儿童有哪些雾化药',[action({op:'query',name:'吸入用布地奈德混悬液'}),action({op:'query',name:'吸入用复方异丙托溴铵溶液'})],cab,90).length,2)
 // T06: 布地奈德什么时候过期 不被过期状态覆盖
 const expRes=answerDetail('布地奈德什么时候过期',[action({op:'query',name:'吸入用布地奈德混悬液'})],cab,90)
 assert.equal(expRes.items.length,1)
 assert.equal(expRes.items[0].id,bud.id)
 assert.equal(expRes.sections[0].hits[0].showBatches,true)
 // T07: 双问句分别返回余量与临期/过期名单
 const multiQ=answerDetail('布地奈德还有多少，家里有哪些快过期的药',[action({op:'query',name:'吸入用布地奈德混悬液'}),action({op:'query',name:'快过期'})],cab,90)
 assert.equal(multiQ.sections.length,2)
 // T10/T13: 品牌查询单列该品牌余量
 const wsQ=answerDetail('雾舒还有几支',[action({op:'query',name:'吸入用布地奈德混悬液',alias:'雾舒'})],cab,90)
 assert.equal(wsQ.sections[0].hits[0].brandDisplay,'10 支')
 const kbtQ=answerDetail('可必特有几支',[action({op:'query',name:'吸入用复方异丙托溴铵溶液',alias:'可必特'})],cab,90)
 assert.equal(kbtQ.sections[0].hits[0].brandDisplay,'18 支')
})
test('诊断复测：分批次扣减/清零/盘点、零库存品牌拦截、规格冲突与合照防误扣（T19-T53）',()=>{
 const b1={...batch(10,'2028-01','怡坦舒',false),lot:'L1'}
 const b2={...batch(10,'2028-05','雾舒',false),lot:'L2'}
 const b3={...batch(15,'2028-04','普米克令舒',true),lot:'L3'}
 const b6={...batch(5,'2029-05','普米克令舒',true),lot:'L6'}
 const bud={...blank('child','吸入用布地奈德混悬液'),alias:'普米克令舒、雾舒、怡坦舒',spec:'2ml:1mg',unit:'支',batches:[b1,b2,b3,b6]}
 // T19: 多批次未指明批次时禁止直接扣减
 const dUnpicked=draft(action({op:'use',name:'吸入用布地奈德混悬液',qty:3,unit:'支'}),[bud],'child')
 assert.equal(dUnpicked.batchId,'')
 assert.throws(()=>fromDraft({...dUnpicked,verified:true},[bud]))
 // T20/T21/T22: 指定品牌雾舒只扣雾舒，不扣怡坦舒
 const dWs=draft(action({op:'use',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:3,unit:'支'}),[bud],'child')
 assert.equal(dWs.batchId,b2.id)
 const afterWs=fromDraft(dWs,[bud]).after!
 assert.deepEqual(afterWs.batches.map(b=>b.qty),[10,7,15,5])
 // T23: 指定批号 L6 只扣 L6
 const dL6=draft(action({op:'use',name:'吸入用布地奈德混悬液',lot:'L6',expiry:'2029-05',qty:3,unit:'支'}),[bud],'child')
 assert.equal(dL6.batchId,b6.id)
 assert.deepEqual(fromDraft(dL6,[bud]).after!.batches.map(b=>b.qty),[10,10,15,2])
 // T24: 雾舒用完了只清雾舒
 const dEmpty=draft(action({op:'empty',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:0}),[bud],'child')
 assert.equal(dEmpty.batchId,b2.id)
 assert.deepEqual(fromDraft(dEmpty,[bud]).after!.batches.map(b=>b.qty),[10,0,15,5])
 // T26: 快用完不触发 empty
 assert.equal(parseText('雾舒快用完了',[bud])[0].op,'query')
 // T27: 雾舒只剩3支只改雾舒
 const dSet=draft(action({op:'set',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:3,unit:'支'}),[bud],'child')
 assert.equal(dSet.batchId,b2.id)
 assert.deepEqual(fromDraft(dSet,[bud]).after!.batches.map(b=>b.qty),[10,3,15,5])
 // T28: 雾舒用了12支超出本批拦截，不跨品牌补扣
 const dOver=draft(action({op:'use',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:12,unit:'支'}),[bud],'child')
 assert.throws(()=>fromDraft(dOver,[bud]))
 // T30: qty=null 时禁止默认扣 1
 const dNull=draft(action({op:'use',name:'吸入用布地奈德混悬液',qty:null,unit:'支'}),[bud],'child')
 assert.throws(()=>fromDraft({...dNull,batchId:b2.id,verified:true},[bud]))
 // T31/T32: 口语「三只」规范为 3 支
 const spoken=parseText('用了三只布地奈德',[bud])[0]
 assert.equal(spoken.qty,3);assert.equal(spoken.unit,'支')
 // T34: 同药连续两条扣减按顺序预览
 const dSeq1={...draft(action({op:'use',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:1,unit:'支'}),[bud],'child'),verified:true}
 const dSeq2={...draft(action({op:'use',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:2,unit:'支'}),[bud],'child'),verified:true}
 const prevMap=previewDrafts([dSeq1,dSeq2],[bud])
 assert(prevMap[dSeq1.key].includes('10支 → 9支'))
 assert(prevMap[dSeq2.key].includes('9支 → 7支'))
 // T36: 缺 op 不默认勾选新增
 const missingOp=sanitize({name:'雾化药'},'查询雾化药')
 assert.equal(missingOp.op,'query')
 const missingOpWrite=sanitize({name:'布地奈德',qty:3},'还剩3支')
 assert.equal(draft(missingOpWrite,[bud],'child').include,false)
 // T38: 剂量规格冲突不静默合并
 const dSpec=draft(action({op:'add',name:'吸入用布地奈德混悬液',spec:'2ml:0.5mg',qty:2,unit:'支',alias:'测试新牌'}),[bud],'child')
 assert.equal(dSpec.target,'new')
 // T43: 其他批次记「有」时仍可扣减明确批
 const mixedHas={...blank('child','样本示例液'),alias:'甲牌、乙牌',unit:'支',batches:[{...batch(null,'2029-05','甲牌'),lot:'AAA'},{...batch(5,'2029-05','乙牌'),lot:'BBB'}]}
 const dHas=draft(action({op:'use',name:'样本示例液',alias:'乙牌',lot:'BBB',qty:3,unit:'支'}),[mixedHas],'child')
 assert.deepEqual(fromDraft(dHas,[mixedHas]).after!.batches.map(b=>b.qty),[null,2])
 // T45/T46/T47: 合照点名一种药不影响其他包装
 const jin=make('金银花颗粒',4,'盒'),vit=make('维生素片',7,'盒')
 const ocrLines=['金银花颗粒','金银花颗粒','维生素片'].map((text,i)=>({text,w:200,h:40,x:i*260,y:40,confidence:.99}))
 assert.deepEqual(photoActions(ocrLines,'金银花颗粒用完了',[jin,vit]).map(a=>[a.name,a.op]),[['金银花颗粒','empty']])
 assert.deepEqual(photoActions(ocrLines,'删除维生素片',[jin,vit]).map(a=>[a.name,a.op]),[['维生素片','delete']])
 assert.deepEqual(photoActions(ocrLines,'查一下维生素片还有几盒',[jin,vit]).map(a=>[a.name,a.op]),[['维生素片','query']])
 // T48/T49/T53: 零库存品牌拦截，不误扣另一品牌
 const oneLeft={...bud,batches:[batch(10,'2028-01','怡坦舒'),batch(0,'2028-05','雾舒')]}
 const dZero=draft(action({op:'use',name:'吸入用布地奈德混悬液',alias:'雾舒',qty:3,unit:'支'}),[oneLeft],'child')
 assert.equal(dZero.batchId,'')
 assert.throws(()=>fromDraft({...dZero,verified:true},[oneLeft]))
})
