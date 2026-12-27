import { check,Issue,today } from '../shared/model.ts'
import { fingerprint } from './backup-crypto.ts'
import type { PublicPart } from './backup-crypto.ts'
import { writeCopy,retireCopy,fileProblem } from './backup-files.ts'
import type { Saved,Folder } from './backup-files.ts'
import type { Replica } from './ledger.ts'
import { saveImage } from './snapshot.ts'

export interface Configuration extends PublicPart{
  generation:string
  folder?:Folder
  folderId?:string
  copies:Saved[]
  beforeRestore?:Saved
  error?:string
  failedAt?:number
  cleanup?:boolean
  paused?:boolean
}
export const due=(cfg:Configuration|undefined,day:string,revision:number,now:number)=>{
  if(!cfg?.folder||cfg.paused)return false
  if(cfg.error&&cfg.failedAt&&now>=cfg.failedAt&&now-cfg.failedAt<300000)return false
  const current=cfg.copies[0]
  return !current||current.day!==day||current.revision!==revision||!!cfg.error
}
export function roll(copies:Saved[],newest:Saved){
  const keep=[newest],old:Saved[]=[]
  for(const copy of copies){
    if(copy.day===newest.day||keep.length>=30)old.push(copy)
    else keep.push(copy)
  }
  return {keep,old}
}
export const settingsChanged='备份设置已在其他窗口变更，请重试'
export type Commit=(expected:Configuration,change:Partial<Configuration>)=>Promise<Configuration>
const storage={write:writeCopy,retire:retireCopy}
async function persist(book:Replica,cfg:Configuration,commit:Commit,prior:boolean,now:number,io:typeof storage){
  const folder=cfg.folder
  check(folder&&!cfg.paused,'请先开启自动备份')
  const day=today(book.info.catalog.timeZone,now)
  const name='MyBill-'+day+'-'+crypto.randomUUID().replaceAll('-','')+'.billbak'
  let item:Saved
  try{
    const data=await saveImage(book,cfg,now)
    item={name,day,sha:await fingerprint(data),size:data.length,at:now,revision:book.info.revision}
    await io.write(folder,item,data)
  }catch(e){
    const msg=e instanceof Issue?e.message:fileProblem(e).message
    await commit(cfg,{error:msg,failedAt:now})
    throw new Issue(msg)
  }
  const {keep,old}=prior?{keep:cfg.copies,old:cfg.beforeRestore?[cfg.beforeRestore]:[]}:roll(cfg.copies,item)
  // The new index must be durable before any older verified file is retired.
  // A failed commit can leave an extra file but never consumes the old one.
  let saved=await commit(cfg,{...(prior?{beforeRestore:item}:{copies:keep}),error:undefined,failedAt:undefined})
  let cleanup=false
  for(const prior of old){
    try{await io.retire(folder,prior)}catch{cleanup=true}
  }
  if(cleanup&&!saved.cleanup)saved=await commit(saved,{cleanup:true})
  return saved
}
export async function daily(book:Replica,cfg:Configuration,commit:Commit,force=false,now=Date.now(),io=storage){
  check(cfg.folder&&!cfg.paused,'请先开启自动备份')
  if(!force&&!due(cfg,today(book.info.catalog.timeZone,now),book.info.revision,now))return cfg
  return persist(book,cfg,commit,false,now,io)
}
export async function protectBeforeRestore(book:Replica,cfg:Configuration,commit:Commit,now=Date.now(),io=storage){
  return persist(book,cfg,commit,true,now,io)
}
