import { createServer } from 'node:http'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { Issue } from '../shared/model.ts'
import { Mailbox,listen,reply,shutdown } from './bridge.ts'
import { Installer } from './installer.ts'
import type { HostFactory } from './direct-host.ts'

const mime:Record<string,string>={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json'}
// Restrict test assets to the generated shell. Never serve workspace or database files.
export function assets(root:string,path:string,head:boolean,phone:boolean,windowTitle?:string){
  const file=path==='/'?'index.html':path.slice(1)
  if(!/^(?:index\.html|manifest\.webmanifest|sw\.js|icon\.svg|icon-(?:192|512)\.png|apple-touch-icon\.png|assets\/index-[\w-]+\.(?:js|css))$/.test(file)){
    return new Response(null,{status:404})
  }
  try{
    let content:BodyInit=readFileSync(join(root,file))
    if(file==='index.html')content=content.toString().replace('<html ','<html data-mybill="personal" data-device="'+(phone?'phone':'computer')+'" ')
    if(file==='index.html'&&windowTitle)content=content.toString().replace('<title>MyBill</title>','<title>'+windowTitle+'</title>')
    if(file==='sw.js')content=content.toString().replaceAll('qinghe-shell-','mybill-local-shell-')
    if(file==='manifest.webmanifest'){
      const manifest=JSON.parse(content.toString())
      content=JSON.stringify({...manifest,description:'MyBill 本地账本，独立记账、局域网与无线直连同步，仅限虚构数据。'})
    }
    return new Response(head?null:content,{headers:{
      'Content-Type':mime[file.split('.').at(-1)!],
      'Cache-Control':file.startsWith('assets/')?'public,max-age=31536000,immutable':'no-cache',
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'
    }})
  }catch{return new Response(null,{status:404})}
}


export async function startDevice(port:number,options:{test?:boolean;phone?:boolean;root?:string;desktop?:boolean;probe?:HostFactory}={}){
  const {test=false,phone=false,root='dist'}=options
  if(phone&&!test)throw Error('安卓使用内置页面')
  const mailbox=new Mailbox(test,options.probe)
  const installer=new Installer(mailbox)
  mailbox.onRadioClose=()=>installer.stop()
  const server=createServer(async(req,res)=>{
    try{
      const address=server.address()
      if(!address||typeof address==='string'||req.headers.host!=='127.0.0.1:'+address.port||
        !req.url?.startsWith('/')||req.url.startsWith('//')){reply(res,403);return}
      const origin='http://127.0.0.1:'+address.port
      const {pathname:path,search}=new URL(req.url,origin)
      if(path.startsWith('/link/')){
        if(phone||req.method!=='POST'||req.headers.origin!==origin||req.headers['x-mybill-desktop']!=='1'||
          req.headers['content-type']!=='application/json'){reply(res,403);return}
        if(path==='/link/install'||path==='/link/end-install'){
          await installer.handle(path,req,res)
          return
        }
        await mailbox.handle(path.slice(6),req,res)
        return
      }
      if(req.method!=='GET'&&req.method!=='HEAD'){reply(res,405);return}
      // A fixed window caption lets the launcher follow only its own app window.
      // Unrelated tabs, the ordinary PWA and offline cache keep their original title.
      const desktop=options.desktop&&path==='/'&&search==='?desktop'
      const caption=desktop?'MyBill · 本地账本'+(test?' · '+address.port:''):undefined
      const result=assets(root,path,req.method==='HEAD',phone,caption)
      res.writeHead(result.status,Object.fromEntries(result.headers))
      res.end(result.body?Buffer.from(await result.arrayBuffer()):undefined)
    }catch(e){
      if(!res.headersSent)reply(res,400,{error:e instanceof Issue?e.message:'无法启动局域网接收，请检查地址和端口'})
      else res.end()
    }
  })
  const actual=await listen(server,port,'127.0.0.1')
  return {url:'http://127.0.0.1:'+actual,mailbox,installer,async close(){await installer.stop();await mailbox.stop();await shutdown(server)}}
}
