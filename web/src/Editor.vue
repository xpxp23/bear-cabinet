<script setup lang="ts">
import {computed,ref,nextTick,watch,onBeforeUnmount} from 'vue'
import {Baby,UserRound,UsersRound,ChevronDown,Camera,Plus,Trash2,PackageCheck,Check,MapPin,ShoppingCart,Image as ImageIcon,ArrowUpRight,Info,Minus,PencilLine} from '@lucide/vue'
import {type Med,type Audience,copy,batch,uid,amount,qty,patch,guessUnit,guessIcon,active,validate,labels,fmtDate,until,norm,isOriginatorBrand,medBrands,mergeAliasList} from './domain'
import {items,pref,commit,busy,selectedRef,references,refKey,upload,group,filter,search,page,demo,now} from './state'
import {prepare,type Photo} from './photo'
import Sheet from './Sheet.vue'
import MedImage from './MedImage.vue'
import Quantity from './Quantity.vue'
const props=defineProps<{med:Med;mode:'edit'|'quick'|'buy'|'delete'}>()
const emit=defineEmits<{close:[]}>()
const m=ref(copy(props.med)), isNew=computed(()=>!m.value.version)
const mode=ref(props.mode),msg=ref(''),extra=ref(false),icons=ref(false)
const cover=ref<Photo>(),saving=ref(false),manualIcon=ref(false),manualUnit=ref(!isNew.value)
const audiences:Audience[]=['child','adult','both']
const names=['糖浆','颗粒','药瓶','喷雾','散剂','药膏','药片','滴剂','药箱']
const locations=computed(()=>[...new Set(items.value.map(m=>m.place).filter(Boolean))].slice(0,6))
const chosen=ref(active(m.value)[0]?.id||m.value.batches.at(-1)!.id)
const b=computed(()=>m.value.batches.find(b=>b.id===chosen.value)!)
const candidates=computed(()=>pref.value.refs&&m.value.version&&!demo.value?references[refKey(m.value)]:undefined)
const refPic=computed(()=>selectedRef(m.value))
const title=computed(()=>mode.value==='delete'?'删除药品':mode.value==='buy'?'补货入库':mode.value==='quick'?'修改库存':isNew.value?'添加药品':'药品详情')
const q=computed(()=>qty(m.value))
const picker=ref<HTMLInputElement>()
const monthly=ref(b.value.expiry.length===7)
const duplicate=computed(()=>isNew.value&&norm(m.value.name)&&items.value.find(x=>norm(x.name)===norm(m.value.name)))
function clearCover(){if(cover.value){URL.revokeObjectURL(cover.value.url);cover.value=undefined}}
onBeforeUnmount(clearCover)
watch(()=>m.value.name,v=>{
 if(!isNew.value)return
 if(!manualIcon.value)m.value.icon=guessIcon(v)
 if(!manualUnit.value)m.value.unit=guessUnit(v)
})
watch(chosen,()=>monthly.value=b.value.expiry.length===7)
function addBatch(){const n=batch();m.value.batches.push(n);chosen.value=n.id;extra.value=false}
if(mode.value==='buy'||mode.value==='quick'&&qty(m.value)===0){addBatch();mode.value='buy'}
function discard(){
 if(m.value.batches.length<=1)return
 m.value.batches=m.value.batches.filter(x=>x.id!==chosen.value)
 chosen.value=m.value.batches.at(-1)!.id
}
function toggleDate(){
 monthly.value=!monthly.value
 if(b.value.expiry)b.value.expiry=monthly.value?b.value.expiry.slice(0,7):''
}
function batchState(x:Med['batches'][number]){
 if(!x.expiry||x.qty===0)return ''
 const left=until(x.expiry,now.value)
 if(left<0)return 'expired'
 if(left<=pref.value.days)return 'soon'
 return ''
}
async function pick(e:Event){
 const input=e.target as HTMLInputElement,file=input.files?.[0]
 if(!file)return
 try{
 const p=await prepare(file)
 clearCover()
 cover.value=p;m.value.photo=p.url;icons.value=false
 }catch(e){msg.value=(e as Error).message}
 finally{input.value=''}
}
const request=uid()
async function save(remove=false){
 if(busy.value||saving.value)return
 const v=m.value
 if(!remove){
 msg.value=validate(v)
 if(!msg.value&&mode.value==='buy'&&b.value.qty===0)msg.value='请填写补货量，或者选择「有」'
 if(msg.value)return
 }
 saving.value=true
 try{
 const result=copy(v);result.name=result.name.trim()
 const allBrands=medBrands(result)
 if(allBrands.length>1)result.alias=mergeAliasList(allBrands)
 if(!remove&&cover.value)result.photo=await upload(cover.value)
 const oldQty=qty(props.med),newQty=q.value
 if(mode.value==='buy'||(oldQty===0&&newQty!==0)||(result.shopping&&newQty!==null&&oldQty!==null&&newQty>oldQty&&(result.limit===null||newQty>result.limit)))result.shopping=false
 await commit([patch(result,remove)],mode.value==='quick'?'quick':'manual',mode.value==='buy'?v.name+' 已补货':undefined,request)
 if(!remove&&(isNew.value||page.value==='cabinet')){
 if(v.audience!=='both'&&group.value!=='all')group.value=v.audience
 if(isNew.value){page.value='cabinet';search.value='';filter.value='all'}
 }
 emit('close')
 }catch(e){msg.value=(e as Error).message}
 finally{saving.value=false}
}
</script>
<template>
<Sheet :title="title" :locked="saving" @close="emit('close')">
<div v-if="mode==='delete'" class="stack">
<p class="main-info">确认删除「{{m.name}}」及所有批次吗？</p><p class="muted">如果只是用完了，可以保留药品信息，下次直接补货。</p>
</div>
<form v-else id="med-form" class="stack" @submit.prevent="save()">
<template v-if="mode==='edit'">
<div class="edit-top">
<button type="button" class="edit-image" :aria-expanded="icons" aria-label="更换药品图片" @click="icons=!icons"><MedImage :m="m"/><span><Camera/></span></button>
<label class="grow">药品名称 <b class="required">*</b><input v-model="m.name" :autofocus="isNew" maxlength="80" placeholder="输入药名即可保存" required enterkeyhint="done"></label>
</div>
<div v-if="duplicate" class="notice warn">药箱里已有同名药品，建议直接作为新批次补货。<button type="button" class="textbtn" @click="m=copy(duplicate);clearCover();addBatch();mode='buy'">给它补货</button></div>
<div v-if="icons" class="lightbox stack">
<template v-if="candidates?.length"><strong>选择包装参考图</strong>
<div class="icon-choices"><button type="button" v-for="x in candidates" :key="x.source" :class="{picked:refPic?.source===x.source}" :title="x.name" @click="m.reference=x.source;m.photo='';clearCover();icons=false"><img :src="x.image" :alt="x.name" referrerpolicy="no-referrer"></button></div></template>
<strong>通用图标</strong>
<div class="icon-choices"><button v-for="(n,i) of names" :key="n" type="button" :title="n" :class="{picked:i===m.icon&&!m.photo&&!refPic}" @click="m.icon=i;m.reference='icon';manualIcon=true;clearCover();m.photo='';icons=false"><img :src="'/media/'+i+'.webp'" :alt="n"></button></div>
<div class="flex"><button type="button" class="textbtn" @click="picker?.click()"><ImageIcon/> 选一张照片</button><button type="button" v-if="m.photo" class="textbtn danger-text" @click="clearCover();m.photo=''">移除照片</button></div>
<small v-if="pref.refs">点击通用图标即可替换不合适的参考图。</small>
<input type="file" ref="picker" accept="image/*" hidden @change="pick">
</div>
<a v-if="refPic" :href="refPic.source" target="_blank" rel="noopener noreferrer" class="ref-link">包装参考 · {{refPic.name}} · 39 药品通 <ArrowUpRight/></a>
<div v-else-if="isNew&&pref.refs&&!demo&&!m.photo" class="subtle">保存后按药名从 39 药品通匹配参考图，可在设置里关闭。</div>
<div><div class="label">家庭分类</div><div class="toggle category">
<button v-for="(k,i) in audiences" :key="k" type="button" :class="{active:m.audience===k}" @click="m.audience=k"><component :is="[Baby,UserRound,UsersRound][i]"/>{{i===2?'共用':labels[k]}}</button>
</div><small>标签只用于整理库存，不判断儿童是否适用。</small></div>
</template>
<div v-else class="mini-med"><MedImage :m="m"/><div><h3>{{m.name}}</h3><p>{{m.spec}} {{m.spec?'· ':''}}原库存 {{amount(med)}}</p></div></div>
<div v-if="mode!=='buy'&&(m.batches.length>1||!isNew)" class="batches">
<div class="spread"><strong>库存批次 · 合计 {{amount(m)}}</strong><button type="button" class="textbtn" @click="addBatch"><Plus/>新增批次</button></div>
<div class="batch-tabs"><button type="button" v-for="(x,i) in m.batches" :key="x.id" :class="[{selected:chosen===x.id},batchState(x)]" @click="chosen=x.id"><span>批次 {{i+1}} · {{x.qty===null?'有':x.qty===0?'用完':x.qty+m.unit}}</span><small v-if="x.brand" class="batch-brand">{{x.brand}}<em v-if="x.original||isOriginatorBrand(x.brand)" class="orig-badge">原研</em></small><small v-if="x.lot" class="batch-lot">{{x.lot}}</small><small>{{x.expiry?fmtDate(x.expiry)+' 到期':'效期未录'}}</small></button></div>
</div>
<div>
<div class="spread field-title"><strong>{{mode==='buy'?'本次买入':m.batches.length>1?'本批库存':'当前库存'}}</strong>
<button v-if="mode!=='buy'&&m.batches.length>1" type="button" class="textbtn danger-text" @click="discard"><Minus/>移除本批</button>
</div>
<Quantity v-model="b.qty" v-model:unit="m.unit" :locked="(mode==='buy'||(!isNew&&m.batches.length>1))&&qty(med)!==0" @update:unit="manualUnit=true"/>
<small v-if="b.qty===null">「有」表示家里还有，不需要清点数量。</small><small v-else-if="b.qty===0">这一批会标记为已用完。</small>
</div>
<template v-if="mode!=='quick'">
<div>
<div class="spread field-title"><strong>有效期至 <span>选填</span></strong><button class="textbtn" type="button" @click="toggleDate">{{monthly?'精确到日':'只记年月'}}</button></div>
<div class="flex"><input aria-label="有效期" :type="monthly?'month':'date'" v-model="b.expiry" min="1901-01-01" max="2199-12-31"><button type="button" class="textbtn" v-if="b.expiry" @click="b.expiry=''">清除</button></div>
<small v-if="b.expiry&&until(b.expiry)<0" class="danger-text">当前所填有效期已过。</small>
</div>
<div v-if="m.batches.length>1||mode==='buy'||b.brand" class="brand-row"><label class="grow">本批品牌<input v-model.trim="b.brand" maxlength="60" placeholder="例如 普米克令舒 / 雾舒" @input="isOriginatorBrand(b.brand)&&(b.original=true)"></label><label class="orig-check"><input type="checkbox" v-model="b.original">原研药</label></div>
<label>存放位置<input v-model.trim="m.place" maxlength="100" placeholder="例如 客厅药箱第二层"></label>
<div class="quick-tags" v-if="locations.length"><button type="button" v-for="p in locations" :key="p" @click="m.place=p"><MapPin/>{{p}}</button></div>
<button type="button" class="more-fields" @click="extra=!extra"><span>{{extra?'收起其他信息':'更多信息'}} <small v-if="!extra">别名、规格、提醒、开封日期</small></span><ChevronDown :class="{turn:extra}"/></button>
<div v-if="extra" class="stack">
<div class="pair"><label>品牌 / 别名<input v-model.trim="m.alias" maxlength="100" placeholder="例如 美林"></label><label>包装规格<input v-model.trim="m.spec" placeholder="例如 10 袋 / 盒" maxlength="100"></label></div>
<label>库存不足提醒<div class="flex"><input type="number" min="0" step="0.001" inputmode="decimal" placeholder="留空关闭" :value="m.limit??''" @input="m.limit=($event.target as HTMLInputElement).value===''?null:Number(($event.target as HTMLInputElement).value)"><span>{{m.unit}}</span></div><small>余量小于等于该值时提醒，只记「有」不会触发。</small></label>
<div class="pair"><label>本批开封日期<input type="date" v-model="b.opened"></label><label>本批购入日期<input type="date" v-model="b.added"></label></div>
<label>产品批号<input v-model.trim="b.lot" maxlength="55" placeholder="选填"></label>
<label>备注<textarea v-model="m.note" maxlength="1000" placeholder="补充说明" rows="2"/></label>
</div>
<button v-if="!isNew" class="textbtn danger-text" type="button" @click="mode='delete'"><Trash2/> 删除这条药品</button>
</template>
<div v-else class="spread">
<button type="button" class="textbtn" @click="mode='edit'"><PencilLine/>完整编辑</button>
<button type="button" class="textbtn" @click="b.qty=0"><PackageCheck/>{{m.batches.length>1?'本批用完':'已用完'}}</button>
</div>
</form>
<template #footer>
<p v-if="msg" class="err" role="alert">{{msg}}</p>
<div class="form-actions">
<button class="secondary" @click="emit('close')" :disabled="saving">取消</button>
<button v-if="mode==='delete'" class="primary danger" @click="save(true)" :disabled="saving">确认删除</button>
<button v-else class="primary" type="submit" form="med-form" :disabled="saving"><Check/>{{saving?'正在保存…':mode==='buy'?'确认补货':isNew?'保存药品':'保存修改'}}</button>
</div>
</template>
</Sheet>
</template>
