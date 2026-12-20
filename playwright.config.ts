import { defineConfig } from '@playwright/test'
const port=18089
export default defineConfig({
 testDir:'tests',testMatch:'cabinet.spec.ts',repeatEach:1,workers:1,timeout:40000,expect:{timeout:5500},
 use:{baseURL:'http://127.0.0.1:'+port,channel:process.env.PW_CHANNEL||'chrome',locale:'zh-CN',viewport:{width:390,height:844},hasTouch:true,reducedMotion:'reduce',screenshot:'only-on-failure'},
 webServer:{
  command:(process.platform==='win32'?'.\\release\\test-cabinet.exe':'./release/test-cabinet')+' -data .local/qa-'+Date.now()+' -listen 127.0.0.1:'+port,
  env:{CABINET_AGENT_TOKEN:'agent-local-test-value-123456789012345678'},
  url:'http://127.0.0.1:'+port+'/api/session',reuseExistingServer:false,timeout:30000
 }
})
