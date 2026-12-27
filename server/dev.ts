import { build } from 'vite'
import { startLocal } from './http.ts'
const port=Number(process.env.PORT??5173)
let started=false
const watcher=await build({build:{watch:{include:['src/**','shared/**','index.html','public/**']}}})
if ('on' in watcher) watcher.on('event',event=>{
  if(event.code!=='END')return
  if(!started){ startLocal(port);started=true }
  console.log('开发版已更新，请刷新 http://127.0.0.1:'+port)
})
