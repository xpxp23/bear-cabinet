<script setup lang="ts">
import {computed,ref,watchEffect} from 'vue'
import {type Med,picture} from './domain'
import {loadRefs,selectedRef,references,refKey} from './state'
const props=defineProps<{m:Med;plain?:boolean}>()
const fail=ref(false)
const link=computed(()=>props.plain?undefined:selectedRef(props.m))
watchEffect(()=>{if(!props.plain)loadRefs(props.m)})
function onError(){
 if(link.value){const key=refKey(props.m)
 references[key]=(references[key]||[]).filter(x=>x.source!==link.value?.source);return}
 fail.value=true
}
</script>
<template><div class="med-img" :class="['tint-'+m.icon,{actual:link||m.photo}]">
 <img :src="link?.image||(fail?'/media/'+m.icon+'.webp':picture(m))" :alt="link?'包装参考图':m.photo?'药品照片':''" referrerpolicy="no-referrer" @error="onError">
 <small v-if="link">参考</small>
</div></template>
