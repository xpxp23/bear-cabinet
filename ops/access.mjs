// Local-only household access card. Never publish this file to the web root.
import QR from 'qrcode'
import {readFileSync,writeFileSync} from 'node:fs'
const {url}=JSON.parse(readFileSync('.local/agent.json','utf8'))
if(!/^http:\/\/[\d.]+:\d+$/.test(url))throw Error('Unexpected local access details')
const img=await QR.toDataURL(url+'/',{width:380,margin:2,color:{dark:'#153e35'}})
const template=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">
<title>小熊药箱 · 家庭入口</title>
<style>
*{box-sizing:border-box}body{margin:0;background:linear-gradient(130deg,#e4f7f0,#f6faf7 70%);color:#1c3b35;font:15px/1.65 "Microsoft YaHei",sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px}
main{background:white;border-radius:26px;box-shadow:0 12px 56px #16352512;width:min(720px,100%);overflow:hidden}
header{background:#dcf4e9;display:flex;justify-content:space-between;align-items:center;padding:20px 32px 0;gap:16px}header img{width:39%;margin:0 -3% 0 0}
h1{font-size:27px;margin:0}p{margin:6px 0 12px;color:#54756b}section{display:flex;align-items:center;gap:24px;padding:24px 32px 8px}section img{width:195px}article{flex:1}h2{font-size:17px;margin:0}
button,.open{padding:11px 16px;background:#008e76;color:white;font:inherit;text-decoration:none;border:0;cursor:pointer;border-radius:11px;display:inline-block;white-space:nowrap}button{background:#eef7f3;color:#057761;padding:7px 12px}
strong{font-size:24px;letter-spacing:3px;font-variant-numeric:tabular-nums}footer{font-size:13px;color:#55746c;padding:10px 32px 25px}a{color:#008e76}.password{margin:6px 0 16px;display:flex;align-items:center;gap:14px}
@media(max-width:640px){body{padding:12px}section{flex-direction:column;align-items:flex-start;padding:18px;gap:12px}header,footer{padding:20px}section img{align-self:center}h1{font-size:23px}}
</style></head>
<body><main><header><div><h1>小熊药箱</h1><p>家里的药，随手就能记。</p></div><img src="../web/public/media/bear.webp" alt=""></header>
<section><img src="${img}" alt="仅包含药箱地址的二维码"><article><h2>手机连上家庭 Wi-Fi，扫码打开</h2><p><a href="${url}">${url}</a></p>
<a href="${url}" class="open">打开我的药箱 →</a></article></section>
<footer>药箱仅限家庭局域网，直接打开即可使用。首次使用可以把网页添加到手机主屏幕。合照清点请在设置里打开「云端视觉与文字识别」填写密钥，同一家庭网段内的设备共享库存与设置。</footer></main></body></html>`
writeFileSync('.local/家庭药箱入口.html',template)
writeFileSync('家庭药箱入口.html',template.replace('../web/public/media/','web/public/media/'))
writeFileSync('docs/手机扫码.png',Buffer.from(img.split(',')[1],'base64'))
