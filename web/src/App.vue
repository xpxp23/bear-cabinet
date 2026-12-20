<script setup lang="ts">
import {ref,computed,onMounted,onBeforeUnmount,watch,nextTick} from 'vue'
import {Pill,ShoppingBasket,History,Bell,Settings,Plus,Baby,UserRound,UsersRound,Search,X,LayoutGrid,Rows3,ArrowDownWideNarrow,ChevronDown,ChevronRight,ArrowRight,Copy,LoaderCircle,Undo2,Check,TriangleAlert,Eye,EyeOff,LockKeyhole,ClipboardCheck,PackagePlus,Camera,CalendarClock,RefreshCw,WifiOff,PackageSearch,ListFilter,Info,Smartphone,Boxes,MapPin} from '@lucide/vue'
import {type Med,type Group,type Filter,type Entry,labels,qty,blank,groupMatch,match,status,needs,firstDate,asDay,copy,adjust,deplete,active,patch,amount,sources,when,fmtDate,duplicateGroups,buildMergePatches} from './domain'
import {init,ready,activateDemo,demo,exitDemo,items,page,now,pref,group,filter,search,toast,note,warning,current,commit,busy,undo,history,more,records,refresh,settings,error,authRequired,login} from './state'
import Editor from './Editor.vue'
import Smart from './Smart.vue'
import Sheet from './Sheet.vue'
import Card from './Card.vue'
import Config from './Config.vue'
import MedImage from './MedImage.vue'
import {copyText} from './exports'
const config=ref(false),aiConfig=ref(false),alerts=ref(false),passInput=ref(''),showPass=ref(false),authError=ref(''),authBusy=ref(false)
async function unlock(){if(authBusy.value||!passInput.value)return;authBusy.value=true;authError.value='';try{await login(passInput.value);passInput.value=''}catch(e){authError.value=(e as Error).message}finally{authBusy.value=false}}
const editor=ref<{med:Med;mode:'edit'|'quick'|'buy'|'delete'}>()
const smart=ref<InstanceType<typeof Smart>>()
const layout=ref(localStorage.getItem('bear-view')||'grid')
const sort=ref('recent'),placeFilter=ref(''),find=ref<HTMLInputElement>()
const searchInput=ref(search.value),composing=ref(false)
let searchTimer:number
watch(search,v=>{if(v!==searchInput.value)searchInput.value=v})
function onSearchInput(){
 if(composing.value)return
 clearTimeout(searchTimer)
 searchTimer=window.setTimeout(()=>{search.value=searchInput.value},180)
}
function onCompEnd(){
 composing.value=false
 clearTimeout(searchTimer)
 search.value=searchInput.value
}
function clearSearch(){clearTimeout(searchTimer);searchInput.value='';search.value=''}
const detail=ref(0),pendingUndo=ref<Entry>()
const tabs=[{key:'cabinet',label:'我的药箱',icon:Pill},{key:'shopping',label:'补货清单',icon:ShoppingBasket},{key:'history',label:'操作记录',icon:History}] as const
const audiences=[{key:'child',icon:Baby},{key:'adult',icon:UserRound},{key:'all',icon:UsersRound}] as const
const sizes=computed(()=>Object.fromEntries(audiences.map(x=>[x.key,items.value.filter(m=>groupMatch(m,x.key)).length])))
const family=computed(()=>items.value.filter(m=>groupMatch(m,group.value)))
const places=computed(()=>[...new Set(family.value.map(m=>m.place).filter(Boolean))])
watch(places,list=>{if(placeFilter.value&&!list.includes(placeFilter.value))placeFilter.value=''})
const filters=computed(()=>Object.entries({all:'全部状态',soon:'即将过期',expired:'已过期',low:'库存不足',empty:'已用完'}).map(([k,label])=>{
 const key=k as Filter
 return {key,label,count:family.value.filter(m=>status(m,pref.value.days,now.value)[key]).length}
}))
const results=computed(()=>{
 const list=family.value.filter(m=>(!placeFilter.value||m.place===placeFilter.value)&&match(m,search.value)&&status(m,pref.value.days,now.value)[filter.value])
 if(sort.value==='recent')return list.sort((a,b)=>b.updated-a.updated)
 if(sort.value==='date')return list.sort((a,b)=>(asDay(firstDate(a))||'9999').localeCompare(asDay(firstDate(b))||'9999'))
 if(sort.value==='place')return list.sort((a,b)=>(a.place||'龘').localeCompare(b.place||'龘','zh'))
 return list.sort((a,b)=>a.name.localeCompare(b.name,'zh'))
})
const shopping=computed(()=>items.value.filter(needs))
const duplicates=computed(()=>duplicateGroups(items.value))
async function mergeAllDuplicates(){
 if(busy.value||!duplicates.value.length)return
 const patches=duplicates.value.flatMap(g=>buildMergePatches(g))
 try{await commit(patches,'manual',`已将 ${duplicates.value.length} 组同名药品合并为多批次管理`)}catch(e){warning(e)}
}
const reminders=computed(()=>items.value.filter(m=>{const s=status(m,pref.value.days,now.value);return s.low||s.expired||s.soon||s.empty}).sort((a,b)=>(asDay(firstDate(a))||'9999').localeCompare(asDay(firstDate(b))||'9999')))
const sortLabels:Record<string,string>={recent:'最近更新',date:'有效期优先',name:'药名排序',place:'存放位置'}
const sortShort:Record<string,string>={recent:'最近',date:'效期',name:'药名',place:'位置'}
function reason(m:Med){
 const s=status(m,pref.value.days,now.value)
 return [s.expired?'已过期':s.soon?'即将过期':'',s.empty?'已用完':s.low?'库存不足':''].filter(Boolean).join(' · ')
}
function switchGroup(g:Group){group.value=g}
function resetFilter(g:Group=group.value){group.value=g;filter.value='all';placeFilter.value='';clearSearch()}
function nav(k:typeof page.value){
 page.value=k
 if(k==='history')records().catch(warning)
 window.scrollTo({top:0,behavior:'instant' as ScrollBehavior})
}
function edit(m?:Med,mode:'edit'|'quick'|'buy'|'delete'='edit'){
 alerts.value=false;editor.value={med:m||blank(current()),mode}
}
async function step(m:Med,n:number){
 if(busy.value)return
 if(active(m).length!==1||qty(m)===null){edit(m,'quick');return}
 const v=copy(m)
 try{adjust(v,Math.max(0,qty(m)!+n));await commit([patch(v)],'quick')}catch(e){warning(e)}
}
async function act(m:Med,key:'empty'|'shop'){
 const v=copy(m)
 if(key==='empty')deplete(v);else v.shopping=!m.shopping
 try{await commit([patch(v)],key==='empty'?'quick':'shopping',key==='empty'?undefined:v.shopping?'已加入补货清单':'已移出补货清单')}catch(e){warning(e)}
}
async function copyShopping(){
 const txt='家庭补货清单\n'+shopping.value.map(m=>'□ '+[m.name,m.alias,m.spec,'（'+amount(m)+'）'].filter(Boolean).join(' ')).join('\n')
 try{await copyText(txt);note('清单已复制，可以粘贴到备忘录')}catch(e){warning(e)}
}
function setLayout(k:string){layout.value=k;localStorage.setItem('bear-view',k)}
function histTitle(e:Entry){
 if(e.undoOf)return '撤销操作'
 if(e.changes.length>1)return '批量修改'
 if(!e.changes.length)return '库存记录'
 const {before:b,after:a}=e.changes[0]
 if(!b)return '新增药品'
 if(!a)return '删除药品'
 if(qty(a)===0&&qty(b)!==0)return '已用完'
 if(a.batches.length>b.batches.length||qty(b)===0&&qty(a)!==0)return '补货入库'
 if(amount(a)!==amount(b))return '更新库存'
 if(a.shopping!==b.shopping)return a.shopping?'加入补货单':'移出补货单'
 return '编辑详情'
}
function changeInfo(e:Entry){
 const out:string[]=[]
 for(const {before:b,after:a} of e.changes){
 if(a&&b){
 for(const [key,label] of Object.entries({name:'药名',alias:'别名',spec:'规格',place:'位置',note:'备注',limit:'提醒数量',unit:'单位'})){
 const x=b[key as keyof Med],y=a[key as keyof Med]
 if(x!==y)out.push(label+' '+(x??'未设')+' → '+(y??'未设'))
 }
 if(a.audience!==b.audience)out.push('分类 '+labels[b.audience]+' → '+labels[a.audience])
 }
 const m=a||b!
 const fmtB=(l:Med['batches'][number],unit:string)=>[l.brand||'',l.lot?'批号 '+l.lot:'',l.expiry?l.expiry+' 到期':'',l.qty===null?'有':l.qty===0?'已用完':l.qty+unit].filter(Boolean).join(' ')
 if(a&&b){
  const bMap=new Map(b.batches.map(x=>[x.id,x]))
  const aMap=new Map(a.batches.map(x=>[x.id,x]))
  const diffs:string[]=[]
  for(const l of a.batches){
   const prev=bMap.get(l.id)
   const tag=[l.brand||'',l.lot?'批号 '+l.lot:'',l.expiry?l.expiry+' 到期':''].filter(Boolean).join(' ')
   const qStr=(q:number|null,u:string)=>q===null?'有':q===0?'已用完':q+u
   if(!prev)diffs.push(`新增批次 ${fmtB(l,a.unit)}`)
   else if(prev.qty!==l.qty||prev.brand!==l.brand||prev.lot!==l.lot||prev.expiry!==l.expiry){
    diffs.push(`${tag||'批次'} ${qStr(prev.qty,b.unit)} → ${qStr(l.qty,a.unit)}`)
   }
  }
  for(const prev of b.batches){
   if(!aMap.has(prev.id))diffs.push(`移除批次 ${fmtB(prev,b.unit)}`)
  }
  out.push(m.name+' · '+(diffs.length?diffs.join('；'):m.batches.map(l=>fmtB(l,m.unit)).join(' / ')))
 }else{
  out.push(m.name+' · '+m.batches.map(l=>fmtB(l,m.unit)).join(' / '))
 }
 }
 return out
}
const onlineRefresh=async()=>{
 if(demo.value||busy.value||document.hidden||!ready.value)return
 try{await Promise.all([refresh(),settings()]);if(page.value==='history'&&history.value.length<=40)await records()}
 catch(e){error.value=(e as Error).message}
}
let ticker:number
function shortcut(e:KeyboardEvent){
 if(!ready.value||document.querySelector('dialog[open]')||/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName))return
 if(e.key==='/'){e.preventDefault();find.value?.focus()}
 if(e.key==='+'&&page.value==='cabinet')edit()
}
onMounted(()=>{
 init();ticker=window.setInterval(onlineRefresh,25000)
 document.addEventListener('visibilitychange',onlineRefresh);window.addEventListener('focus',onlineRefresh);window.addEventListener('keydown',shortcut)
})
onBeforeUnmount(()=>{clearTimeout(searchTimer);window.clearInterval(ticker);document.removeEventListener('visibilitychange',onlineRefresh);window.removeEventListener('focus',onlineRefresh);window.removeEventListener('keydown',shortcut)})
</script>
<template>
<div v-if="!ready" class="splash"><img src="/mark.svg" alt=""><LoaderCircle class="spin"/>正在打开药箱</div>
<div v-else-if="authRequired" class="auth-gate">
<form class="auth-card stack" @submit.prevent="unlock">
<div class="auth-brand"><img src="/mark.svg" alt=""><div><h1>小熊药箱</h1><p class="muted">当前为非局域网访问，请输入密码解锁</p></div></div>
<div class="pass-field"><LockKeyhole/><input :type="showPass?'text':'password'" v-model="passInput" placeholder="输入访问密码" autocomplete="current-password" autofocus required><button type="button" class="icon-btn" :aria-label="showPass?'隐藏密码':'显示密码'" @click="showPass=!showPass"><EyeOff v-if="showPass"/><Eye v-else/></button></div>
<p v-if="authError" class="err" role="alert">{{authError}}</p>
<button class="primary full" type="submit" :disabled="authBusy||!passInput"><LoaderCircle v-if="authBusy" class="spin"/><LockKeyhole v-else/>{{authBusy?'正在验证…':'解锁进入'}}</button>
</form>
</div>
<template v-else>
<header class="mast"><div class="container mast-inner">
<button class="brand" @click="nav('cabinet');resetFilter('child')"><img src="/mark.svg" alt="">小熊药箱</button>
<nav aria-label="主导航">
<button v-for="n in tabs" :key="n.key" :class="{current:page===n.key}" :aria-current="page===n.key?'page':undefined" @click="nav(n.key)"><component :is="n.icon"/>{{n.label}}<em v-if="n.key==='shopping'&&shopping.length">{{shopping.length}}</em></button>
</nav>
<div class="tools">
<button class="icon-btn bell" aria-label="药箱提醒" @click="alerts=true" title="提醒"><Bell/><i v-if="reminders.length"></i></button>
<button class="icon-btn" aria-label="药箱设置" @click="config=true" title="设置"><Settings/></button>
<span class="line-v"></span><button class="primary add-btn" @click="edit()"><Plus/><span>添加药品</span></button>
</div>
</div></header>
<main class="container workspace">
<div v-if="demo" class="demo-strip"><Info/>示例药箱 · 修改仅供体验<button @click="exitDemo().catch(warning)">退出示例 <ArrowRight/></button></div>
<div v-if="error" class="notice warn"><WifiOff/>{{error}}<button class="textbtn" @click="onlineRefresh">重试</button></div>
<template v-if="page==='cabinet'">
<Smart ref="smart" @open="edit" @settings="aiConfig=true;config=true"/>
<div class="controls">
<div class="toggle groups" aria-label="按家庭成员筛选">
<button v-for="g in audiences" :key="g.key" :class="{active:group===g.key}" :aria-pressed="group===g.key" @click="switchGroup(g.key)"><component :is="g.icon"/>{{labels[g.key]}}<em>{{sizes[g.key]}}</em></button>
</div>
<div class="right-tools">
<div class="search"><Search/><input v-model="searchInput" ref="find" inputmode="search" enterkeyhint="search" placeholder="搜索药名、别名或位置" aria-label="搜索药品" @input="onSearchInput" @compositionstart="composing=true" @compositionend="onCompEnd"><button aria-label="清空搜索" @click="clearSearch" v-if="searchInput" class="icon-btn"><X/></button><kbd v-else>/</kbd></div>
<div class="layout-btns"><button class="icon-btn" aria-label="卡片视图" :class="{current:layout==='grid'}" @click="setLayout('grid')"><LayoutGrid/></button><button class="icon-btn" aria-label="列表视图" :class="{current:layout==='list'}" @click="setLayout('list')"><Rows3/></button></div>
</div>
</div>
<div class="filter-row">
<div class="filters" aria-label="按库存状态筛选"><button v-for="f in filters" :key="f.key" :class="[f.key,{selected:filter===f.key}]" @click="filter=f.key" :aria-label="f.label"><i v-if="f.key!=='all'"></i><span class="lg-filter">{{f.label}}</span><span class="sm-filter">{{({all:'全部',soon:'临期',expired:'过期',low:'不足',empty:'用完',has:'有'})[f.key]}}</span><em v-if="f.key!=='all'">{{f.count}}</em></button></div>
<div class="filter-actions">
<label v-if="places.length>=2" class="sort place-sort" :class="{picked:!!placeFilter}"><MapPin/><span>{{placeFilter||'全部位置'}}</span><ChevronDown/>
<select aria-label="按位置筛选" v-model="placeFilter"><option value="">全部位置</option><option v-for="p in places" :key="p" :value="p">{{p}}</option></select></label>
<label class="sort"><ArrowDownWideNarrow/><span class="lg-filter">{{sortLabels[sort]}}</span><span class="sm-filter">{{sortShort[sort]}}</span><ChevronDown/>
<select aria-label="排序" v-model="sort"><option value="recent">最近更新</option><option value="date">有效期优先</option><option value="name">药名排序</option><option value="place">存放位置</option></select></label>
</div>
</div>
<div v-if="duplicates.length" class="notice dup-banner"><Boxes/><span>发现「{{duplicates[0][0].name}}」{{duplicates.length>1?`等 ${duplicates.length} 组`:''}}同名多品牌/多批次药品（共 {{duplicates.reduce((s,g)=>s+g.length,0)}} 条），可合并为单条多批次管理并标注原研品牌</span><button class="secondary sm-btn" :disabled="busy" @click="mergeAllDuplicates">一键合并</button></div>
<TransitionGroup v-if="results.length" name="cards" tag="div" class="card-grid" :class="layout">
<Card v-for="m in results" :key="m.id" :m="m" @edit="edit" @step="step" @act="act"/>
</TransitionGroup>
<div v-else-if="items.length===0" class="start-empty">
<div class="sample-art"><img v-for="i in [1,0,2]" :key="i" :src="'/media/'+i+'.webp'" alt=""></div>
<h2>先记下第一种药吧</h2>
<p>只填药名也能入库，默认记为「有」。</p>
<div class="flex"><button class="primary" @click="smart?.sheet('photo')"><Camera/>拍一堆药</button><button class="secondary" @click="edit()"><Plus/>手动添加</button></div>
<button class="textbtn" @click="activateDemo">看看示例药箱<ChevronRight/></button>
</div>
<div v-else class="empty-view">
<PackageSearch/><h3>{{!family.length?'这里还没有'+labels[group]+'药品':'没找到符合条件的药品'}}</h3>
<button class="textbtn" @click="resetFilter('all')">查看全部药品<ChevronRight/></button>
</div>
</template>
<template v-else-if="page==='shopping'">
<div class="page-title"><div><h1>补货清单 <span>{{shopping.length}}</span></h1><p>已用完、库存不足和手动加入的药品</p></div><button class="secondary" :disabled="!shopping.length" @click="copyShopping"><Copy/>复制清单</button></div>
<div v-if="shopping.length" class="card-grid list">
<Card v-for="m of shopping" :m="m" :key="m.id" shopping @edit="edit" @step="step" @act="act"/>
</div><div class="empty-view" v-else><ClipboardCheck/><h3>暂时没有要补货的药品</h3><p>可以从药品卡片的更多菜单手动加入。</p></div>
</template>
<template v-else>
<div class="page-title"><div><h1>操作记录</h1><p>查看库存变化，误操作可以整次撤销</p></div><button class="secondary" @click="records().catch(warning)"><RefreshCw/>刷新</button></div>
<section class="history" v-if="history.length">
<article v-for="e in history" :key="e.id">
<div class="spread"><div class="event-time"><time>{{when(e.at)}}</time><span>{{sources[e.source]}}</span></div><button v-if="!e.undone&&!e.undoOf" class="textbtn" @click="pendingUndo=e"><Undo2/>撤销</button><small v-else>{{e.undone?'已撤销':'已恢复'}}</small></div>
<button class="event-body" @click="detail=detail===e.id?0:e.id">
<MedImage v-if="e.changes.length" :m="(e.changes[0].after||e.changes[0].before)!" plain/>
<div class="grow"><strong>{{histTitle(e)}}</strong>
<p v-for="(d,i) of e.changes" :key="i">{{(d.after||d.before)?.name}}　{{d.before?amount(d.before)+' → ':''}}{{d.after?amount(d.after):'已删除'}}</p>
</div><ChevronDown :class="{turn:detail===e.id}"/></button>
<div v-if="detail===e.id" class="lightbox"><p v-for="(line,i) in changeInfo(e)" :key="i">{{line}}</p></div>
</article>
<button class="more-records textbtn" v-if="more" @click="records(true).catch(warning)">加载更早的记录</button>
</section>
<div class="empty-view" v-else><History/><h3>还没有操作记录</h3></div>
</template>
</main>
<Editor v-if="editor" v-bind="editor" @close="editor=undefined"/>
<Config v-if="config" :show-cloud="aiConfig" @close="config=false;aiConfig=false"/>
<Sheet v-if="alerts" title="药箱提醒" @close="alerts=false">
<div class="stack"><p class="muted">全部家庭成员 · {{pref.days}} 天内到期、已过期和需要补货的药品</p>
<button v-for="m in reminders" :key="m.id" class="mini-med clickable" @click="edit(m)"><MedImage :m="m"/><div class="grow"><h3>{{m.name}}</h3><p>{{amount(m)}} {{firstDate(m)?'· '+fmtDate(firstDate(m))+' 到期':''}}</p></div><span class="warn-text">{{reason(m)}}</span><ChevronRight/></button>
<p v-if="!reminders.length" class="empty-view">目前没有需要处理的提醒。</p>
</div>
</Sheet>
<Sheet v-if="pendingUndo" title="撤销这次操作？" @close="pendingUndo=undefined">
<p class="muted">这次操作涉及 {{pendingUndo.changes.length}} 种药品。若已有后续更改，系统会保留较新的库存。</p>
<template #footer><div class="form-actions"><button class="secondary" @click="pendingUndo=undefined">取消</button><button class="primary" @click="undo(pendingUndo!.id);pendingUndo=undefined">确认撤销</button></div></template>
</Sheet>
</template>
<div v-if="toast" class="toast" :class="{bad:toast.bad}" role="status"><TriangleAlert v-if="toast.bad"/><Check v-else/><span>{{toast.text}}</span><button v-if="toast.undo" @click="undo(toast.undo)"><Undo2/>撤销</button><button v-else aria-label="关闭提示" @click="toast=undefined"><X/></button></div>
</template>
