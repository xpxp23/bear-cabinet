<script setup lang="ts">
import {onMounted,onUnmounted,ref} from 'vue'
const props=defineProps<{title:string;wide?:boolean;locked?:boolean}>()
const emit=defineEmits<{close:[]}>()
const dialog=ref<HTMLDialogElement>()
import {X} from '@lucide/vue'
onMounted(()=>{dialog.value!.showModal();document.body.style.overflow='hidden'})
onUnmounted(()=>{if(!document.querySelector('dialog[open]'))document.body.style.overflow=''})
function close(){if(!props.locked)emit('close')}
const backdrop=ref(false)
</script>
<template>
<dialog ref="dialog" :aria-label="title" @cancel.prevent="close" :class="{wide}" @pointerdown="backdrop=$event.target===dialog" @click.self="backdrop&&close()">
<section class="sheet">
<header class="sheet-head"><h2>{{title}}</h2><button class="icon-btn close" aria-label="关闭" @click="close"><X/></button></header>
<div class="sheet-content"><slot/></div>
<footer v-if="$slots.footer" class="sheet-foot"><slot name="footer"/></footer>
</section>
</dialog>
</template>
