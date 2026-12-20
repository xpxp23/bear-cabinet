<script setup lang="ts">
import {computed,ref} from 'vue'
import {Ellipsis,CalendarDays,MapPin,Minus,Plus,Check,ChevronRight,PackagePlus,PencilLine,PackageCheck,Trash2,ShoppingBasket,TriangleAlert,CalendarClock} from '@lucide/vue'
import {type Med,amount,qty,status,firstDate,labels,expiryHint,active,medBrands} from './domain'
import {now,pref,busy} from './state'
import MedImage from './MedImage.vue'
const props=defineProps<{m:Med;shopping?:boolean}>()
const emit=defineEmits<{edit:[m:Med,f?:'edit'|'quick'|'buy'|'delete'];step:[m:Med,n:number];act:[m:Med,k:'empty'|'shop']}>()
const menu=ref(false),control=ref<HTMLButtonElement>()
const s=computed(()=>status(props.m,pref.value.days,now.value))
const date=computed(()=>firstDate(props.m))
const count=computed(()=>qty(props.m))
const brands=computed(()=>medBrands(props.m))
const multiBrand=computed(()=>brands.value.length>1)
const origBrand=computed(()=>brands.value.find(b=>b.original))
const otherBrands=computed(()=>brands.value.filter(b=>!b.original).map(b=>b.name))
function show(){menu.value=!menu.value;control.value?.focus({preventScroll:true})}
function out(e:FocusEvent){if(!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node))menu.value=false}
</script>
<template>
<article class="med-card" :class="{opened:menu,depleted:s.empty,'is-expired':s.expired,'is-soon':!s.expired&&s.soon}" @keydown.esc="menu=false">
<div class="card-head" @click="emit('edit',m)">
<MedImage :m="m"/>
<div class="med-info">
<button class="med-name" :title="m.name" @click.stop="emit('edit',m)">{{m.name}}</button>
<p v-if="multiBrand&&origBrand" :title="brands.map(b=>b.original?b.name+'（原研）':b.name).join(' · ')">{{otherBrands.length?otherBrands.join('、')+' · ':''}}共 {{brands.length}} 个品牌</p>
<p v-else-if="m.alias||m.spec" :title="[m.alias,m.spec].filter(Boolean).join(' · ')">{{[m.alias,m.spec].filter(Boolean).join(' · ')}}</p>
<div class="tags">
<span class="tag" :class="m.audience">{{labels[m.audience]}}</span>
<span v-if="multiBrand&&origBrand" class="tag originator" title="原研药品牌">原研 · {{origBrand.name}}</span>
<span v-if="s.expired" class="tag expired">已过期</span>
<span v-else-if="s.soon" class="tag soon">即将过期</span>
<span v-if="s.low" class="tag low">库存不足</span>
<span v-else-if="s.empty" class="tag empty">已用完</span>
<span v-else-if="m.shopping" class="tag low">待补货</span>
</div>
</div>
<div class="more" @focusout="out" @click.stop>
<button class="icon-btn more-btn" :aria-label="m.name+'更多操作'" ref="control" :aria-expanded="menu" @click="show"><Ellipsis/></button>
<div class="popup" v-if="menu" @click="menu=false" @mousedown.prevent>
<button @click="emit('edit',m)"><PencilLine/>编辑详情</button>
<button @click="emit('edit',m,'buy')"><PackagePlus/>补货入库</button>
<button v-if="!s.empty" @click="emit('act',m,'empty')"><PackageCheck/>全部用完</button>
<button v-if="!s.empty&&!s.low" @click="emit('act',m,'shop')"><ShoppingBasket/>{{m.shopping?'取消待补货':'加入补货单'}}</button>
<button class="danger-text" @click="emit('edit',m,'delete')"><Trash2/>删除药品</button>
</div>
</div>
</div>
<div class="med-details" @click="emit('edit',m)">
<p class="place" :title="m.place"><MapPin/><span>{{m.place||'位置未记录'}}</span></p>
<p class="date" :class="{dangerText:s.expired,amber:s.soon&&!s.expired}"><CalendarDays/><span>{{date?expiryHint(date,now,pref.days):s.empty?'暂无库存':'效期未记录'}}</span></p>
</div>
<div class="stock-line">
<button class="stock-label" @click="emit('edit',m,'quick')">{{active(m).length>1?active(m).length+' 个批次':'当前库存'}}<ChevronRight v-if="active(m).length>1"/></button>
<button v-if="shopping||s.empty" class="textbtn restock-button" @click="emit('edit',m,'buy')"><Plus/>补货</button>
<button v-else-if="count===null" class="has-button" :aria-label="m.name+'有，点击改数量'" @click="emit('edit',m,'quick')"><Check/> 有 <ChevronRight/></button>
<div class="stepper" v-else>
<button :aria-label="m.name+'减一'" :disabled="busy" @click="emit('step',m,-1)"><Minus/></button>
<button class="amount" :aria-label="m.name+'修改数量'" @click="emit('edit',m,'quick')">{{count}}<span>{{m.unit}}</span></button>
<button :aria-label="m.name+'加一'" :disabled="busy" @click="emit('step',m,1)"><Plus/></button>
</div>
</div>
</article>
</template>
