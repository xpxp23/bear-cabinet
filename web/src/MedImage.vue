<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,watchEffect} from 'vue'
import {type Med,picture} from './domain'
import {loadRefs,selectedRef,references,refKey} from './state'
const props=defineProps<{m:Med;plain?:boolean}>()
const fail=ref(false),visible=ref(false),root=ref<HTMLElement>()
const link=computed(()=>props.plain?undefined:selectedRef(props.m))
let observer:IntersectionObserver|null=null
onMounted(()=>{
 if(props.plain||typeof IntersectionObserver==='undefined'){visible.value=true;return}
 observer=new IntersectionObserver(entries=>{
  if(entries.some(e=>e.isIntersecting)){visible.value=true;observer?.disconnect();observer=null}
 },{rootMargin:'180px'})
 if(root.value)observer.observe(root.value)
})
onBeforeUnmount(()=>{observer?.disconnect();observer=null})
watchEffect(()=>{if(!props.plain&&visible.value)loadRefs(props.m)})
function onError(){
 if(link.value){const key=refKey(props.m)
 references[key]=(references[key]||[]).filter(x=>x.source!==link.value?.source);return}
 fail.value=true
}
</script>
<template><div ref="root" class="med-img" :class="['tint-'+m.icon,{actual:link||m.photo}]">
 <img :src="link?.image||(fail?'/media/'+m.icon+'.webp':picture(m))" :alt="link?'包装参考图':m.photo?'药品照片':''" loading="lazy" referrerpolicy="no-referrer" @error="onError">
 <small v-if="link">参考</small>
</div></template>
