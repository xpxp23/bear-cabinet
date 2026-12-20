// Local-only private card. Never copy the output to web/dist or another public folder.
import QR from 'qrcode'
import {readFileSync,writeFileSync} from 'node:fs'
const {url,key}=JSON.parse(readFileSync('.local/remote.json','utf8'))
if(!/^https:\/\/[a-z0-9.-]+:\d{1,5}\/$/.test(url)||!/^[-_a-zA-Z0-9]{24,64}$/.test(key))throw Error('Invalid private card settings')
const link=url+'_login#'+key
const code=await QR.toDataURL(link,{width:520,margin:3,errorCorrectionLevel:'M',color:{dark:'#123b34'}})
const bear='data:image/webp;base64,'+readFileSync('web/public/media/bear.webp').toString('base64')
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小熊药箱 · 私人外网入口</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#edf7f2;font:15px/1.6 "Microsoft YaHei",system-ui;color:#173e36}article{width:min(92%,680px);margin:24px auto;background:#fff;border-radius:26px;overflow:hidden;box-shadow:0 10px 60px #175b4a11}header{display:flex;align-items:center;justify-content:space-between;background:#d5f4e7;padding:18px 28px 0}header img{max-width:39%;max-height:154px}h1{font-size:26px;margin:6px 0}section{display:flex;gap:24px;align-items:center;padding:20px 28px 8px}section img{width:43%;image-rendering:pixelated}section div{min-width:0;overflow-wrap:anywhere}a{color:#087360}.open{display:inline-block;padding:11px 18px;background:#008870;text-decoration:none;color:white;border-radius:12px;font-weight:bold}footer{font-size:13px;padding:12px 26px 24px;color:#526760}summary{cursor:pointer;color:#087360}details{margin-top:14px}code{user-select:all;font-size:15px}p{margin:8px 0 14px}@media(max-width:580px){section{flex-direction:column;gap:4px}section img{width:78%}h1{font-size:22px}}</style>
<article><header><div>小熊药箱 · 家庭专用<h1>在外也能查药箱</h1></div><img src="${bear}" alt=""></header>
<section><img alt="家庭外网专属二维码" src="${code}"><div><strong>用手机相机扫一扫</strong><p>使用蜂窝网络或 Wi-Fi 均可。首次扫码验证后，用同一浏览器打开普通网址，60 天内可直接进入。</p><a class="open" referrerpolicy="no-referrer" href="${link}">在这台设备打开药箱</a>
<details><summary>查看访问码和普通网址</summary><p><code>${key}</code></p><a href="${url}">${url}</a></details></div></section>
<footer>二维码和本文件等同于钥匙，请勿公开或上传 GitHub。仅在自己的设备上打开。<a href="${url}_login">退出这台设备</a> 请点页面内的退出按钮。设置和完整备份请连接家中 Wi-Fi 操作。</footer></article></html>`
writeFileSync('.local/外网药箱入口.html',html,{mode:0o600})
