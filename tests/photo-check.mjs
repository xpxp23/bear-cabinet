import {chromium} from '@playwright/test'
import fs from 'node:fs'
const dir='.local/previews/'
fs.mkdirSync(dir,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
try{
const page=await browser.newPage({viewport:{width:1060,height:850},locale:'zh-CN'})
page.on('console',m=>console.log(m.type(),m.text().slice(0,500)));page.on('pageerror',e=>console.log(e))
page.on('requestfailed',r=>console.log(r.url().slice(0,90),r.failure()))
page.setDefaultTimeout(7000)
await page.setContent('<div style="display:flex;gap:12px;background:#ccd3ce;padding:36px;width:max-content" id="test">'+['蒙脱石散','蒙脱石散','小儿感冒颗粒'].map((n,i)=>'<div style="background:white;border:1px solid #bac5bd;border-radius:4px;width:293px;color:#172c3a"><div style="padding:14px;background:'+(i===2?'#ffd196':'#83d0c5')+';text-align:right;font:18px Arial">OTC</div><h2 style="font:bold 38px Microsoft YaHei;text-align:center">'+n+'</h2><p style="font:20px Microsoft YaHei;padding-left:30px">每盒 10 袋</p></div>').join('')+'</div>')
await page.locator('#test').screenshot({path:dir+'fixture.png'})
await page.goto('http://127.0.0.1:8088/')
await page.locator('.hero').waitFor()
await page.waitForLoadState('networkidle')
await page.screenshot({path:dir+'online.png'})
await page.getByLabel('拍照识别').click()
await page.getByLabel('上传药盒合照').setInputFiles(dir+'fixture.png')
await page.getByRole('button',{name:'识别药品和数量'}).click()
await page.locator('.draft,.err').first().waitFor({timeout:95000})
console.log(await page.locator('dialog').innerText())
console.log(await page.getByLabel('识别药名').evaluateAll(inputs=>inputs.map(i=>i.value)))
await page.screenshot({path:dir+'review.png'})
await page.setViewportSize({width:375,height:812})
await page.screenshot({path:dir+'review-phone.png'})
}finally{await browser.close()}
