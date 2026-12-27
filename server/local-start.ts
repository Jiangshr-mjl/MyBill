import { existsSync } from 'node:fs'
import { startDevice } from './local-device.ts'
if(!existsSync('dist/index.html'))throw Error('请先构建 MyBill')
const app=await startDevice(Number(process.env.PORT??4174))
console.log('MyBill 0.6.0 · 电脑本地账本   '+app.url+'/')
console.log('仅使用虚构数据。请固定使用同一个浏览器配置和网址。')
console.log('默认只在本机运行。在应用内明确开启接收后，手机才可通过局域网同步。按 Ctrl+C 停止。')
