import { createServer } from 'node:http'
import type { IncomingMessage,Server,ServerResponse } from 'node:http'
import { createHash,randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { check } from '../shared/model.ts'
import { privateIP } from '../local/protocol.ts'
import { inviteLifetime } from '../local/invite.ts'
import type { Download } from '../local/invite.ts'
import { listen,Mailbox,readBody,reply,sameNetwork,shutdown } from './bridge.ts'

// Only the packaged release is eligible. A browser request cannot select a
// file, a directory, a public interface or the lifetime of a download.
export function androidRelease(){
  const {version}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))
  check(typeof version==='string'&&/^\d+\.\d+\.\d+$/.test(version),'安装包版本不正确')
  const name='MyBill-'+version+'-android-test.apk'
  let data:Buffer,expected:string
  try{
    data=readFileSync(new URL('../release/'+name,import.meta.url))
    expected=readFileSync(new URL('../release/'+name+'.sha256',import.meta.url),'utf8').trim()
  }catch{throw Error('缺少安卓安装包，请使用完整的 Windows 运行包')}
  const sha256=createHash('sha256').update(data).digest('hex')
  check(data.length>10000&&data.length<16000000&&data.readUInt32LE()===0x04034b50&&sha256===expected.toLowerCase(),
    '安卓安装包校验未通过，请重新解压完整的 Windows 运行包')
  return {data,name,version,sha256,size:data.length}
}

function welcome(file:ReturnType<typeof androidRelease>,path:string){
  return Buffer.from(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>安装 MyBill</title>
<style>*{box-sizing:border-box}body{margin:0;background:white;color:#1d1d1f;font:16px/1.65 system-ui,sans-serif}main{max-width:460px;margin:auto;padding:clamp(32px,12vh,106px) 24px 40px}h1{font-size:32px;line-height:1.2;margin:8px 0}b{color:#146653}p{margin:16px 0}a{display:block;padding:12px;background:#146653;text-align:center;color:white;border-radius:13px;text-decoration:none;font-weight:600;margin:28px 0 18px}small{display:block;color:#5b6064;font-size:13px}details{margin-top:22px;color:#5b6064;font-size:13px}code{display:block;word-break:break-all;margin-top:8px}</style></head>
<body><main><b>MyBill</b><h1>安装到安卓手机</h1><small>本地测试版 ${file.version}　·　Android 9 及以上</small>
<p><b>手机和电脑须连接同一网络</b><br>下载完成前，请保持电脑上的安装码打开。</p>
<a href="${path}" download="${file.name}">下载 MyBill　${Math.ceil(file.size/1024)} KB</a>
<p>打开 APK 确认安装。已有旧版请直接更新，保留应用数据。</p>
<p>安装后，在电脑点「已安装，显示配对码」，再用手机 MyBill 扫码配对。</p>
<details><summary>核对安装包 SHA-256</summary><code>${file.sha256}</code></details>
</main></body></html>`)
}

export class Installer {
  private mailbox:Mailbox
  private server?:Server
  private lease?:string
  private timer?:ReturnType<typeof setTimeout>
  private opening=false
  private generation=0
  port=0
  constructor(mailbox:Mailbox){this.mailbox=mailbox}

  async start(host:string):Promise<Download>{
    check(!this.server&&!this.opening,'已有安装二维码，请先在原窗口关闭')
    const network=this.mailbox.addresses().find(n=>n.host===host)
    check(network&&privateIP(host),'请选择电脑当前的局域网地址')
    const file=androidRelease()
    const bind=this.mailbox.test?'127.0.0.1':host
    const path='/install/'+randomUUID()+'/'
    const apk=path+file.name
    const landing=welcome(file,apk)
    const lease=randomUUID()
    const generation=++this.generation
    const expires=Date.now()+inviteLifetime
    let requests=0
    const server=createServer((req,res)=>{
      const ip=req.socket.remoteAddress??''
      if(this.server!==server||this.lease!==lease||Date.now()>=expires||
        req.headers.host!==bind+':'+this.port||(!this.mailbox.test&&!privateIP(ip))||
        !sameNetwork(bind,ip,network.mask)||!['GET','HEAD'].includes(req.method??'')||
        (req.url!==path&&req.url!==apk)){reply(res,404);return}
      if(++requests>100){reply(res,429);return}
      const download=req.url===apk
      const bytes=download?file.data:landing
      const headers:Record<string,string>={
        'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
        'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        'Content-Type':download?'application/vnd.android.package-archive':'text/html; charset=utf-8'
      }
      let first=0,last=bytes.length-1,ranged=false
      if(download){
        headers['Content-Disposition']='attachment; filename="'+file.name+'"'
        headers['Accept-Ranges']='bytes'
        if(req.headers.range){
          const r=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range)
          first=r?Number(r[1]):-1
          last=r?.[2]?Math.min(Number(r[2]),last):last
          if(first<0||first>last||!Number.isSafeInteger(first)){
            res.writeHead(416,{...headers,'Content-Range':'bytes */'+bytes.length});res.end();return
          }
          ranged=true
          headers['Content-Range']='bytes '+first+'-'+last+'/'+bytes.length
        }
      }
      res.writeHead(ranged?206:200,{...headers,'Content-Length':last-first+1})
      res.end(req.method==='HEAD'?undefined:bytes.subarray(first,last+1))
    })
    server.maxConnections=8
    server.headersTimeout=6000
    server.requestTimeout=12000
    server.keepAliveTimeout=1500
    this.opening=true
    try{
      const port=await listen(server,0,bind)
      if(generation!==this.generation){await shutdown(server);throw Error('已停止下载')}
      this.port=port
      this.lease=lease
      this.server=server
      this.timer=setTimeout(()=>void this.stop(),Math.max(0,expires-Date.now()))
      this.timer.unref()
      return {url:'http://'+host+':'+port+path,lease,expires,version:file.version,size:file.size,sha256:file.sha256}
    }finally{this.opening=false}
  }

  async handle(path:string,req:IncomingMessage,res:ServerResponse){
    const body=await readBody(req,512)
    if(path==='/link/install'){
      check(body.confirm===true,'请先确认显示安装码')
      try{reply(res,200,await this.start(body.host))}
      catch(e){reply(res,400,{error:e instanceof Error&&!('code' in e)?e.message:'无法启动下载，请核对电脑地址后重试'})}
      return
    }
    if(!this.lease||body.lease!==this.lease){reply(res,403);return}
    await this.stop()
    reply(res,200)
  }
  async stop(){
    ++this.generation
    clearTimeout(this.timer)
    const server=this.server
    this.server=undefined
    this.lease=undefined
    this.port=0
    if(server)await shutdown(server)
  }
}
