import { useSyncExternalStore } from 'react'
import { Issue, check, yuan } from '../shared/model.ts'
import type { State, Book, Draft, AddResult, Pending } from '../shared/model.ts'
import { pendingFor, storePrep, savePending, clearPending, readPrep } from './storage.ts'

import { personal,phone } from './mode.ts'
import { access, readLocal, saveLocal, unsent } from '../local/storage.ts'
import { digestDraft,runCommand,submit,viewOf } from '../local/ledger.ts'
import type { LocalCommand } from '../local/ledger.ts'

export const problem=(e:unknown)=>e instanceof Error?e.message:'操作未完成，请重试'
export const activeKey='qinghe-profile'
export async function call<T>(name:string,body:unknown={},book=''):Promise<T> {
  try{
    const response=await fetch('/api/'+name,{
      method:'POST',headers:{'content-type':'application/json','x-bill-local':'simulation','x-bill-book':book},
      body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(name.startsWith('vault')||name==='restore'?45000:9000)
    })
    const result=await response.json()
    if(!response.ok)throw new Issue(result.error||'未完成操作',result.code)
    return result
  }catch(e){
    if(e instanceof Issue)throw e
    throw new Issue('未连接到本机服务，联网后重试','offline')
  }
}
export interface Snapshot {
  loading:boolean
  connected:boolean
  prepared:boolean
  sw:boolean
  book?:State
  queue:Pending[]
  signIn?:string
  syncing:boolean
  storageError?:string
  notice?:string
  recentSync?:number
  pendingChanges?:number
  paired?:boolean
}
const init:Snapshot={loading:true,connected:false,queue:[],prepared:false,sw:false,syncing:false}
class Client {
  value=init
  listeners=new Set<()=>void>()
  current=''
  generation=0
  job?:Promise<void>
  private timeout=0
  private booted=false
  get=()=>this.value
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  set(p:Partial<Snapshot>){
    this.value={...this.value,...p}
    this.listeners.forEach(f=>f())
  }
  notice=(msg:string)=>{
    window.clearTimeout(this.timeout)
    this.set({notice:msg})
    this.timeout=window.setTimeout(()=>this.set({notice:undefined}),3800)
  }
  async init() {
    if(this.booted)return
    this.booted=true
    window.addEventListener('online',()=>void this.refresh())
    window.addEventListener('offline',()=>this.set({connected:false}))
    window.addEventListener('focus',()=>void this.refresh())
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void this.refresh()})
    window.addEventListener('storage',ev=>{ if(ev.key===activeKey&&ev.newValue!==this.current)location.reload() })
    window.setInterval(()=>{if(document.visibilityState==='visible'&&navigator.onLine)void this.refresh()},4000)
    if('serviceWorker' in navigator){
      navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
        .then(()=>navigator.serviceWorker.ready).then(()=>this.set({sw:true})).catch(()=>this.set({sw:false}))
    }
    try{
      const stored=localStorage.getItem(activeKey)
      if(stored===null) await this.login('demo')
      else if(stored) await this.enter(stored)
      else this.set({signIn:'选择本机测试账本',loading:false})
    }catch(e){
      this.set({loading:false,signIn:problem(e)})
    }
  }
  private async enter(id:string) {
    this.current=id
    this.generation++
    this.job=undefined
    this.set({...init,sw:this.value.sw,book:undefined,signIn:undefined,storageError:undefined,recentSync:undefined,notice:undefined})
    try{
      const [meta,queue]=await Promise.all([readPrep(id),pendingFor(id)])
      if(meta)this.set({book:{book:meta.book,configVersion:meta.configVersion,catalog:meta.catalog,revision:0,entries:[],proposals:[],full:false,agent:false,backup:{}},queue,prepared:true})
      else this.set({queue})
    }catch(e){this.set({storageError:problem(e)})}
    await this.refresh()
    this.set({loading:false,...(!this.value.book&&!this.value.signIn?{signIn:'首次使用需要连接本机服务'}:{})})
  }
  async login(id:string){
    await call('login',{book:id})
    localStorage.setItem(activeKey,id)
    await this.enter(id)
  }
  async logout(){
    await this.api('logout')
    this.generation++
    this.current=''
    this.job=undefined
    localStorage.setItem(activeKey,'')
    this.set({book:undefined,queue:[],prepared:false,connected:false,notice:undefined,signIn:'选择本机测试账本'})
  }
  async api<T>(name:string,body:unknown={}):Promise<T>{
    const gen=this.generation
    try{
      const result=await call<T>(name,body,this.current)
      check(gen===this.generation,'已切换账本','session')
      return result
    }catch(e){
      if(gen===this.generation&&e instanceof Issue) {
        if(e.code==='offline')this.set({connected:false})
        if(e.code==='session'){
          this.current=''
          this.generation++
          this.job=undefined
          this.set({signIn:e.message,connected:false,book:undefined,queue:[],loading:false,syncing:false})
        }
      }
      throw e
    }
  }
  async mutate<T>(name:string,body:unknown={}){
    check(this.value.connected&&navigator.onLine,'当前离线，仅可新增收支')
    const result=await this.api<T>(name,body)
    await this.refresh(true)
    return result
  }
  private async read(gen:number){
    const prior=this.value.book
    const delta=await this.api<State & {unchanged?:boolean}>('sync',{since:prior?.revision??0})
    if(this.generation!==gen)return
    if(delta.unchanged){
      if(!this.value.connected)this.set({connected:true,recentSync:Date.now()})
      return
    }
    let entries=delta.entries
    if(!delta.full&&prior) {
      const byId=new Map(prior.entries.map(e=>[e.id,e]))
      delta.entries.forEach(e=>byId.set(e.id,e))
      entries=[...byId.values()]
    }
    if(!prior?.revision||prior.configVersion!==delta.configVersion||!this.value.prepared){
      try {
        await storePrep({book:delta.book,catalog:delta.catalog,configVersion:delta.configVersion,updated:Date.now()})
        if(this.generation!==gen)return
        this.set({prepared:true,storageError:undefined})
      } catch(e){this.set({prepared:false,storageError:problem(e)})}
    }
    this.set({book:{...delta,entries},connected:true,recentSync:Date.now()})
  }
  private async queueFor(gen:number){
    const queue=await pendingFor(this.current)
    if(this.generation!==gen)return []
    if(this.value.storageError&&this.value.prepared)this.set({storageError:undefined})
    if(JSON.stringify(queue)!==JSON.stringify(this.value.queue))this.set({queue})
    return queue
  }
  private async process(gen:number){
    if(!navigator.onLine){this.set({connected:false});return}
    try {
      await this.read(gen)
      if(this.generation!==gen)return
      const queue=await this.queueFor(gen)
      let sent=0
      for(const p of queue){
        if(p.status!=='queued'||this.generation!==gen)continue
        this.set({syncing:true})
        try{
          const result=await this.api<AddResult>('add',{op:p.id,draft:p.draft,allowSimilar:p.allowSimilar})
          if(result.conflicts)await savePending({...p,conflicts:result.conflicts,status:'review'})
          else {
            await clearPending(p)
            sent++
            if(result.retired)this.notice('原记录已删除，本次重试没有重新入账')
          }
        }catch(e){
          if(e instanceof Issue&&['invalid','conflict','missing'].includes(e.code))await savePending({...p,status:'blocked',error:e.message})
          else throw e
        }
      }
      if(sent>0&&this.generation===gen)await this.read(gen)
      if(queue.length>0&&this.generation===gen)await this.queueFor(gen)
    } catch(e) {
      if(this.generation!==gen)return
      if(e instanceof Issue&&e.code==='storage')this.set({storageError:e.message})
      else this.set({connected:false})
    }finally{
      if(this.generation===gen&&this.value.syncing)this.set({syncing:false})
    }
  }
  async refresh(force=false):Promise<void>{
    if(!this.current)return
    const gen=this.generation
    if(this.job){
      await this.job
      if(!force||this.generation!==gen)return
      if(this.job)return this.job
    }
    this.job=this.process(gen).finally(()=>{if(this.generation===gen)this.job=undefined})
    return this.job
  }
  async enqueue(draft:Draft,op:string,amend?:Pending){
    const gen=this.generation
    const book=this.current
    check(book&&this.value.book?.book.id===book,'请先进入测试账本')
    check(!amend||amend.book===book,'只能处理本账本的待传记录')
    check(draft.kind!=='refund'||this.value.connected,'登记退款需要连接本机服务')
    const p:Pending={id:op,at:amend?.at??Date.now(),book,draft,status:'queued'}
    try{await savePending(p)}catch(e){throw new Issue('尚未保存。'+problem(e),'storage')}
    await this.queueFor(gen)
    if(this.generation===gen)await this.refresh(true)
    if(gen!==this.generation)return p
    const pending=this.value.queue.find(item=>item.id===op)
    this.notice(pending?pending.status==='review'?'发现相似账目，请在同步中心核对':pending.status==='blocked'?'需要核对后再提交':'已存本机，待同步':yuan(draft.cents)+' 已记入'+this.value.book?.book.label)
    return pending
  }
  async resolve(p:Pending,match?:string) {
    check(p.book===this.current,'请先进入原账本')
    if(match){
      await this.api('add',{op:p.id,draft:p.draft,matches:match})
      await clearPending(p)
    } else await savePending({...p,status:'queued',allowSimilar:true,conflicts:undefined})
    await this.queueFor(this.generation)
    await this.refresh(true)
  }
  async discard(p:Pending) {
    check(p.book===this.current&&p.status!=='queued','该记录可能已提交，请先联网核对')
    await clearPending(p)
    await this.queueFor(this.generation)
  }
}

// Both installed endpoints execute the same local transactions. No request,
// including a read, depends on navigator.onLine or a running peer.
class DeviceClient extends Client {
  private started=false
  private readId=0
  private channel?:BroadcastChannel
  override async init(){
    if(this.started)return
    this.started=true
    if(!phone&&'serviceWorker' in navigator){
      navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
        .then(()=>navigator.serviceWorker.ready).then(()=>this.set({sw:true})).catch(()=>this.set({sw:false}))
    }
    if(phone)this.set({sw:true})
    if(typeof BroadcastChannel!=='undefined'){
      this.channel=new BroadcastChannel('mybill-device-changes')
      this.channel.onmessage=()=>void this.refresh()
    }
    window.addEventListener('focus',()=>void this.refresh())
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void this.refresh()})
    await this.refresh()
  }
  override async refresh(changed=false){
    const request=++this.readId
    try{
      const p=await readLocal()
      if(request!==this.readId)return
      const s=p.book
      this.current=s.info.id
      const prior=this.value.book
      this.set({book:prior&&prior.revision===s.info.revision?prior:viewOf(s),queue:s.review,
        prepared:true,connected:true,loading:false,signIn:undefined,storageError:undefined,
        recentSync:p.link?.last,pendingChanges:unsent(p),paired:!!p.link})
    }catch(e){
      const msg=problem(e)
      this.set({loading:false,storageError:msg,signIn:this.value.book?undefined:msg})
    }finally{
      if(changed)this.channel?.postMessage('changed')
    }
  }
  override async api<T>(name:string,body:unknown={}):Promise<T>{
    const write=['edit','delete','undo','catalog','discard'].includes(name)
    return access(p=>runCommand(p.book,name,body as LocalCommand,Date.now()) as T,write)
  }
  override async mutate<T>(name:string,body:unknown={}){
    try{return await this.api<T>(name,body)}
    finally{await this.refresh(true)}
  }
  private async post(draft:Draft,op:string,opts:{allowSimilar?:boolean;matches?:string}={}){
    const hash=await digestDraft(draft)
    const result=await saveLocal(p=>submit(p.book,{op,draft,...opts},hash,Date.now()))
    await this.refresh(true)
    return result
  }
  override async enqueue(draft:Draft,op:string,amend?:Pending){
    check(!amend||amend.book===this.current,'待核对的记录不属于本机账本')
    const outcome=await this.post(draft,op)
    if(outcome.conflicts?.length){
      this.notice('发现相似账目，请核对是否同一笔')
      return this.value.queue.find(r=>r.id===op)
    }
    this.notice(outcome.retired?'此笔已删除，未重复入账':yuan(draft.cents)+' 已保存到本机')
    return undefined
  }
  override async resolve(p:Pending,match?:string){
    check(p.book===this.current,'核对项已失效')
    await this.post(p.draft,p.id,match?{matches:match}:{allowSimilar:true})
    this.notice(match?'已合并为同一笔':'已另记一笔')
  }
  override async discard(p:Pending){
    check(p.book===this.current,'核对项已失效')
    await this.mutate('discard',{id:p.id})
  }
}
export const client:Client=personal?new DeviceClient():new Client()
export const useClient=()=>useSyncExternalStore(client.subscribe,client.get)
export const books=()=>call<Book[]>('books')
