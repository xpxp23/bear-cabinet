import {chromium} from '@playwright/test'
import fs from 'node:fs'
const out='.local/previews'
fs.mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:process.env.PW_CHANNEL||'chrome',headless:true})
try{
const page=await browser.newPage({viewport:{width:1440,height:1020},locale:'zh-CN',reducedMotion:'reduce'})
page.on('pageerror',e=>console.error(e));page.on('console',msg=>{if(['error','warning'].includes(msg.type()))console.log(msg.text().slice(0,160))})
page.setDefaultTimeout(4500)
await page.goto(process.env.BASE_URL||'http://127.0.0.1:8088',{waitUntil:'networkidle'})
const shot=async(name,w=1440,h=1020)=>{
 await page.setViewportSize({width:w,height:h});await page.waitForTimeout(220)
 console.log(name,await page.evaluate(()=>[document.body.scrollWidth,innerWidth,document.body.scrollHeight]))
 await page.screenshot({path:out+'/'+name+'.png'})
}
await page.getByLabel('药箱设置').click()
await page.getByText('查看示例药箱').click()
await shot('desktop')
await shot('tablet',840,1024)
await shot('phone',393,852)
await shot('narrow',360,800)
await page.getByRole('button',{name:'添加药品'}).click()
await shot('add',393,852)
await page.getByLabel('关闭',{exact:true}).click()
await page.getByRole('button',{name:'拍照识别'}).click()
await shot('photo',393,852)
}finally{await browser.close()}
