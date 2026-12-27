import { useSyncExternalStore } from 'react'
import { check,today,Issue } from '../shared/model.ts'
import { readLocal,saveLocal,vaultRecord } from '../local/storage.ts'
import { daily,due,settingsChanged,protectBeforeRestore } from '../local/daily.ts'
import type { Configuration } from '../local/daily.ts'
import { checkRecoveryKey,makeRecoveryKey } from '../local/backup-crypto.ts'
import { allowFolder,pickFolder,releaseFolder,saveAs,pickFile,readCopy } from '../local/backup-files.ts'
import type { Saved } from '../local/backup-files.ts'
import { saveImage,openImage } from '../local/snapshot.ts'
import type { Recovered } from '../local/snapshot.ts'
import { compareBooks,recover,assertPreview } from '../local/recovery.ts'
import type { Replica } from '../local/ledger.ts'
import { client,problem } from './client.ts'
import { link } from './link.ts'
import { phone,personal } from './mode.ts'

type View={ready:boolean;busy:boolean;config?:Configuration;warning?:string}
let view:View={ready:false,busy:false}
const subscribers=new Set<()=>void>()
function update(next:Partial<View>){
  view={...view,...next}
  subscribers.forEach(fn=>fn())
}
function subscribe(fn:()=>void){subscribers.add(fn);return ()=>{subscribers.delete(fn)}}
export const useVault=()=>useSyncExternalStore(subscribe,()=>view)
let channel:BroadcastChannel|undefined
let epoch=0
async function reload(){
  const id=++epoch
  try{
    const config=await vaultRecord<Configuration>()
    if(id===epoch)update({ready:true,config,warning:undefined})
  }catch{if(id===epoch)update({ready:false,warning:'备份设置读取失败，请重新打开 MyBill'})}
}
function ensureSame(a?:Configuration,b?:Configuration){
  check(a?.generation===b?.generation,settingsChanged)
}
async function change(prior:Configuration|undefined,next:Configuration|undefined){
  const value=await vaultRecord<Configuration>(stored=>{
    ensureSame(stored,prior)
    return next&&{...next,generation:crypto.randomUUID()}
  })
  ++epoch
  update({config:value,warning:undefined})
  channel?.postMessage('backup-changed')
  return value
}
const commit=async(c:Configuration,patch:Partial<Configuration>)=>(await change(c,{...c,...patch}))!
async function locked<T>(task:()=>Promise<T>):Promise<T>{
  check(!view.busy,'正在处理备份，请稍后重试')
  update({busy:true})
  try{
    if(navigator.locks)return await navigator.locks.request('mybill-backup-v1',{mode:'exclusive'},task)
    return await task()
  }finally{update({busy:false})}
}
export async function makeKey(){
  const key=await makeRecoveryKey()
  return key
}
export const writeKey=(key:Awaited<ReturnType<typeof makeKey>>)=>saveAs('key','MyBill-Recovery-'+key.keyId+'.key',
  async()=>key.text,phone,view.config?.folder)
export async function activate(expected?:string){
  const prior=view.config
  check(view.ready&&!prior,'已启用密钥，若要更换请先停用原密钥')
  const pub=await checkRecoveryKey(await pickFile('key',phone),expected)
  await locked(()=>change(prior,{...pub,generation:'',copies:[]}))
}
export async function exportCopy(){
  const cfg=view.config
  check(cfg,'请先验证恢复密钥')
  const name='MyBill-Export-'+today(client.get().book!.catalog.timeZone)+'-'+crypto.randomUUID().slice(0,8)+'.billbak'
  await saveAs('backup',name,async()=>{
    ensureSame(await vaultRecord<Configuration>(),cfg)
    return saveImage((await readLocal()).book,cfg)
  },phone)
}
export async function startDaily(){
  const cfg=view.config
  check(cfg&&!cfg.folder,'请先停用之前的文件夹')
  const folder=await pickFolder(phone,cfg.keyId)
  try{
    await locked(()=>commit(cfg,{folder,folderId:crypto.randomUUID(),copies:[],error:undefined,failedAt:undefined,paused:false,cleanup:false}))
  }catch(e){await releaseFolder(folder).catch(()=>{});throw e}
  await backupNow(true)
}
export async function setPaused(paused:boolean){
  const cfg=view.config
  check(cfg?.folder,'请先选择文件夹')
  await locked(()=>commit(cfg,{paused,error:undefined,failedAt:undefined}))
  if(!paused)await backupNow(true)
}
export async function disconnect(removeKey:boolean){
  const cfg=view.config
  check(cfg,'未启用备份')
  await locked(async()=>{
    ensureSame(await vaultRecord<Configuration>(),cfg)
    if(cfg.folder)await releaseFolder(cfg.folder)
    await change(cfg,removeKey?undefined:{generation:'',keyId:cfg.keyId,publicKey:cfg.publicKey,copies:[]})
  })
}
export async function retry(){
  if(view.config?.folder)await allowFolder(view.config.folder)
  await backupNow(true)
}
export async function backupNow(force=false){
  return locked(async()=>{
    const cfg=await vaultRecord<Configuration>()
    if(!force&&(!cfg?.folder||cfg.paused))return
    if(force)ensureSame(cfg,view.config)
    check(cfg?.folder&&!cfg.paused,'请先启用自动备份')
    const p=await readLocal()
    await daily(p.book,cfg,commit,force)
  })
}
let scheduled:ReturnType<typeof setTimeout>|undefined
function consider(immediate=false){
  if(!view.ready||document.hidden||scheduled)return
  const state=client.get().book
  if(!view.config?.folder||!state||!due(view.config,today(state.catalog.timeZone),state.revision,Date.now()))return
  scheduled=setTimeout(()=>{
    scheduled=undefined
    if(view.busy||document.hidden||window.myBillFileResult)return
    void backupNow().catch(e=>{
      if(!view.config?.error)update({warning:e instanceof Issue?e.message:'备份未完成，请重新打开备份设置'})
    }).finally(()=>consider())
  },immediate?400:1800)
}
export async function startVault(){
  if(!personal)return
  if(typeof BroadcastChannel!=='undefined'){
    channel=new BroadcastChannel('mybill-backup-changes')
    channel.onmessage=()=>void reload().then(()=>consider())
  }
  client.subscribe(()=>consider())
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void reload().then(()=>consider(true))})
  window.addEventListener('focus',()=>void reload().then(()=>consider(true)))
  window.setInterval(()=>consider(true),60000)
  await reload()
  consider(true)
}
export async function openCopy(item?:Saved){
  if(!item)return pickFile('backup',phone)
  const c=view.config
  check(c?.folder&&[...c.copies,c.beforeRestore].some(s=>s?.name===item.name&&s.sha===item.sha),'当前副本列表已变化，请重新选择')
  return readCopy(c.folder,item)
}
export const inspectCopy=async(data:string)=>{
  const image=await openImage(data,await pickFile('key',phone))
  const base=(await readLocal()).book
  return {base,image,plan:compareBooks(base,image)}
}
export type Preview=Awaited<ReturnType<typeof inspectCopy>>
export function project(base:Replica,image:Recovered,ids:Set<string>,settings:boolean){
  try{return {result:recover(base,image,{ids,settings})}}
  catch(e){return {error:problem(e)}}
}
export async function applyRecovery(preview:Preview,next:Replica,protection?:string){
  const idle=()=>{
    const connection=link.get()
    check(!connection.working&&!connection.conflicts.length&&!connection.starting,
      '请先完成或取消正在进行的同步，再恢复副本')
  }
  idle()
  await locked(async()=>{
    const cfg=await vaultRecord<Configuration>()
    const active=cfg?.folder&&!cfg.paused&&!preview.plan.fresh
    check((active?cfg.folderId:undefined)===protection,'备份设置发生变化，请重新核对')
    if(active){
      const p=await readLocal()
      assertPreview(p.book,preview.base,preview.image,Date.now())
      try{await protectBeforeRestore(p.book,cfg,commit)}
      catch{throw new Issue('未能保存恢复前副本，本机账本未变。请检查文件夹后重试。')}
    }
    await saveLocal(p=>{
      idle()
      const now=Date.now()
      assertPreview(p.book,preview.base,preview.image,now)
      check(next.nextCleanup>now&&next.device===p.book.device&&next.info.revision>p.book.info.revision,'请重新预览')
      p.book=next
    })
    await client.refresh(true)
  })
  consider()
}
