import { useSyncExternalStore } from 'react'
import { check } from '../shared/model.ts'
import { checkSeen,covers,deltaFor,isDevice,merge,sameCut } from '../local/merge.ts'
import type { Choices,Collision,Delta } from '../local/merge.ts'
import { display,newSecret,normalize,seal,unseal } from '../local/boxes.ts'
import { readLocal,saveLocal,disconnect } from '../local/storage.ts'
import type { Profile } from '../local/storage.ts'
import { contact } from '../local/transport.ts'
import { radioFor } from '../local/direct.ts'
import type { Radio } from '../local/direct.ts'
import { connectRadio } from '../local/wifi.ts'
import type { Connection } from '../local/wifi.ts'
import { inviteLifetime,encodeInvite,decodeInvite } from '../local/invite.ts'
import type { Download,Invite } from '../local/invite.ts'
import type { Join,Pull,Push,Result,Exchange } from '../local/transport.ts'
import { phone,personal } from './mode.ts'
import { client,problem } from './client.ts'

interface Address {name:string;host:string}
interface Status {
  active:boolean
  working:boolean
  host:string
  direct:boolean
  directHost:string
  manualDirect?:boolean
  pendingPair?:boolean
  starting?:boolean
  manualOffer?:boolean
  connecting?:boolean
  radio?:Radio
  code?:string
  invite?:Invite
  resume:boolean
  paired:boolean
  addresses:Address[]
  conflicts:Collision[]
  error?:string
  message?:string
}
interface Session {lease:string;direct:boolean;complete?:boolean;host:string;secret:string;peer?:string;paired:boolean;expires:number;invite?:Invite}
interface Incoming {reason?:string;challenge?:string;box?:string;stopped?:boolean}
interface Plan {direct:boolean;manual:boolean;exchange?:Exchange;source:Profile;remote:Delta;host:string;secret:string}

async function desktop<T>(action:string,data:unknown={},keepalive=false,cancel?:AbortSignal):Promise<T>{
  check(!phone,'此功能仅限电脑使用')
  let response:Response
  const limit=AbortSignal.timeout(action==='direct-open'?21000:18000)
  try{
    response=await fetch('/link/'+action,{method:'POST',headers:{'content-type':'application/json','x-mybill-desktop':'1'},
      body:JSON.stringify(data),cache:'no-store',keepalive,redirect:'error',signal:cancel?AbortSignal.any([limit,cancel]):limit})
  }catch{
    if(cancel?.aborted)throw Error('已取消开启直连')
    throw Error('电脑本地连接未启动，仍可独立使用账本。请重新运行启动程序。')}
  const value=await response.json()
  check(response.ok,value.error??'本地连接无法使用')
  return value
}

export const openDownload=(host:string)=>desktop<Download>('install',{host,confirm:true})
export const closeDownload=(lease:string)=>desktop('end-install',{lease},true)

class LocalLink {
  private connection?:Connection
  private opening?:AbortController
  private state:Status={direct:false,directHost:'',active:false,working:false,host:'',resume:false,paired:false,addresses:[],conflicts:[]}
  private observers=new Set<()=>void>()
  private session?:Session
  private plan?:Plan
  private busy=false
  private started=false
  private expiry?:ReturnType<typeof setTimeout>
  subscribe=(cb:()=>void)=>{this.observers.add(cb);return ()=>{this.observers.delete(cb)}}
  get=()=>this.state
  private set(s:Partial<Status>){
    this.state={...this.state,...s}
    this.observers.forEach(cb=>cb())
  }
  private async task(fn:()=>Promise<void>){
    if(this.busy)return
    this.busy=true
    this.set({working:true,error:undefined,message:undefined})
    try{await fn()}catch(e){this.set({error:problem(e)})}
    finally{
      if(!this.plan)this.release()
      this.busy=false
      this.set({working:false,connecting:false})
    }
  }
  async init(){
    if(this.started||!personal)return
    this.started=true
    try{
      const {link}=await readLocal()
      this.set({paired:!!link,host:link?.host??'',resume:!!link?.resume,directHost:link?.directHost??'',
        pendingPair:!!link?.viaDirect&&!link.last,direct:!!link?.viaDirect&&(phone||!link.resume),manualDirect:!!link?.manualDirect})
      if(!phone){
        window.addEventListener('pagehide',()=>void this.stop(true))
        if(link?.resume&&link.host)await this.open(link.host,true)
      }
    }catch(e){this.set({error:problem(e)})}
  }
  async addresses(){
    if(phone||this.session||this.state.direct)return
    try{
      const {addresses}=await desktop<{addresses:Address[]}>('addresses')
      if(this.session||this.state.direct)return
      this.set({addresses,host:addresses.some(a=>a.host===this.state.host)?this.state.host:addresses[0]?.host??'',error:undefined})
    }catch(e){this.set({error:problem(e)})}
  }
  async select(direct:boolean){
    if(this.busy||this.plan||direct===this.state.direct)return
    await this.task(async()=>{
      if(this.session)await this.stop()
      this.set({direct,error:undefined,message:undefined,manualOffer:false})
    })
  }
  async open(host:string,resume:boolean,direct=false){
    return this.task(async()=>{
      check(!this.session&&(direct||host),'请选择当前网络的电脑地址')
      const {link}=await readLocal()
      const secret=link?.secret??newSecret()
      const token=link?undefined:newSecret()
      const radio=direct?await radioFor(token??secret,!link):undefined
      if(direct){this.opening=new AbortController();this.set({starting:true})}
      let lease:string
      try{
        const opened=await desktop<{lease:string;host:string}>(direct?'direct-open':'open',
          direct?{radio,confirm:true}:{host,confirm:true},false,this.opening?.signal)
        lease=opened.lease
        host=opened.host
        if(this.opening?.signal.aborted){
          await desktop('stop',{lease},true).catch(()=>{})
          throw Error('已取消开启直连')
        }
      }finally{this.opening=undefined;this.set({starting:false})}
      const expires=Date.now()+inviteLifetime
      const invite:Invite|undefined=token?{host,expires,token,direct:direct?true:undefined}:undefined
      const session:Session={lease,host,secret,peer:link?.peer,paired:!!link,expires,invite,direct}
      this.session=session
      try{
        if(link&&!direct)await saveLocal(p=>{
          check(p.link?.peer===link.peer&&p.link.secret===link.secret,'设备已更换')
          p.link={...p.link,host,resume,viaDirect:false}
        })
        this.set({active:true,...(direct?{directHost:host}:{host,resume}),direct,radio,
          code:link?undefined:display(secret),invite,paired:!!link})
        if(!link||direct)this.expiry=setTimeout(()=>{
          if(this.session===session)void this.stop().then(()=>this.set({error:direct?'直连已到期，请重新开启':'配对码已过期，请重新开启接收'}))
        },inviteLifetime)
        void this.poll(session)
      }catch(e){await this.stop();throw e}
    })
  }
  cancelOpening(){this.opening?.abort()}
  async stop(unloading=false){
    this.cancelOpening()
    const session=this.session
    this.session=undefined
    clearTimeout(this.expiry)
    this.set({active:false,code:undefined,invite:undefined,radio:undefined})
    if(session)await desktop('stop',{lease:session.lease},unloading).catch(()=>{})
  }
  private release(){
    this.connection?.close()
    this.connection=undefined
  }
  cancelConnect(){if(this.state.connecting)this.release()}
  async forget(){
    return this.task(async()=>{
      await this.stop()
      await disconnect()
      this.plan=undefined
      await client.refresh(true)
      this.set({paired:false,pendingPair:false,directHost:'',manualDirect:false,manualOffer:false,host:phone?'':this.state.addresses[0]?.host??'',resume:false,conflicts:[],message:'已解除此设备的配对。两端账目均保留。'})
    })
  }
  private async answer(s:Session,request:Join|Pull|Push,invited:boolean):Promise<Result>{
    check(isDevice(request.from)&&(!s.peer||s.peer===request.from),'设备不匹配')
    const local=await readLocal()
    const from=local.book.device
    const to=request.from
    check(this.session===s&&(!request.to||request.to===from)&&to!==from,'同步接收已关闭或设备不匹配')
    check(!local.link||local.link.peer===to&&local.link.secret===s.secret,'配对已变更')
    check(!s.paired||!!local.link,'本次配对已在其他窗口解除')
    check(!!local.link||Date.now()<s.expires,'配对码已到期')
    // A QR invitation can claim the device credential once for a single
    // phone. It never authorizes reading rows, posting changes, or later sync.
    if(request.action==='pair'){
      check(invited&&s.invite&&!s.paired&&!local.link&&Date.now()<s.expires,'配对二维码已失效')
      s.peer=to
      return {from,to,credential:s.secret}
    }
    check(!invited,'请通过配对流程连接')
    if(request.action==='pull'){
      checkSeen(request.seen)
      s.peer=to
      return {from,to,delta:deltaFor(local.book,request.seen)}
    }
    check(request.action==='push'&&s.peer===to&&request.to===from&&request.delta.device===to,'请先核对两端版本')
    checkSeen(request.expected)
    checkSeen(request.delta.seen)
    check(covers(request.delta.seen,request.expected),'手机还未确认电脑变更')
    const result=await saveLocal(p=>{
      check(this.session===s&&p.book.device===from&&p.link?.peer===local.link?.peer,'配对已改变，请重新同步')
      check(sameCut(p.book.seen,request.expected),'电脑端刚有新记录，请再点一次同步')
      const incoming=merge(p.book,request.delta)
      check(!incoming.conflicts.length,'电脑端有新的冲突，请重新核对')
      p.book=incoming.book
      const previous=p.link
      p.link={peer:to,secret:s.secret,host:s.direct?previous?.host??'':s.host,
        directHost:s.direct?s.host:previous?.directHost,viaDirect:s.direct,
        acknowledged:{...p.book.seen},last:Date.now(),resume:s.direct?previous?.resume:this.state.resume}
      return {received:incoming.received,confirmed:p.book.seen}
    })
    s.paired=true
    s.complete=true
    s.invite=undefined
    clearTimeout(this.expiry)
    this.set({paired:true,code:undefined,invite:undefined,error:undefined,message:'已与手机同步，收到 '+result.received+' 笔变更'})
    await client.refresh(true)
    return {from,to,confirmed:result.confirmed}
  }
  private async poll(s:Session){
    while(this.session===s){
      try{
        const input=await desktop<Incoming>('wait',{lease:s.lease})
        if(this.session!==s)return
        if(input.stopped)throw Error(input.reason??'接收已停止')
        if(!input.box||!input.challenge)continue
        const {box,challenge}=input
        let response:string|undefined
        try{
          let key=s.secret,invited=false
          let req:Join|Pull|Push
          try{req=await unseal<Join|Pull|Push>(key,challenge,'phone',box)}
          catch{
            check(s.invite&&!s.paired&&Date.now()<s.expires,'配对二维码已失效')
            key=s.invite.token
            invited=true
            req=await unseal<Join>(key,challenge,'phone',box)
          }
          let answer:Result
          try{answer=await this.answer(s,req,invited)}
          catch(e){
            answer={from:(await readLocal()).book.device,to:req.from,error:problem(e)}
          }
          response=await seal(key,challenge,'computer',answer)
        }catch{this.set({error:'已拒绝未通过验证的连接'})}
        if(s!==this.session)return
        await desktop('reply',{lease:s.lease,challenge,box:response})
        if(s.direct&&s.complete){
          // Allow the encrypted receipt to leave the socket before releasing Wi-Fi.
          this.expiry=setTimeout(()=>{if(this.session===s)void this.stop()},1800)
          return
        }
      }catch(e){
        if(this.session===s){
          await this.stop()
          this.set({error:problem(e)})
        }
        return
      }
    }
  }
  cancel(){
    this.release()
    this.plan=undefined
    this.set({conflicts:[],message:'已取消，本次未合并账目',error:undefined})
  }
  async sync(host:string,code:string,invite?:Invite,mode:'lan'|'auto'|'manual'='lan'){
    return this.task(async()=>{
      check(phone,'请在安卓端发起同步')
      check(!this.plan,'请先完成本次核对')
      const direct=mode!=='lan',manual=mode==='manual'
      this.set({conflicts:[],direct,manualOffer:false})
      const source=await readLocal()
      const from=source.book.device
      let secret:string,peer=source.link?.peer
      const ticket=invite?decodeInvite(encodeInvite(invite)):undefined
      // If the initial push never reached the computer, a fresh invitation
      // may repair only this incomplete pairing and only with that same peer.
      const retry=direct&&source.link?.viaDirect&&!source.link.last&&!source.link.acknowledged
      check(!ticket||(!source.link||retry)&&!!ticket.direct===direct,'请使用所选连接方式对应的配对码')
      let exchange:Exchange|undefined
      if(mode==='auto'){
        const key=ticket?.token??source.link?.secret
        check(key,'请先扫描无线直连配对码')
        const target=await radioFor(key,!!ticket)
        this.set({connecting:true})
        try{
          const connection=connectRadio(target,ticket?.host??source.link?.directHost??'',reason=>{
            if(this.connection!==connection)return
            this.connection=undefined
            this.plan=undefined
            this.set({conflicts:[],error:reason,manualOffer:false})
          })
          this.connection=connection
          host=await connection.ready
          exchange=connection.exchange
        }catch(e){this.set({manualOffer:problem(e)!=='已取消连接。'});throw e}
        finally{this.set({connecting:false})}
      }
      if(ticket){
        check(ticket.host===host,'电脑地址已变化，请重新扫码')
        check(ticket.expires>Date.now(),'配对二维码已过期，请重试')
        const handshake=await contact(host,ticket.token,{action:'pair',from},exchange)
        check(handshake.credential&&handshake.credential!==ticket.token,'未收到新设备的配对凭据')
        check(!peer||peer===handshake.from,'请扫描原电脑的直连配对码')
        secret=normalize(handshake.credential)
        peer=handshake.from
      }else secret=source.link?.secret??normalize(code)
      const answer=await contact(host,secret,{action:'pull',from,to:peer,seen:source.book.seen},exchange)
      check(answer.delta&&answer.delta.device===answer.from,'电脑响应不完整，请重试')
      const plan={source,secret,host,remote:answer.delta,direct,manual,exchange}
      await this.finish(plan,{})
    })
  }
  quick(){
    if(!this.state.direct)return this.sync(this.state.host,'')
    return this.sync('','',undefined,'auto')
  }
  resolve(choices:Choices){
    return this.task(async()=>{
      const plan=this.plan
      check(plan,'已取消本次核对')
      try{await this.finish(plan,choices)}
      catch(e){this.plan=undefined;this.set({conflicts:[]});throw e}
    })
  }
  private async finish(plan:Plan,choices:Choices){
    const {source,host,secret,remote,direct,manual,exchange}=plan
    check(!exchange||this.connection?.connected(),'直连已断开，请重新核对')
    const prepared=(()=>{
      try{return merge(source.book,remote,choices)}
      catch(e){
        if(problem(e).includes('退款'))throw Error(problem(e)+'。本次未合并，请在两端核对原消费和退款后重试。')
        throw e
      }
    })()
    if(prepared.conflicts.length){
      this.plan=plan
      this.set({conflicts:prepared.conflicts})
      return
    }
    this.plan=undefined
    this.set({conflicts:[]})
    const peer=remote.device
    // Commit the received changes before sending a confirmation. A lost
    // response never advances the acknowledged cursor or discards local work.
    await saveLocal(p=>{
      check(p.book.device===source.book.device&&p.book.info.revision===source.book.info.revision&&
        p.link?.peer===source.link?.peer&&p.link?.secret===source.link?.secret,'本机刚有变更，请重新同步')
      p.book=prepared.book
      p.link={...p.link,host:direct?p.link?.host??'':host,secret,peer,
        directHost:direct?host:p.link?.directHost,viaDirect:direct,manualDirect:manual}
    })
    await client.refresh(true)
    this.set({paired:true,...(direct?{directHost:host}:{host}),direct,manualDirect:manual,pendingPair:direct&&!source.link?.last})
    const delta=deltaFor(prepared.book,remote.seen)
    try{
      const response=await contact(host,secret,{action:'push',from:prepared.book.device,to:peer,expected:remote.seen,delta},exchange)
      check(response.confirmed,'电脑回执不完整')
      checkSeen(response.confirmed)
      check(sameCut(response.confirmed,prepared.book.seen),'双方版本尚未一致')
      await saveLocal(p=>{
        check(p.link?.peer===peer&&p.link.secret===secret,'已解除配对')
        p.link.acknowledged=response.confirmed
        p.link.last=Date.now()
      })
    }catch(e){throw Error('本机已保存，电脑尚未确认。'+problem(e)+'。请再次同步。')}
    await client.refresh(true)
    this.set({pendingPair:false,manualOffer:false,message:'同步完成，收到 '+prepared.received+' 笔，发送 '+delta.rows.length+' 笔'})
  }
}
export const link=new LocalLink()
export const useLink=()=>useSyncExternalStore(link.subscribe,link.get)
