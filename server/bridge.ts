import { createServer } from 'node:http'
import type { IncomingMessage,Server,ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { check } from '../shared/model.ts'
import { directLimit,validRadio } from '../local/direct.ts'
import type { Radio } from '../local/direct.ts'
import { runHost,simulatedHost } from './direct-host.ts'
import type { HostRun,HostFactory } from './direct-host.ts'
import { privateIP,PORT,MAX_FRAME,validBox } from '../local/protocol.ts'

const timeout=18_000
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
export function reply(res:ServerResponse,status:number,json:unknown={}){
  if(!res.destroyed&&!res.writableEnded)res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(json))
}
export async function readBody(req:IncomingMessage,max:number){
  check(Number(req.headers['content-length']??0)<=max,'请求过大')
  const buffers:Buffer[]=[]
  let length=0
  for await(const chunk of req){
    length+=chunk.length
    check(length<=max,'请求过大')
    buffers.push(chunk)
  }
  const data=JSON.parse(Buffer.concat(buffers).toString('utf8')||'{}')
  check(data&&typeof data==='object'&&!Array.isArray(data),'请求格式有误')
  return data
}
export async function listen(server:Server,port:number,host:string){
  server.listen(port,host)
  await once(server,'listening')
  const address=server.address()
  if(!address||typeof address==='string')throw Error('无法打开端口')
  return address.port
}
export async function shutdown(server:Server){
  if(!server.listening)return
  const closed=once(server,'close')
  server.close()
  server.closeAllConnections()
  await closed
}
interface Network {host:string;name:string;mask:string}
const int=(ip:string)=>ip.split('.').reduce((n,s)=>(n<<8)+Number(s),0)
export function sameNetwork(local:string,other:string,mask:string){
  return isIPv4(local)&&isIPv4(other)&&isIPv4(mask)&&int(mask)!==0&&
    (int(local)&int(mask))===(int(other)&int(mask))
}
function networkPriority(name:string){
  if(/virtual|vEthernet|VMware|VPN|docker|loopback|wsl|虚拟/i.test(name))return 2
  return /wi-?fi|wlan|无线/i.test(name)?0:1
}
interface Frame {challenge:string;box:string}
interface Waiting {response:ServerResponse;timer:ReturnType<typeof setTimeout>}
interface Exchange extends Waiting {data:Frame;delivered:boolean}

// This process has no ledger, pairing key, user credentials or durable queue.
// It can forward only opaque, single-use messages while the user has a receiver open.
export class Mailbox {
  test:boolean
  private remote?:Server
  private lease?:string
  private opening=false
  private idle?:ReturnType<typeof setTimeout>
  private waiter?:Waiting
  private exchange?:Exchange
  private challenges=new Map<string,{ip:string;expires:number}>()
  private requests=0
  private reset=0
  port=0
  private radio?:HostRun
  private radioHost?:string
  private directTimer?:ReturnType<typeof setTimeout>
  private generation=0
  private launch:HostFactory
  onRadioClose?:()=>Promise<void>
  constructor(test=false,probe?:HostFactory){
    this.test=test
    this.launch=test?probe??simulatedHost:runHost
  }
  addresses():Network[]{
    if(this.test)return [{host:'192.168.50.20',name:'隔离模拟网络',mask:'255.0.0.0'},
      ...(this.radioHost?[{host:this.radioHost,name:'模拟无线直连',mask:'255.0.0.0'}]:[])]
    return Object.entries(networkInterfaces()).flatMap(([name,items])=>
      (items??[]).filter(n=>n.family==='IPv4'&&!n.internal&&privateIP(n.address))
        .map(n=>({host:n.address,name,mask:n.netmask})))
      .sort((a,b)=>networkPriority(a.name)-networkPriority(b.name))
  }
  private heartbeat(){
    clearTimeout(this.idle)
    this.idle=setTimeout(()=>void this.stop(),45_000)
    this.idle.unref()
  }
  async start(host:string,radio?:Radio){
    check(!this.opening&&!this.remote&&!this.radio,'此入口已有窗口在接收，请回到原窗口或稍后重试')
    this.opening=true
    const turn=++this.generation
    try{
      if(radio){
        check(validRadio(radio),'直连网络设置不正确')
        const session=this.launch(radio,()=>{if(this.generation===turn)void this.stop('直连网络已断开，请重新开启')})
        this.radio=session
        host=await session.ready
        check(turn===this.generation&&privateIP(host),'未能确认电脑直连地址')
        this.radioHost=host
      }
      const matches=this.addresses().filter(x=>x.host===host)
      check(matches.length===1,radio?'未识别出唯一的直连网卡，请重试':'请选择本机当前的局域网地址')
      const network=matches[0]
      const server=createServer((req,res)=>void this.receive(bind,req,res).catch(()=>reply(res,400)))
      server.maxConnections=8
      server.headersTimeout=6000
      server.requestTimeout=20000
      server.keepAliveTimeout=2000
      const bind=this.test?{...network,host:'127.0.0.1'}:network
      this.port=await listen(server,this.test?0:PORT,bind.host)
      if(this.generation!==turn){await shutdown(server);throw Error('已停止接收')}
      if(radio){
        this.directTimer=setTimeout(()=>void this.stop('直连已到期，请重新开启'),directLimit)
        this.directTimer.unref()
      }
      this.lease=randomUUID()
      this.remote=server
      this.heartbeat()
      return {lease:this.lease,host}
    }catch(e){
      if(turn===this.generation)await this.stop()
      throw e
    }finally{this.opening=false}
  }
  private async receive(network:Network,req:IncomingMessage,res:ServerResponse){
    const ip=req.socket.remoteAddress??''
    if(!this.lease||req.method!=='POST'||req.headers.host!==network.host+':'+this.port||req.headers.origin||
      req.headers['x-mybill-lan']!=='1'||(!this.test&&!privateIP(ip))||!sameNetwork(network.host,ip,network.mask)){
      reply(res,403);return
    }
    const now=Date.now()
    if(now>this.reset){this.reset=now+60_000;this.requests=0}
    if(++this.requests>180){reply(res,429);return}
    if(req.url==='/mybill/hello'){
      await readBody(req,256)
      for(const [id,val] of this.challenges)if(val.expires<now)this.challenges.delete(id)
      if(this.challenges.size>16){reply(res,429);return}
      const challenge=randomUUID()
      this.challenges.set(challenge,{ip,expires:now+30_000})
      reply(res,200,{challenge});return
    }
    if(req.url!=='/mybill/frame'){reply(res,404);return}
    const {challenge,box}=await readBody(req,MAX_FRAME+256)
    const ticket=this.challenges.get(challenge)
    if(!ticket||ticket.ip!==ip||ticket.expires<Date.now()||!validBox(box)){reply(res,403);return}
    this.challenges.delete(challenge)
    if(this.exchange){reply(res,409);return}
    const item:Exchange={data:{challenge,box},delivered:false,response:res,timer:setTimeout(()=>this.finish(408),timeout)}
    this.exchange=item
    res.once('close',()=>{if(this.exchange===item)this.finish(408)})
    this.pump()
  }
  private finish(status:number,box?:string){
    const pending=this.exchange
    if(!pending)return
    this.exchange=undefined
    clearTimeout(pending.timer)
    reply(pending.response,status,box?{box}:{})
  }
  private answer(data:unknown){
    if(!this.waiter)return
    clearTimeout(this.waiter.timer)
    reply(this.waiter.response,200,data)
    this.waiter=undefined
  }
  private pump(){
    if(this.waiter&&this.exchange&&!this.exchange.delivered){
      this.exchange.delivered=true
      this.answer(this.exchange.data)
    }
  }
  async handle(path:string,req:IncomingMessage,res:ServerResponse){
    const body=await readBody(req,path==='reply'?MAX_FRAME+512:2048)
    if(path==='addresses'){reply(res,200,{addresses:this.addresses().map(({host,name})=>({host,name}))});return}
    if(path==='direct-open'){
      check(body.confirm===true&&validRadio(body.radio),'请先确认开启无线直连')
      check(!this.opening&&!this.remote&&!this.radio,'此入口已有窗口在接收，请先停止')
      const opened=this.start('',body.radio)
      const generation=this.generation
      res.once('close',()=>{if(!res.writableEnded&&generation===this.generation)void this.stop()})
      reply(res,200,await opened);return
    }
    if(path==='open'){
      check(body.confirm===true,'请先确认开启局域网接收')
      reply(res,200,await this.start(body.host));return
    }
    if(!this.lease||this.lease!==body.lease){reply(res,403,{error:'本次接收已关闭，请重新开启'});return}
    if(path==='stop'){await this.stop();reply(res,200);return}
    this.heartbeat()
    if(path==='wait'){
      this.answer({})
      this.waiter={response:res,timer:setTimeout(()=>this.answer({}),8000)}
      res.once('close',()=>{if(this.waiter?.response===res)this.answer({})})
      this.pump();return
    }
    if(path==='reply'&&this.exchange&&this.exchange.data.challenge===body.challenge){
      if(!validBox(body.box))this.finish(403)
      else this.finish(200,body.box)
      reply(res,200);return
    }
    reply(res,409,{error:'本次传输已中断，可重新同步'})
  }
  async stop(reason?:string){
    ++this.generation
    clearTimeout(this.idle)
    clearTimeout(this.directTimer)
    const owner=this.radio
    this.radio=undefined
    this.radioHost=undefined
    this.lease=undefined
    this.answer({stopped:true,reason})
    this.finish(503)
    this.challenges.clear()
    const server=this.remote
    this.remote=undefined
    this.port=0
    await Promise.all([server&&shutdown(server),owner?.close(),owner&&this.onRadioClose?.()])
  }
}
