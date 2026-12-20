<script setup lang="ts">
import {ref,nextTick} from 'vue'
import {Check,Minus,Plus} from '@lucide/vue'
import {units,round} from './domain'
defineProps<{locked?:boolean;hideHas?:boolean;compact?:boolean}>()
const value=defineModel<number|null>({required:true})
const unit=defineModel<string>('unit',{required:true})
const input=ref<HTMLInputElement>()
const saved=ref(value.value??1)
function mode(has:boolean){
 if(!has&&value.value===null){value.value=saved.value||1;nextTick(()=>{input.value?.focus();input.value?.select()})}
 else if(has){if(value.value!==null)saved.value=value.value;value.value=null}
}
function change(n:number){value.value=Math.max(0,round((value.value||0)+n))}
function onInput(e:Event){
 const raw=(e.target as HTMLInputElement).value.trim()
 if(raw===''){value.value=null;return}
 const n=Number(raw)
 if(Number.isFinite(n))value.value=n
}
</script>
<template>
<div class="quantity" :class="{compact}">
<div v-if="!hideHas" class="toggle small">
<button type="button" :class="{active:value===null}" @click="mode(true)"><Check v-if="value===null"/>有</button>
<button type="button" :class="{active:value!==null}" @click="mode(false)">填数量</button>
</div>
<div v-if="value!==null||hideHas" class="step-field">
<button type="button" aria-label="减一" @click="change(-1)"><Minus/></button>
<input ref="input" type="number" inputmode="decimal" min="0" max="9999999" step="0.001" :value="value??''" placeholder="填数量" aria-label="数量" @input="onInput" @focus="input?.select()">
<button type="button" aria-label="加一" @click="change(1)"><Plus/></button>
</div>
<select v-if="value!==null||hideHas||!compact" v-model="unit" aria-label="单位" class="unit" :disabled="locked">
<option v-for="u in units.includes(unit)?units:[unit,...units]" :key="u">{{u}}</option></select>
</div>
</template>
