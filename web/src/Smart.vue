<script setup lang="ts">
import {computed,ref,watch,nextTick,onBeforeUnmount} from 'vue'
import {Sparkles,Camera,Mic,ArrowUp,ChevronDown,Check,Image as ImageIcon,Lightbulb,LoaderCircle,Plus,Cloud,Smartphone,ArrowRight,Square,Info,X,ChevronRight,CheckCircle2} from '@lucide/vue'
import {items,group,filter,page,pref,commit,busy,note,demo,warning,api,upload,search,now,settings} from './state'
import {type Med,type Patch,type Source,labels,names,qty,active,amount,norm,uid,guessUnit,copy,when,firstDate,fmtDate,match,patch,batch,batchLabel} from './domain'
import {action,type Action,type Draft,type QuerySection,parseText,draft,combine,sanitize,answerDetail,verbs,fromDraft,mergeDrafts,previewDrafts,isQueryPrompt} from './intent'
import {prepare,type Photo,type Line,photoActions,localOCR,cancelOCR} from './photo'
import MedImage from './MedImage.vue'
import Sheet from './Sheet.vue'
import Quantity from './Quantity.vue'
const emit=defineEmits<{open:[m:Med];settings:[]}>()
const text=ref(''),input=ref<HTMLInputElement>(),mode=ref<''|'help'|'photo'|'review'|'answer'|'dictate'|'compose'>(''),photos=ref<Photo[]>([]),choose=ref<HTMLInputElement>(),camera=ref<HTMLInputElement>()
const message=ref(''),progress=ref(''),cloud=ref(false),lines=ref<Line[]>([]),drafts=ref<Draft[]>([]),query=ref<Med[]>([]),querySections=ref<QuerySection[]>([]),aiReply=ref(''),wasVoice=ref(false)
const preferCloud=ref(localStorage.getItem('bear-ai-mode')!=='local')
const expanded=ref(''),recording=ref(false),queryHint=ref(''),noteInput=ref<HTMLInputElement>()
const kind=ref<Source>('text'),snapshot=ref<Med[]>([])
const count=computed(()=>drafts.value.filter(d=>d.include).length)
const destructive=computed(()=>drafts.value.some(d=>d.include&&d.op==='delete'))
const unverifiedCount=computed(()=>drafts.value.filter(d=>d.include&&!d.verified).length)
const previews=computed(()=>previewDrafts(drafts.value,snapshot.value))
const titles={help:'可以这样说',photo:'拍照记药',review:'核对库存变化',answer:'查询结果',dictate:'语音记药',compose:'一句话记药'}
const examples=['查一下家里有什么雾化药','雾舒还有几支','用了雾舒三支','新买了两盒蒙脱石散，每盒十袋','把美林移到卧室抽屉，改为共用','儿童药里哪些快过期了？']
const locked=computed(()=>!!progress.value||busy.value)
const aiActive=computed(()=>pref.value.cloud&&!demo.value&&preferCloud.value)
let abortCtrl:AbortController|null=null
watch(()=>pref.value.cloud,enabled=>{
 if(mode.value==='photo'||mode.value==='compose')cloud.value=enabled&&!demo.value&&preferCloud.value
})
function setPreferCloud(v:boolean){
 preferCloud.value=v
 localStorage.setItem('bear-ai-mode',v?'cloud':'local')
 cloud.value=v&&pref.value.cloud&&!demo.value
}
let rec:any
function close(){
 if(locked.value)return
 mode.value='';message.value='';lines.value=[];drafts.value=[];querySections.value=[];aiReply.value='';expanded.value=''
 photos.value.forEach(p=>URL.revokeObjectURL(p.url));photos.value=[]
}
function cancelTask(){
 if(abortCtrl){abortCtrl.abort();abortCtrl=null}
 cancelOCR()
}
onBeforeUnmount(()=>{cancelTask();if(rec){rec.onend=null;rec.abort()}photos.value.forEach(p=>URL.revokeObjectURL(p.url))})
function sheet(k:'photo'|'compose'|'dictate'){
 mode.value=k;message.value='';cloud.value=pref.value.cloud&&!demo.value&&preferCloud.value
 if(k==='dictate'||k==='compose')nextTick(()=>noteInput.value?.focus())
}
function dictate(){
 if(recording.value){rec.stop();return}
 const Speech=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition
 if(!window.isSecureContext||!Speech){sheet('dictate');return}
 rec=new Speech()
 rec.lang='zh-CN';rec.continuous=false;rec.interimResults=true
 const before=text.value
 rec.onresult=(e:any)=>{text.value=before+e.results[0][0].transcript;wasVoice.value=true}
 rec.onend=()=>{recording.value=false;input.value?.focus()}
 rec.onerror=()=>{recording.value=false;sheet('dictate')}
 try{rec.start();recording.value=true}catch{sheet('dictate')}
}
async function pick(e:Event){
 const target=e.target as HTMLInputElement
 const list=Array.from(target.files??[]);target.value=''
 if(!list.length)return
 message.value='';progress.value='正在压缩照片…'
 try{
 if(list.length+photos.value.length>4)throw Error('一次最多 4 张合照')
 for(const file of list)photos.value.push(await prepare(file))
 }catch(e){message.value=(e as Error).message}finally{progress.value=''}
}
function remove(i:number){URL.revokeObjectURL(photos.value[i].url);photos.value.splice(i,1)}
const find=(id:string)=>snapshot.value.find(m=>m.id===id)
function selectTarget(d:Draft){
 const m=find(d.target)
 if(m){
 if(!d.unit||d.qty===null)d.unit=m.unit
 if(d.op!=='edit'||!d.audience)d.audience=m.audience
 d.brandFilter=''
 const live=active(m);d.batchId=live.length===1?live[0].id:''
 if(live.length<=1)d.reason=''
 }else if(d.target==='new'&&d.op!=='add'&&d.op!=='set')d.op='add'
}
function onBatchPick(d:Draft){
 if(d.batchId)d.reason=''
}
function populateQuery(prompt:string,as:Action[],reply=''){
 const detail=answerDetail(prompt,as,snapshot.value,pref.value.days)
 query.value=detail.items
 querySections.value=detail.sections
 aiReply.value=reply.trim()
 queryHint.value=''
 if(/何时|上次|什么时候/.test(prompt)&&!/过期|到期/.test(prompt)&&query.value.length===1){
  const last=query.value[0].batches.map(b=>b.added).sort().at(-1)
  queryHint.value='最近记录的购入日期：'+(last||'未填写')
 }
}
function review(as:Action[],prompt='',reply=''){
 const qAs=as.filter(a=>a.op==='query')
 if(qAs.length||reply.trim())populateQuery(prompt,qAs,reply)
 else{query.value=[];querySections.value=[];aiReply.value=''}
 drafts.value=combine(as.filter(a=>a.op!=='query')).map(a=>draft(a,snapshot.value,group.value))
 mode.value='review'
 if(!drafts.value.length){addRow();message.value='没读清药名，可以手动补充，或返回换张照片。'}
}
function verifyAll(){
 drafts.value.forEach(d=>{if(d.include)d.verified=true})
}
function addRow(name=''){
 const row=draft(action({name}),snapshot.value,group.value)
 if(!name)row.target='new'
 drafts.value.push(row);expanded.value=row.key
 nextTick(()=>{const el=document.getElementById(row.key);el?.scrollIntoView({block:'center'});el?.querySelector('input')?.focus()})
}
function rematch(d:Draft){
 const fresh=draft({...d,unit:''},snapshot.value,group.value)
 d.target=fresh.target;d.batchId=fresh.batchId;d.brandFilter=fresh.brandFilter;d.options=fresh.options;d.reason=fresh.reason
 if(!d.unit||d.qty===null)d.unit=fresh.unit
}
function transition(d:Draft){
 return previews.value[d.key]||(d.target==='new'?'新增记录':'需选择')
}
function automatic(a:Action,d:Draft){
 const m=find(d.target)
 if(!m||a.uncertain||d.uncertain||!names(m).includes(norm(a.name))||!d.verified||d.reason||active(m).length>1||a.place||a.expiry||a.opened||a.audience||a.spec||a.lot)return false
 if(d.brandFilter&&!d.batchId)return false
 if(d.batchId){
  const picked=m.batches.find(b=>b.id===d.batchId)
  if(!picked||picked.qty===0)return false
 }
 const raw=norm(text.value).replace(/^(?:帮我|请|把|家里|我家|今天)+/,'')
 const exact=names(m).sort((a,b)=>b.length-a.length).find(s=>raw.startsWith(s))
 if(!exact)return false
 const suffix=raw.slice(exact.length)
 if(a.op==='empty')return /^(?:已经|已|都|也)*(?:用完|吃完|喝完|没了|用光|吃光)了?$/.test(suffix)
 if(!/^(?:还剩|剩|只剩|剩下|还有|用了|用掉|吃了|喝了|改成|改为)(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千半]+)(?:盒|袋|瓶|支|只|粒|片|个|管|包|张|ml|毫升|贴|板|颗)半?$/.test(suffix))return false
 return (a.op==='set'||a.op==='use')&&a.qty!==null&&d.unit===m.unit&&qty(m)!==null&&a.qty>0
}
function openAnswer(prompt:string,as:Action[],reply=''){
 populateQuery(prompt,as,reply)
 mode.value='answer'
}
function jumpLocalSearch(){
 const q=text.value.trim().replace(/^(?:帮我|请)?(?:查询|查一下|查|找一下|找)/,'').replace(/[?？吗呢]+$/,'').trim()
 close()
 if(q){filter.value='all';group.value='all';search.value=q}
}
let rid=uid()
let lastSaveFailed=false
async function analyze(fromButton=false){
 if(locked.value)return
 const prompt=text.value.trim(),hasPic=photos.value.length>0
 if(!prompt&&!hasPic){input.value?.focus();return}
 const online=cloud.value&&pref.value.cloud&&!demo.value
 message.value='';rid=uid();lastSaveFailed=false;progress.value='正在整理库存…';lines.value=[]
 snapshot.value=copy(items.value)
 try{
 let as:Action[]=[]
 if(online){
  progress.value=hasPic?'正在辨认包装、清点数量…':'AI 正在理解这句话…'
  abortCtrl=new AbortController()
  const keys=[]
  for(const p of photos.value)keys.push((await api('staging',p.blob,undefined,abortCtrl.signal)).key)
  const ctx=snapshot.value.map(m=>[m.name,m.alias,m.spec,m.unit].filter(Boolean).join('/'))
  const result=await api<{reply?:string;actions:unknown[]}>('recognize',{text:prompt,photos:keys,context:ctx,providerVersion:pref.value.providerVersion||''},undefined,abortCtrl.signal)
  abortCtrl=null
  const reply=typeof result.reply==='string'?result.reply:''
  as=(result.actions||[]).map(x=>sanitize(x,prompt))
  kind.value='ai'
  if(!hasPic&&as.length===0&&(isQueryPrompt(prompt)||reply)){
   openAnswer(prompt,[],reply||'未理解这条查询，可以换个说法或改用下方本地搜索。');return
  }
  if(as.length>0&&as.every(x=>x.op==='query')){openAnswer(prompt,as,reply);return}
  review(as,prompt,reply)
  return
 }
 const local=prompt?parseText(prompt,snapshot.value):[]
 if(!hasPic&&local.length>0&&local.every(a=>a.op==='query')){
  openAnswer(prompt,local);return
 }
 if(!hasPic&&!local.length&&isQueryPrompt(prompt)){
  openAnswer(prompt,[]);return
 }
 if(hasPic){
  for(const p of photos.value){
   const raw=await localOCR(p,s=>progress.value=s)
   lines.value.push(...raw);as.push(...photoActions(raw,prompt,snapshot.value))
  }
  kind.value='photo'
  if(as.length>0&&as.every(a=>a.op==='query')){openAnswer(prompt,as);return}
 }else{
  as=local;kind.value=wasVoice.value?'voice':'text'
 }
 if(!hasPic&&as.length===1&&as[0].op!=='query'){
  const d=draft(as[0],snapshot.value,group.value)
  if(automatic(as[0],d)){
   try{
    const p=fromDraft(d,snapshot.value)
    await commit([p],kind.value,undefined,rid)
    progress.value='';text.value='';wasVoice.value=false;close();return
   }catch(e){message.value=(e as Error).message}
  }
 }
 review(as,prompt)
 }catch(e){
  const msg=(e as Error).message
  if(msg.includes('配置已在其他页面变更'))settings().catch(()=>{})
  message.value=msg
  if(!mode.value)mode.value=hasPic?'photo':'compose'
 }finally{abortCtrl=null;progress.value=''}
}
function submitText(){cloud.value=aiActive.value;analyze()}
async function save(){
 if(locked.value)return
 message.value=''
 if(lastSaveFailed){rid=uid();lastSaveFailed=false}
 try{
 const included=drafts.value.filter(x=>x.include)
 let patches:Patch[]
 try{
  patches=mergeDrafts(included,snapshot.value)
 }catch(e){
  const bad=included.find(d=>{try{fromDraft(d,snapshot.value);return false}catch{return true}})
  if(bad){expanded.value=bad.key;document.getElementById(bad.key)?.scrollIntoView({block:'center'})}
  throw e
 }
 await commit(patches,kind.value,undefined,rid)
 const first=patches.find(p=>p.after)?.after
 if(first){filter.value='all';search.value='';if(first.audience!=='both'&&group.value!=='all')group.value=first.audience}
 text.value='';wasVoice.value=false;close()
 }catch(e){lastSaveFailed=true;message.value=(e as Error).message}
}
function back(){message.value='';mode.value=photos.value.length?'photo':'compose';expanded.value=''}
function useExample(s:string){text.value=s;close();nextTick(()=>input.value?.focus())}
function newEntry(){snapshot.value=copy(items.value);rid=uid();lastSaveFailed=false;mode.value='review';message.value='';drafts.value=[];querySections.value=[];aiReply.value='';addRow()}
defineExpose({sheet,focus:()=>input.value?.focus()})
</script>
<template>
<div class="hero">
<div class="wave"></div>
<img class="bear" src="/media/bear.webp" alt="" fetchpriority="high">
<div class="smart-panel">
<div class="smart-heading"><h1><Sparkles />智能记药</h1><button @click="mode='help'" class="how"><Lightbulb/>试试这样说 <ChevronRight/></button></div>
<form class="prompt" @submit.prevent="submitText">
<input v-model="text" ref="input" :placeholder="recording?'正在听，请说…':aiActive?'输入即可由 AI 解析搜索、新增、修改或删除':'试试说「查雾化药」或「新买了两盒蒙脱石散」'" maxlength="1500" aria-label="一句话记药" enterkeyhint="send" @input="wasVoice=false">
<button type="button" class="icon-btn speak" :class="{listening:recording}" :title="recording?'停止录音':'语音输入'" :aria-label="recording?'停止录音':'语音输入'" @click="dictate"><Square v-if="recording"/><Mic v-else/></button>
<span class="line-v"></span><button type="button" class="pic-btn" aria-label="拍照识别" @click="sheet('photo')"><Camera/><span>拍照识别</span></button>
<button type="submit" class="send" :disabled="locked" :title="aiActive?'AI 解析':'提交记药'" aria-label="提交记药"><LoaderCircle v-if="progress" class="spin"/><ArrowUp v-else/></button>
</form>
<div class="smart-foot">
<button class="multi-pic" @click="sheet('photo')"><Camera/>合照批量入库 <ChevronRight/></button>
<span class="dot"></span><span>不清楚数量时，记「有」就好</span>
<div v-if="pref.cloud&&!demo" class="ai-mode-switch" role="group" aria-label="解析引擎">
<button type="button" :class="{active:preferCloud}" @click="setPreferCloud(true)" title="主输入框默认使用云端 AI 解析"><Cloud/>AI</button>
<button type="button" :class="{active:!preferCloud}" @click="setPreferCloud(false)" title="主输入框使用本地规则解析"><Smartphone/>本地</button>
</div>
</div>
</div>
</div>
<Sheet v-if="mode" :title="titles[mode]" :wide="mode==='review'" :locked="locked" @close="close">
<div class="stack">
<template v-if="mode==='help'">
<p class="muted">点一句带回输入框，换成自家的药名。支持语义查询、分批次增减库存、修改位置/分类和删除（修改与删除会在核对页确认后生效，均可撤销）。</p>
<button class="example" v-for="s in examples" :key="s" @click="useExample(s)">{{s}}<ArrowUp/></button>
</template>
<template v-if="mode==='photo'||mode==='compose'||mode==='dictate'">
<template v-if="mode==='photo'">
<p class="main-info">多种药放一起拍，药名朝上，尽量别遮挡。</p>
<div v-if="photos.length" class="photo-strip"><div v-for="(p,i) in photos" :key="p.url"><img :src="p.url" alt="药品合照"><button class="icon-btn" @click="remove(i)" :disabled="locked" aria-label="移除照片"><X/></button></div></div>
<div v-if="photos.length<4" class="photo-methods" :class="{short:photos.length}">
<button @click="camera?.click()" :disabled="locked"><Camera/>拍张合照</button>
<button @click="choose?.click()" :disabled="locked"><ImageIcon/>从相册选择</button>
</div>
<input ref="choose" type="file" hidden multiple accept="image/*" aria-label="上传药盒合照" @change="pick">
<input ref="camera" type="file" hidden accept="image/*" capture="environment" @change="pick">
</template>
<div v-if="mode==='dictate'" class="notice"><Mic/>点下方输入框，再点手机键盘上的麦克风，说完后点「识别」。家庭内网的普通网页无法直接启动录音。</div>
<label>{{mode==='photo'?'补充说明（选填）':'告诉小熊药箱'}}<textarea rows="3" v-model="text" :placeholder="mode==='photo'?'例如：这些都是新买的，给孩子的':'例如：查雾化药、用了雾舒三支、蒙脱石散用完了'" maxlength="1500" ref="noteInput" :disabled="locked" @input="wasVoice=mode==='dictate'"/></label>
<div v-if="pref.cloud&&!demo" class="toggle category">
<button :disabled="locked" :class="{active:!cloud}" @click="cloud=false"><Smartphone/>本地识别</button>
<button :disabled="locked" :class="{active:cloud}" @click="cloud=true"><Cloud/>{{mode==='photo'?'云端视觉':'云端 AI'}}</button>
</div>
<small v-if="mode==='photo'||cloud">{{cloud?'将本次文字、当前药箱库存明细（药名、品牌、规格、批次与余量）和所选照片发送至已配置的 '+pref.model+(pref.service==='compatible'?'（'+pref.baseUrl+'）':'')+'，请避开姓名、处方等个人信息。':'本地识别按药名估计盒数，请逐项核对。照片在浏览器内处理。'}}<button v-if="!pref.cloud&&!demo&&!locked" class="textbtn" @click="emit('settings')">配置云端视觉</button></small>
</template>
<template v-if="mode==='review'">
<div v-if="photos.length" class="photo-strip review-photo"><div v-for="p in photos" :key="p.url"><img :src="p.url" alt="对照原图"></div></div>
<p v-if="text" class="quote">{{text}}</p>
<div v-if="aiReply||querySections.some(s=>s.hits.length)" class="notice">
<div>
<strong v-if="aiReply">{{aiReply}}</strong>
<div v-for="(sec,si) in querySections" :key="si">
<small v-if="sec.hits.length">{{sec.title}}（只读查询，不会改动库存）</small>
<div v-for="h in sec.hits" :key="h.med.id">
<span>{{h.med.name}} · {{h.brand?`${h.brand} ${h.brandDisplay}（全部合计 ${amount(h.med)}）`:amount(h.med)}}</span>
</div>
</div>
</div>
</div>
<div class="spread">
<p class="muted">{{photos.length?'按实物核对药名、盒数和规格。看不清数量可选「有」。':'确认下列变化后一起保存。'}}取消勾选即可跳过。</p>
<button v-if="unverifiedCount>=2" type="button" class="textbtn" @click="verifyAll"><CheckCircle2/>全部已核对</button>
</div>
<article v-for="d in drafts" :id="d.key" :key="d.key" class="draft" :class="{skipped:!d.include,unverified:d.include&&!d.verified,'is-delete':d.include&&d.op==='delete'}">
<div class="draft-title">
<input type="checkbox" v-model="d.include" :aria-label="'纳入 '+d.name">
<input v-model.trim="d.name" maxlength="80" aria-label="识别药名" placeholder="药品名称" @change="rematch(d)" :disabled="!d.include">
<select v-model="d.op" aria-label="操作" :disabled="!d.include" @change="if(d.target==='new'&&d.op!=='add'&&d.op!=='set')d.target='';if(d.op!=='empty'&&d.batchId==='__all__')d.batchId=''">
<option v-for="k in (['add','set','use','empty','edit','delete'] as const)" :key="k" :value="k">{{verbs[k]}}</option></select>
</div>
<template v-if="d.include">
<small v-if="d.alias||d.spec||d.evidence">{{[d.alias,d.spec,d.evidence].filter(Boolean).join(' · ')}}</small>
<div class="draft-stock"><Quantity v-if="['set','use','add'].includes(d.op)" v-model="d.qty" v-model:unit="d.unit" :hide-has="d.op==='use'" compact/>
<span class="preview-count" :class="{'danger-text':d.op==='delete'}">{{transition(d)}}</span></div>
<p v-if="d.reason" class="warn-text">{{d.reason}}</p>
<select v-if="d.reason||!d.target||d.options.length||expanded===d.key" v-model="d.target" @change="selectTarget(d)" aria-label="库存匹配">
<option disabled value="">选择对应药品</option>
<option value="new" v-if="['add','set'].includes(d.op)">作为新药录入</option>
<option v-for="m in snapshot" :key="m.id" :value="m.id">匹配 {{m.name}} {{m.alias}} {{m.spec}} · {{amount(m)}} · {{labels[m.audience]}}</option>
</select>
<select v-if="['use','empty','set','edit'].includes(d.op)&&find(d.target)&&find(d.target)!.batches.length>1" v-model="d.batchId" @change="onBatchPick(d)" aria-label="目标批次">
<option value="">{{d.op==='use'||d.op==='empty'?'请选择目标批次':'自动分配 / 按总库存'}}</option>
<option v-if="d.op==='empty'" value="__all__">全部批次（清空该药所有库存）</option>
<option v-for="(b,bi) in find(d.target)!.batches" :key="b.id" :value="b.id">{{batchLabel(b,find(d.target)!.unit,bi)}}</option>
</select>
<div class="draft-settings">
<select v-if="d.target==='new'||d.op==='edit'" v-model="d.audience" aria-label="家庭分类"><option value="child">儿童</option><option value="adult">成人</option><option value="both">共用</option></select>
<span v-else>{{find(d.target)?labels[find(d.target)!.audience]:''}}</span>
<span v-if="d.expiry">{{d.expiry}} 到期</span>
<button v-if="!['delete','empty','use'].includes(d.op)" class="textbtn" @click="expanded=expanded===d.key?'':d.key">{{expanded===d.key?'收起':'规格与效期'}}<ChevronDown :class="{turn:expanded===d.key}"/></button>
</div>
<div class="pair" v-if="expanded===d.key&&!['delete','empty','use'].includes(d.op)">
<label v-if="d.target==='new'||d.op==='edit'">商品名<input v-model.trim="d.alias" placeholder="品牌、别名"></label>
<label v-if="d.target==='new'||d.op==='edit'">规格<input v-model.trim="d.spec" placeholder="例如 10 袋 / 盒"></label>
<label>有效期至<input v-model.trim="d.expiry" placeholder="YYYY-MM 或完整日期"></label>
<label>存放位置<input v-model.trim="d.place" placeholder="位置"></label>
<label>批号<input v-model.trim="d.lot"></label><label>开封日期<input v-model="d.opened" type="date"></label>
</div>
<label v-if="d.uncertain" class="verify"><input type="checkbox" v-model="d.verified">我已核对药名、批次和数量</label>
</template>
</article>
<div v-if="lines.length" class="quick-tags"><small>点击识别文字补录</small><button v-for="(l,i) in lines.slice(0,40)" :key="i" @click="addRow(l.text)">{{l.text}}</button></div>
<button class="secondary full" @click="addRow()"><Plus/>补一条</button>
</template>
<template v-if="mode==='answer'">
<p class="quote">{{text}}</p>
<div v-if="aiReply" class="notice">{{aiReply}}</div>
<strong>{{queryHint||'找到 '+query.length+' 条库存记录'}}</strong>
<div v-if="!query.length" class="stack">
<p class="muted">没有匹配的库存记录。可以试试药盒上的完整名称，或用本地搜索查找。</p>
<button type="button" class="secondary" @click="jumpLocalSearch">在药箱中本地搜索</button>
</div>
<template v-for="(sec,si) in querySections" :key="si">
<small v-if="querySections.length>1&&sec.hits.length" class="muted">{{sec.title}}（{{sec.hits.length}}）</small>
<div v-for="h in sec.hits" :key="h.med.id+'-'+si" class="stack">
<button class="mini-med clickable" @click="close();emit('open',h.med)"><MedImage :m="h.med"/><div class="grow"><h3>{{h.med.name}}</h3><p>{{[h.med.place,firstDate(h.med)?fmtDate(firstDate(h.med))+' 到期':'',h.batchCount&&h.batchCount>1?`共 ${h.batchCount} 批`:''].filter(Boolean).join(' · ')}}</p><small v-if="h.brand">全部品牌合计 {{amount(h.med)}}</small></div><strong>{{h.brand?`${h.brand} ${h.brandDisplay}`:amount(h.med)}}</strong><ChevronRight/></button>
<div v-if="h.showBatches&&h.med.batches.length" class="lightbox">
<small v-for="(b,bi) in h.med.batches" :key="b.id">{{batchLabel(b,h.med.unit,bi)}}</small>
</div>
</div>
</template>
</template>
</div>
<template #footer v-if="mode!=='help'">
<p v-if="message" class="err" role="alert">{{message}}</p>
<div class="form-actions" v-if="mode==='review'">
<button class="secondary" @click="back" :disabled="locked">返回</button>
<button class="primary" :class="{danger:destructive}" @click="save" :disabled="!count||locked"><Check/>{{destructive?'确认含删除的修改':'确认保存'}}（{{count}}）</button>
</div>
<div v-else-if="mode==='answer'" class="form-actions"><button class="secondary" @click="text='';close()">完成</button></div>
<div v-else class="form-actions">
<button v-if="progress" class="secondary" @click="cancelTask">取消识别</button>
<button v-else-if="mode==='photo'&&photos.length&&!locked" class="secondary" @click="newEntry">手动核对</button>
<button class="primary" :disabled="locked||(!text.trim()&&!photos.length)" @click="analyze(true)"><LoaderCircle class="spin" v-if="progress"/><Sparkles v-else/>{{progress||(mode==='photo'?'识别药品和数量':'识别')}}</button>
</div>
</template>
</Sheet>
</template>
