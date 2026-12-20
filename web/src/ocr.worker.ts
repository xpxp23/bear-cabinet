import * as ort from 'onnxruntime-web/wasm'
ort.env.wasm.numThreads=1
ort.env.wasm.proxy=false
ort.env.wasm.wasmPaths=new URL('/ocr/',self.location.href).href
ort.env.logLevel='error'
type Pixels={data:Uint8ClampedArray;width:number;height:number}
type Box={x:number;y:number;w:number;h:number;a:number}
type Decoder={det:ort.InferenceSession;rec:ort.InferenceSession;chars:string[]}
let cached:Decoder|undefined
const progress=(message:string)=>self.postMessage({message})
async function start(){
 if(cached)return cached
 progress('正在加载本地中文识别，首次约 26 MB')
 const read=(name:string)=>ort.InferenceSession.create('/ocr/'+name+'.onnx',{executionProviders:['wasm'],graphOptimizationLevel:'all',enableMemPattern:false})
 cached={det:await read('det'),rec:await read('rec'),chars:await (await fetch('/ocr/chars.json')).json()}
 return cached
}
function tensor(src:Pixels,w:number,h:number,box?:Box){
 const {width:W,height:H,data}=src, plane=w*h
 const out=new Float32Array(3*plane)
 const sn=box?Math.sin(box.a):0,cs=box?Math.cos(box.a):1
 const tw=box?Math.min(w,Math.ceil(h*box.w/box.h)):w
 for(let y=0;y<h;y++)for(let x=0;x<tw;x++){
 const dx=box?((x+0.5)/tw-.5)*box.w:0,dy=box?((y+.5)/h-.5)*box.h:0
 const sx=box?box.x+dx*cs-dy*sn:(x+.5)*W/w,sy=box?box.y+dx*sn+dy*cs:(y+.5)*H/h
 const i=(Math.max(0,Math.min(H-1,Math.floor(sy)))*W+Math.max(0,Math.min(W-1,Math.floor(sx))))*4
 const j=y*w+x
 // RapidOCR's PP-OCRv4 models are trained on OpenCV BGR.
 out[j]=box?data[i+2]/127.5-1:(data[i+2]/255-.485)/.229
 out[j+plane]=box?data[i+1]/127.5-1:(data[i+1]/255-.456)/.224
 out[j+2*plane]=box?data[i]/127.5-1:(data[i]/255-.406)/.225
 }
 return new ort.Tensor('float32',out,[1,3,h,w])
}
function boxes(prob:Float32Array,w:number,h:number,src:Pixels){
 const seen=new Uint8Array(w*h),q=new Int32Array(w*h),all:Box[]=[]
 const sx=src.width/w,sy=src.height/h
 for(let p=0;p<prob.length;p++){
 if(prob[p]<.3||seen[p])continue
 let end=1,xs=0,ys=0,xx=0,yy=0,xy=0,sum=0
 q[0]=p;seen[p]=1
 for(let k=0;k<end;k++){
 const u=q[k],x=u%w,y=Math.floor(u/w)
 xs+=x;ys+=y;xx+=x*x;yy+=y*y;xy+=x*y;sum+=prob[u]
 for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
 for(let j=v*w+Math.max(0,x-1);j<=v*w+Math.min(w-1,x+1);j++)
 if(!seen[j]&&prob[j]>=.3){q[end++]=j;seen[j]=1}
 }
 if(end<24||sum/end<.48)continue
 const x=xs/end,y=ys/end
 let a=.5*Math.atan2(2*(xy/end-x*y),xx/end-x*x-yy/end+y*y)
 if(Math.abs(a)>1.1)a=0
 const cs=Math.cos(a),sn=Math.sin(a)
 let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity
 for(let k=0;k<end;k++){
 const dx=q[k]%w-x,dy=Math.floor(q[k]/w)-y
 const u=dx*cs+dy*sn,v=-dx*sn+dy*cs
 l=Math.min(l,u);r=Math.max(r,u);t=Math.min(t,v);b=Math.max(b,v)
 }
 const bw=r-l+1,bh=b-t+1
 if(bw<7||bh<3||bw<bh*.9)continue
 const grow=.85*bw*bh/(bw+bh)
 all.push({x:(x+(l+r)*cs/2-(t+b)*sn/2+.5)*sx,y:(y+(l+r)*sn/2+(t+b)*cs/2+.5)*sy,w:(bw+grow*2)*sx,h:(bh+grow*2)*sy,a})
 }
 return all.sort((a,b)=>b.h*b.w-a.h*a.w).slice(0,55)
}
async function run(s:ort.InferenceSession,input:ort.Tensor){
 const output=await s.run({[s.inputNames[0]]:input})
 return output[s.outputNames[0]]
}
async function extract(src:Pixels){
 const {det,rec,chars}=await start()
 progress('正在查找药盒文字')
 const ratio=Math.min(1,1056/Math.max(src.width,src.height))
 const dim=(x:number)=>Math.max(32,Math.round(x*ratio/32)*32)
 const w=dim(src.width),h=dim(src.height)
 const map=await run(det,tensor(src,w,h))
 const areas=boxes(map.data as Float32Array,w,h,src)
 const lines=[]
 for(const [k,box] of areas.entries()){
 if(k%3===0)progress('正在读药名 '+(k+1)+' / '+areas.length)
 const out=await run(rec,tensor(src,Math.min(960,Math.max(320,Math.ceil(48*box.w/box.h/32)*32)),48,box))
 const vec=out.data as Float32Array,sz=out.dims[2]
 let prev=-1,score=0,count=0,text=''
 for(let i=0;i<vec.length;i+=sz){
 let max=0
 for(let j=1;j<sz;j++)if(vec[i+j]>vec[i+max])max=j
 if(max>0&&max!==prev){text+=chars[max]??'';score+=vec[i+max];count++}
 prev=max
 }
 if(count&&score/count>.53)lines.push({...box,text,confidence:score/count})
 }
 self.postMessage({lines})
}
self.onmessage=e=>extract(e.data).catch(err=>self.postMessage({error:String(err)}))
