import {type Med,norm,names} from './domain'
import {action,normalizedDate,parseText,type Action} from './intent'
export type Photo={blob:Blob;url:string;key?:string}
export type Line={text:string;x:number;y:number;h:number;w:number;confidence:number}
function canvasToBlob(c:HTMLCanvasElement,quality:number){return new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('图片压缩失败')),'image/jpeg',quality))}
async function pixels(url:string,edge:number){
 const image=new Image()
 image.src=url
 await image.decode().catch(()=>{throw Error('图片无法读取，请选择相册中的 JPG 或 PNG')})
 const s=Math.min(1,edge/Math.max(image.naturalHeight,image.naturalWidth))
 const c=document.createElement('canvas')
 c.width=Math.max(1,Math.round(s*image.naturalWidth));c.height=Math.max(1,Math.round(s*image.naturalHeight))
 const ctx=c.getContext('2d')!
 ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height)
 ctx.drawImage(image,0,0,c.width,c.height)
 return ctx
}
export async function prepare(file:File):Promise<Photo>{
 if(file.size>35*1024*1024)throw Error('图片过大，请缩小到 35 MB 以内')
 const u=URL.createObjectURL(file)
 try{
 for(const edge of [1920,1500,1152]){
 const c=(await pixels(u,edge)).canvas
 const blob=await canvasToBlob(c,.87)
 c.width=1
 if(blob.size<=1280*1024)return{blob,url:URL.createObjectURL(blob)}
 }
 throw Error('照片太大，请裁剪后重试')
 }finally{URL.revokeObjectURL(u)}
}
let worker:Worker|null=null
let stopTimer:number
let abortActive:(()=>void)|null=null
export function cancelOCR(){
 if(abortActive){abortActive();abortActive=null}
}
export async function localOCR(photo:Photo,progress:(s:string)=>void){
 const ctx=await pixels(photo.url,1800),{width,height}=ctx.canvas
 const {data}=ctx.getImageData(0,0,width,height)
 ctx.canvas.width=1
 return new Promise<Line[]>((resolve,reject)=>{
 clearTimeout(stopTimer)
 const w=worker??=new Worker(new URL('./ocr.worker.ts',import.meta.url),{type:'module'})
 const cleanup=()=>{clearTimeout(limit);abortActive=null}
 const error=()=>{cleanup();w.terminate();worker=null;reject(Error('本地识别未成功，仍可手填或切换云端视觉'))}
 abortActive=()=>{cleanup();w.terminate();worker=null;reject(Error('已取消识别'))}
 const limit=window.setTimeout(error,90000)
 w.onerror=error
 w.onmessage=({data:v})=>{
 if(v.error){console.warn(v.error);error()}
 else if(v.message)progress(v.message)
 else if(v.lines){cleanup();resolve(v.lines);stopTimer=window.setTimeout(()=>{w.terminate();worker=null},90000)}
 }
 w.postMessage({data,width,height},[data.buffer])
 })
}
export function photoActions(lines:Line[],note:string,items:Med[]):Action[]{
 const found:Action[]=[]
 const specs=lines.map(l=>l.text).filter(t=>/\d\s*(?:g|mg|毫克|ml|克|毫升|片|袋|粒|支|瓶|μg)(?:\b|[×x*\/]|$)/i.test(t))
 const date=lines.find(l=>/(有效期至|失效期|EXP)/i.test(l.text))
 const matches:{name:string;line:Line}[]=[]
 const terms=items.flatMap(m=>names(m).map(n=>({n,m}))).sort((a,b)=>b.n.length-a.n.length)
 for(const l of lines){
 const t=l.text.replace(/\s|®|™|【|】|[。，:：]/g,'').replace(/^(药品名称|通用名称?|品名|商品名称?|[oOtTcC]{3}|[RⓇ])/,'')
 if(/(成份|性状|适应|用法|有效期|贮藏|药业|厂家|生产|国药|专用|有限公司|用量|一次|用于|口服。|执行|编号|说明书)/.test(t))continue
 const known=terms.find(({n})=>n.length>=2&&norm(t)===n)
 if(known){matches.push({name:known.m.name,line:l});continue}
 const m=t.match(/^([\u4e00-\u9fa5a-zA-Z0-9ⅠⅡⅢ-]{2,22}?(?:胶囊|干混悬剂|混悬液|混悬滴剂|溶液|口服液|颗粒剂?|糖浆|喷雾剂|喷剂|气雾剂|眼药水|滴眼液|滴鼻液|滴剂|咀嚼片|泡腾片|软膏|乳膏|贴膏|片|丸|滴丸|酊|合剂|凝胶|散|创可贴|棉签|敷料|消毒液|生理盐水))(?:$|[(（\d])/)
 if(m&&m[1].length>=3)matches.push({name:m[1],line:l})
 }
 const instructions=note?parseText(note,items):[]
 if(instructions.length&&instructions.every(x=>x.op==='query'))return instructions
 const namedInstructions=instructions.filter(x=>x.name)
 const hasNamedWrite=namedInstructions.some(x=>x.op!=='query')
 for(const it of matches){
 const same=matches.some(t=>t!==it&&t.name===it.name&&t.line.h>it.line.h*1.8&&Math.abs(t.line.x-it.line.x)<it.line.w/2&&Math.abs(t.line.y-it.line.y)<it.line.h*4)
 if(same)continue
 const specified=namedInstructions.find(x=>norm(x.name)===norm(it.name)||items.some(m=>norm(m.name)===norm(it.name)&&names(m).includes(norm(x.name))))
 if(hasNamedWrite&&!specified)continue
 const edit=specified??(matches.length===1?instructions.find(a=>a.op!=='add'||a.qty!==null):null)
 const a=action({...edit,name:it.name,uncertain:true,evidence:specified?'按文字说明匹配到包装，请核对':'本地读到药名，请核对包装数'})
 if(!edit&&!hasNamedWrite&&/用完|没有了/.test(note)&&!/快用完|快没了/.test(note))a.op='empty'
 if(!edit&&!hasNamedWrite&&/删除|删掉/.test(note))a.op='delete'
 if(/孩子|宝宝|儿童/.test(note))a.audience='child'
 if(/大人|成人/.test(note))a.audience='adult'
 if(matches.length===1){
 if(date)a.expiry=normalizedDate(date.text)
 if(specs[0]&&specs[0].length<40)a.spec=specs[0]
 }
 if(!edit&&a.op==='add'){a.qty=1;a.unit='盒'}
 if(specified&&found.some(a=>a.name===it.name))continue
 found.push(a)
 }
 return found
}
