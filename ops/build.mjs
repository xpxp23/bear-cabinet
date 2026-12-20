import {execFileSync} from 'node:child_process'
import {mkdirSync,existsSync,readdirSync} from 'node:fs'
const windows=process.platform==='win32'
function run(exe,args=[],options={}){execFileSync(exe,args,{stdio:'inherit',...options})}
mkdirSync('release',{recursive:true})
if(!existsSync('web/public/ocr/rec.onnx'))throw Error('Missing OCR: python ops/prepare-ocr.py')
run(process.execPath,['node_modules/vue-tsc/bin/vue-tsc.js','--noEmit','-p','web/tsconfig.json'])
run(process.execPath,['node_modules/vite/bin/vite.js','build','web'])
run('go',['build','-trimpath','-ldflags=-s -w','-o','release/cabinet','./server'],{env:{...process.env,GOOS:'linux',GOARCH:'arm',GOARM:'7',CGO_ENABLED:'0'}})
run('go',['build','-trimpath','-ldflags=-s -w','-o','release/cabinet-gate','./cmd/cabinet-gate'],{env:{...process.env,GOOS:'linux',GOARCH:'arm',GOARM:'7',CGO_ENABLED:'0'}})
run(windows?'python':'python3',['ops/bundle.py'])
