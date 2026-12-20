<script setup lang="ts">
import {ref,onMounted,computed,watch} from 'vue'
import {Cloud,Check,ChevronDown,LogOut,TabletSmartphone,Archive,Download,Upload,FileSpreadsheet,Database,LoaderCircle,Plug,ScanLine,LockKeyhole} from '@lucide/vue'
import {items,pref,settings,api,demo,exitDemo,note,activateDemo,refresh,accessMode,logout} from './state'
import {type Pref,when} from './domain'
import {excel,copyText} from './exports'
import Sheet from './Sheet.vue'
const props=defineProps<{showCloud?:boolean}>()
const emit=defineEmits<{close:[]}>()
const days=ref(pref.value.days),backupDays=ref(pref.value.backupDays??14),refs=ref(pref.value.refs)
const curPass=ref(''),newPass=ref(''),confirmPass=ref('')
const service=ref(pref.value.service),model=ref(pref.value.model),key=ref(''),baseUrl=ref(pref.value.baseUrl||'')
const section=ref(props.showCloud?'ai':''),qr=ref(''),error=ref(''),loading=ref(''),success=ref('')
const zipPicker=ref<HTMLInputElement>()
type DiffRow={id:string;name:string;before:string;after:string}
const pendingZip=ref<File|null>(null)
const zipPreview=ref<{total:number;added:DiffRow[];updated:DiffRow[];unchanged:DiffRow[]}|null>(null)
const address=location.origin+'/'
const fmtBytes=(n=0)=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B'
const defaults:Record<string,string>={qwen:'qwen3.6-plus',openai:'gpt-4.1-mini',compatible:'',custom:''}
const compatible=computed(()=>service.value==='compatible')
const clean=(url:string)=>url.trim().replace(/\/+$/,'').replace(/\/chat\/completions$/,'')
const same=computed(()=>pref.value.service===service.value&&pref.value.cloud&&(!compatible.value||clean(pref.value.baseUrl||'')===clean(baseUrl.value)))
watch([service,model,key,baseUrl],()=>{error.value='';success.value=''})
function provider(){
 if(compatible.value&&!baseUrl.value.trim())throw Error('请填写服务商的 Base URL')
 if(service.value&&!model.value.trim())throw Error('请填写模型名')
 if(service.value&&!same.value&&!key.value.trim())throw Error('请填写 API 密钥，更换服务地址后需要重新填写')
 return {service:service.value,model:model.value,key:key.value,baseUrl:compatible.value?baseUrl.value.trim():''}
}
onMounted(async()=>{
 if(demo.value)return
 try{await settings();days.value=pref.value.days;backupDays.value=pref.value.backupDays??14;refs.value=pref.value.refs;service.value=pref.value.service;model.value=pref.value.model;baseUrl.value=pref.value.baseUrl||''}catch(e){error.value=(e as Error).message}
})
async function show(name:string){
 if(loading.value)return
 section.value=section.value===name?'':name;error.value=success.value=''
 if(name==='qr'&&!qr.value){const {default:QR}=await import('qrcode');qr.value=await QR.toDataURL(address,{margin:2,width:300,color:{dark:'#123934'}})}
}
async function importZip(e:Event){
 const input=e.target as HTMLInputElement,file=input.files?.[0]
 input.value=''
 if(!file||loading.value)return
 error.value=success.value='';loading.value='import'
 try{
  const preview=await api<{total:number;added:DiffRow[];updated:DiffRow[];unchanged:DiffRow[]}>('import?preview=1',file)
  pendingZip.value=file
  zipPreview.value=preview
 }catch(err){error.value=(err as Error).message;pendingZip.value=null;zipPreview.value=null}
 finally{loading.value=''}
}
async function confirmImport(){
 if(!pendingZip.value||loading.value)return
 error.value=success.value='';loading.value='import'
 try{
  const result=await api<{imported:number;unchanged?:number;id?:number}>('import',pendingZip.value)
  await Promise.all([refresh(true),settings()])
  pendingZip.value=null;zipPreview.value=null
  if(result.imported===0)success.value=`备份与当前库存一致（跳过 ${result.unchanged||0} 条相同记录）`
  else success.value=`已恢复 ${result.imported} 条变更${result.unchanged?`，跳过 ${result.unchanged} 条相同记录`:''}（已自动保留恢复前快照，可在操作记录中撤销）`
 }catch(err){error.value=(err as Error).message}
 finally{loading.value=''}
}
function cancelImport(){pendingZip.value=null;zipPreview.value=null}
async function run(task:string){
 if(loading.value)return
 error.value=success.value='';loading.value=task
 try{
 if(task==='exit'){if(demo.value)await exitDemo();else activateDemo();emit('close');return}
 if(task==='excel'){await excel(items.value,pref.value.days);return}
 if(task==='address'){await copyText(address);success.value='地址已复制';return}
 if(demo.value){pref.value.days=days.value;emit('close');return}
 if(task==='backup'){await api('backup',{});await settings();success.value='今日快照已更新';return}
 if(task==='test'){
 const result=await api<{counted:boolean}>('provider/test',provider())
 if(result.counted)success.value='已连通，测试图的 2 个色块计数正确。'
 else error.value='接口已响应，但样图计数有误。请确认模型支持图片。'
 return
 }
 if(task==='setpass'){
 if(pref.value.hasPassword&&accessMode.value==='remote'&&!curPass.value)throw Error('请输入当前密码')
 if(newPass.value.length<6||newPass.value.length>128)throw Error('新密码长度应为 6 至 128 位')
 if(newPass.value!==confirmPass.value)throw Error('两次输入的新密码不一致')
 await api('password',{current:curPass.value,next:newPass.value})
 await settings()
 curPass.value='';newPass.value='';confirmPass.value=''
 success.value='访问密码已保存（局域网免密，外网需输密码）'
 return
 }
 if(task==='clearpass'){
 if(accessMode.value==='remote'&&!curPass.value)throw Error('清除密码前请先输入当前密码')
 await api('password',{current:curPass.value,next:''})
 curPass.value='';newPass.value='';confirmPass.value=''
 if(accessMode.value==='remote'){
  pref.value.hasPassword=false
  await logout();emit('close');note('已清除访问密码，外网访问已关闭')
  return
 }
 await settings()
 success.value='已清除访问密码，当前恢复为仅限局域网访问'
 return
 }
 if(task==='logout'){
 await logout();emit('close');return
 }
 if(task==='save'){
 if(!Number.isInteger(days.value)||days.value<1||days.value>365)throw Error('提醒天数应为 1 至 365 的整数')
 if(!Number.isInteger(backupDays.value)||backupDays.value<1||backupDays.value>90)throw Error('备份保留天数应为 1 至 90 的整数')
 if(newPass.value||confirmPass.value){
  if(pref.value.hasPassword&&accessMode.value==='remote'&&!curPass.value)throw Error('修改密码请先输入当前密码')
  if(newPass.value.length<6||newPass.value.length>128)throw Error('新密码长度应为 6 至 128 位')
  if(newPass.value!==confirmPass.value)throw Error('两次输入的新密码不一致')
  await api('password',{current:curPass.value,next:newPass.value})
  curPass.value='';newPass.value='';confirmPass.value=''
 }
 pref.value=await api<Pref>('settings',{days:days.value,backupDays:backupDays.value,refs:refs.value,provider:provider()})
 key.value='';emit('close');note('药箱设置已保存')
 }
 }catch(e){error.value=(e as Error).message}finally{loading.value=''}
}
</script>
<template>
<Sheet title="药箱设置" :locked="!!loading" @close="emit('close')">
<div class="stack settings">
<p v-if="demo" class="notice">示例模式不会更改真实库存和服务设置。</p>
<label>临期提醒<div class="flex"><span>提前</span><input v-model.number="days" type="number" min="1" max="365" step="1" aria-label="提前天数"><span>天</span></div></label>
<div v-if="!demo" class="setting-row"><div><strong>联网匹配包装参考图</strong><small>只向 39 药品通查询药名。包装可能不同，以实物为准。</small></div>
<button class="switch" role="switch" :aria-checked="refs" aria-label="联网匹配包装参考图" @click="refs=!refs"><i/></button></div>
<template v-if="!demo">
<section class="pref-group">
<button class="pref-opener" @click="show('ai')"><Cloud/><span>云端视觉与文字识别</span><small>{{pref.cloud?'已配置':'未配置'}}</small><ChevronDown :class="{turn:section==='ai'}"/></button>
<div v-if="section==='ai'" class="pref-panel stack">
<p class="muted">配置后，首页「智能记药」输入框与合照识别将默认启用云端 AI（可随时切回本地解析）。</p>
<label>服务商<select aria-label="服务商" :disabled="!!loading" v-model="service" @change="model=service===pref.service?pref.model:defaults[service]||'';key=''">
<option value="">仅本地识别</option><option value="compatible">OpenAI 兼容</option><option value="qwen">阿里云百炼 · 北京</option><option value="openai">OpenAI</option><option value="custom" v-if="pref.custom">服务器预设接口</option></select></label>
<template v-if="service">
<template v-if="compatible">
<label>接口地址（Base URL）<input v-model.trim="baseUrl" :disabled="!!loading" type="url" inputmode="url" placeholder="https://example.com/v1" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
<small>使用 Chat Completions 格式，可填基础地址或完整的 /chat/completions 地址。公网请使用 HTTPS。</small>
</template>
<label>模型名<input v-model.trim="model" :disabled="!!loading" placeholder="填服务商提供的模型 ID" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
<label>API 密钥<input type="password" :disabled="!!loading" v-model="key" :placeholder="same?'已保存，留空保持不变':'输入服务商提供的 API Key'" autocomplete="new-password" spellcheck="false"></label>
<small>拍合照需选择支持图片的模型。密钥保存在玩客云，网页不回显。请在可信家庭 Wi-Fi 下设置。选择「仅本地识别」保存可清除当前密钥。</small>
<button class="secondary" :disabled="!!loading" @click="run('test')"><LoaderCircle v-if="loading==='test'" class="spin"/><ScanLine v-else/>{{loading==='test'?'正在测试…':'测试图片识别'}}</button>
<small>仅发送一张生成的色块图和测试说明，可能产生一次调用费用。测试不会保存设置或改动库存。</small>
</template>
</div></section>
<section class="pref-group">
<button class="pref-opener" @click="show('auth')"><LockKeyhole/><span>访问密码（外网 / 端口转发）</span><small>{{pref.hasPassword?'已设置':'未设置'}}</small><ChevronDown :class="{turn:section==='auth'}"/></button>
<div v-if="section==='auth'" class="pref-panel stack">
<p class="muted">局域网内直接免密访问；通过端口转发、内网穿透（如 FRP）或反代从外网访问时，需输入此密码解锁。未设置密码时自动仅限家庭局域网访问。</p>
<label v-if="pref.hasPassword">当前密码<input type="password" v-model="curPass" :disabled="!!loading" :placeholder="accessMode==='lan'?'局域网内可留空直接重置':'输入当前访问密码'" autocomplete="current-password"></label>
<label>新密码<input type="password" v-model="newPass" :disabled="!!loading" placeholder="至少 6 位字符" autocomplete="new-password"></label>
<label>确认新密码<input type="password" v-model="confirmPass" :disabled="!!loading" placeholder="再次输入新密码" autocomplete="new-password"></label>
<div class="flex"><button class="secondary" :disabled="!!loading" @click="run('setpass')"><LockKeyhole/>{{pref.hasPassword?'修改密码':'设置密码'}}</button><button v-if="pref.hasPassword" class="textbtn danger-text" :disabled="!!loading" @click="run('clearpass')">清除密码</button></div>
<button v-if="accessMode==='remote'" class="textbtn" :disabled="!!loading" @click="run('logout')"><LogOut/>退出当前外网登录</button>
</div></section>
<section class="pref-group">
<button class="pref-opener" @click="show('qr')"><TabletSmartphone/><span>手机扫码打开</span><ChevronDown :class="{turn:section==='qr'}"/></button>
<div v-if="section==='qr'" class="pref-panel stack qr"><img :src="qr" v-if="qr" alt="药箱地址二维码"><p>{{address}}</p><small>和玩客云连接同一家庭网络，用手机浏览器打开后可添加到主屏幕。仅限受信任的家庭网络。</small><button class="textbtn" @click="run('address')">复制地址</button></div>
</section>
<section class="pref-group">
<button class="pref-opener" @click="show('storage')"><Database/><span>数据与备份</span><small>{{pref.backups}} 份快照</small><ChevronDown :class="{turn:section==='storage'}"/></button>
<div class="pref-panel stack" v-if="section==='storage'">
<p class="muted">每天自动备份数据库并自动清理超期旧备份，避免占用过多存储空间。照片独立保留在本地，下载完整数据包便于异机恢复。</p>
<label>自动清理旧备份<div class="flex"><span>保留最近</span><input v-model.number="backupDays" type="number" min="1" max="90" step="1" aria-label="备份保留天数"><span>天</span></div></label>
<small>{{pref.lastBackup?'最近备份 '+when(Date.parse(pref.lastBackup)):'还没有备份'}}{{pref.backupBytes?' · 共占用 '+fmtBytes(pref.backupBytes):''}}</small>
<button class="secondary" @click="run('backup')" :disabled="!!loading"><Archive/>更新今日快照</button>
<a class="secondary" href="/api/export" download><Download/>下载完整数据包</a>
<button class="secondary" @click="zipPicker?.click()" :disabled="!!loading"><LoaderCircle v-if="loading==='import'" class="spin"/><Upload v-else/>{{loading==='import'?'正在恢复…':'从数据包恢复库存'}}</button>
<input ref="zipPicker" type="file" accept=".zip,application/zip" hidden @change="importZip">
<div v-if="zipPreview" class="notice stack">
<strong>恢复预览（共 {{zipPreview.total}} 条）</strong>
<small>新增 {{zipPreview.added.length}} 条 · 覆盖更新 {{zipPreview.updated.length}} 条 · 无变化 {{zipPreview.unchanged.length}} 条（恢复前将自动保存当前快照）</small>
<div v-if="zipPreview.updated.length" class="stack">
<small v-for="u in zipPreview.updated.slice(0,8)" :key="u.id">覆盖：{{u.name}}（{{u.before}} → {{u.after}}）</small>
<small v-if="zipPreview.updated.length>8">…另有 {{zipPreview.updated.length-8}} 条将覆盖</small>
</div>
<div v-if="zipPreview.added.length" class="stack">
<small v-for="a in zipPreview.added.slice(0,8)" :key="a.id">新增：{{a.name}}（{{a.after}}）</small>
<small v-if="zipPreview.added.length>8">…另有 {{zipPreview.added.length-8}} 条将新增</small>
</div>
<div class="flex"><button type="button" class="primary" :disabled="!!loading" @click="confirmImport">确认恢复</button><button type="button" class="secondary" :disabled="!!loading" @click="cancelImport">取消</button></div>
</div>
<button class="secondary" @click="run('excel')"><FileSpreadsheet/>导出 Excel 库存与批次</button>
</div></section>

<section class="pref-group">
<button class="pref-opener" @click="show('agent')"><Plug/><span>Agent 接入</span><small>{{pref.agent?'已启用':'未启用'}}</small><ChevronDown :class="{turn:section==='agent'}"/></button>
<div class="pref-panel" v-if="section==='agent'"><p>支持通过项目中的 MCP 服务查询库存、增减余量、标记用完和撤销。需要电脑在家庭网络中，并在 Agent 中配置独立访问令牌。</p></div>
</section>
</template>
<button class="textbtn" @click="run('exit')"><LogOut/>{{demo?'退出示例药箱':'查看示例药箱'}}</button>
<small>小熊药箱 · 1.3　仅用于库存管理，不提供用药建议。</small>
</div>
<template #footer><p v-if="error" class="err">{{error}}</p><p v-if="success" class="success">{{success}}</p>
<button class="primary full" @click="run('save')" :disabled="!!loading"><LoaderCircle v-if="loading" class="spin"/><Check v-else/> 保存设置</button>
</template>
</Sheet>
</template>
