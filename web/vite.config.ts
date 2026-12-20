import {defineConfig} from 'vite'
import {copyFileSync,mkdirSync} from 'node:fs'
import vue from '@vitejs/plugin-vue'
mkdirSync('web/public/ocr',{recursive:true})
for (const ext of ['wasm','mjs']) copyFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.'+ext,'web/public/ocr/ort-wasm-simd-threaded.'+ext)
export default defineConfig({
  plugins:[vue()],
  server:{proxy:{'/api':'http://127.0.0.1:8088'}},
  worker:{format:'es'},
  build:{target:'es2020',chunkSizeWarningLimit:900},
})
