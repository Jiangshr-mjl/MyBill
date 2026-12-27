import { startLocal } from './http.ts'
import { existsSync } from 'node:fs'
if(!existsSync('dist/index.html'))await (await import('vite')).build()
const port=Number(process.env.PORT??4173)
const {server,db}=startLocal(port)
server.once('error',(err:NodeJS.ErrnoException)=>{
  db.close()
  console.error(err.code==='EADDRINUSE'
    ? '端口 '+port+' 已有程序使用。如已启动 MyBill，请在浏览器打开 http://127.0.0.1:'+port+'/'
    : '本机服务启动失败，请检查端口设置。'+(err.code??''))
  process.exitCode=1
})
server.on('listening',()=>{
  const addr=server.address()
  if(addr&&typeof addr!=='string') console.log('MyBill · 本机测试  http://127.0.0.1:'+addr.port)
})
