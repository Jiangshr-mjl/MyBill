import { check, RETAIN, plain, validId, visible } from '../shared/model.ts'
import type { Catalog, Complete, Draft, History, Pending, State } from '../shared/model.ts'
import { initialCatalog } from '../shared/catalog.ts'
import { Postings, nextGross } from '../shared/postings.ts'
import type { PostingStore, Submission } from '../shared/postings.ts'
import type { BookInfo } from '../server/database.ts'
import type { Receipt } from '../shared/archive.ts'

export type Seen=Record<string,number>
export type Stamp={device:string;seq:number}
export type RecordLine={id:string;born:Stamp;stamp:Stamp;value:Complete|null;history:History[]}
export interface Replica {
  format:'mybill-local-1'
  device:string
  info:BookInfo
  seen:Seen
  settings?:Stamp
  rows:Map<string,RecordLine>
  receipts:Map<string,Receipt>
  review:Pending[]
  nextCleanup:number
}
export function createReplica():Replica{
  const device=crypto.randomUUID()
  return {format:'mybill-local-1',device,seen:{[device]:0},rows:new Map(),receipts:new Map(),review:[],
    nextCleanup:Number.MAX_SAFE_INTEGER,
    info:{id:'local-'+device,label:'我的账本',revision:1,minRevision:1,configVersion:1,grossCents:0,
      catalog:initialCatalog(),agent:false,backup:{}}}
}
export function tick(book:Replica):Stamp{
  const seq=book.seen[book.device]+1
  check(Number.isSafeInteger(seq),'本机版本超出范围')
  book.seen[book.device]=seq
  return {device:book.device,seq}
}
export const known=(seen:Seen,stamp:Stamp)=>(seen[stamp.device]??0)>=stamp.seq
export function expire(book:Replica,now:number){
  if(now<book.nextCleanup)return false
  book.nextCleanup=Number.MAX_SAFE_INTEGER
  for(const row of book.rows.values()){
    // Keep a small deletion marker after erasing the financial details. A peer
    // that was powered off for months must never resurrect a removed entry.
    if(row.value?.deleted&&row.value.deleted<=now-RETAIN){
      row.value=null
      row.history=[]
    }
    if(row.value?.deleted)book.nextCleanup=Math.min(book.nextCleanup,row.value.deleted+RETAIN)
    row.history=row.history.filter(h=>h.at>now-RETAIN)
    for(const h of row.history)book.nextCleanup=Math.min(book.nextCleanup,h.at+RETAIN)
  }
  book.info.revision++
  return true
}
export const allEntries=(book:Replica)=>Array.from(book.rows.values(),r=>r.value).filter((e):e is Complete=>!!e)
export const historyOf=(book:Replica,id?:string)=>{
  const list=id?[...(book.rows.get(id)?.history??[])]:[...book.rows.values()].flatMap(r=>r.history)
  return list.sort((a,b)=>b.at-a.at)
}
export const viewOf=(book:Replica):State=>({
  book:{id:book.info.id,label:book.info.label},revision:book.info.revision,full:true,
  configVersion:book.info.configVersion,catalog:book.info.catalog,entries:allEntries(book).map(visible),
  agent:false,proposals:[],backup:{}
})
export async function digestDraft(draft:Draft){
  const data=JSON.stringify({...plain(draft),note:draft.note??''})
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))
  return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')
}
export function getEntry(book:Replica,id:string){
  const e=book.rows.get(id)?.value
  check(e,'账目不存在或已过保留期','missing')
  return e
}

// The caller holds a single read/write IndexedDB transaction while the rules
// update amounts, history, change stamps, duplicate decisions and receipts.
function store(book:Replica,now:number):PostingStore{
  const info=book.info
  return {
    now:()=>now,transaction:fn=>fn(),info:()=>info,
    bump:(_id,update)=>{
      if(update){update(info);book.settings=tick(book)}
      return ++info.revision
    },
    entry:(_id,id)=>getEntry(book,id),
    maybeEntry:(_id,id)=>book.rows.get(id)?.value??undefined,
    refunds:(_id,id)=>allEntries(book).filter(r=>r.original===id&&!r.deleted),
    candidates:(_id,date,cents)=>allEntries(book).filter(r=>r.cents===cents&&r.date===date&&!r.deleted),
    history:(_id,id)=>historyOf(book,id),
    receipt:(_id,op)=>book.receipts.get(op),
    remember:(_id,r)=>{book.receipts.set(r.op,r)},
    keep:(_id,h)=>{
      book.rows.get(h.before.id)!.history.unshift(h)
      book.nextCleanup=Math.min(book.nextCleanup,h.at+RETAIN)
    },
    write:(_id,value)=>{
      const prior=book.rows.get(value.id)
      const stamp=tick(book)
      info.grossCents=nextGross(info.grossCents!,prior?.value??undefined,value)
      book.rows.set(value.id,{id:value.id,value,stamp,born:prior?.born??stamp,history:prior?.history??[]})
      if(value.deleted)book.nextCleanup=Math.min(book.nextCleanup,value.deleted+RETAIN)
    }
  }
}
export function journal(book:Replica,now:number,hash=''){
  return new Postings(store(book,now),()=>{check(/^[0-9a-f]{64}$/.test(hash),'缺少提交摘要');return hash})
}
export function submit(book:Replica,input:Submission,hash:string,now:number){
  const result=journal(book,now,hash).add(book.info.id,input)
  const before=book.review.length
  book.review=book.review.filter(r=>r.id!==input.op)
  if(result.conflicts?.length){
    book.review.push({id:input.op,book:book.info.id,draft:input.draft,at:now,status:'review',conflicts:result.conflicts})
  }
  if(before!==book.review.length||result.conflicts?.length)book.info.revision++
  return result
}
export type LocalCommand={target:{id:string;version:number};draft:Draft;version:number;catalog:Catalog;historyId?:string;id?:string}
export function runCommand(book:Replica,name:string,b:LocalCommand,now:number) {
  const cmd=journal(book,now),id=book.info.id
  switch(name){
    case 'entry':check(validId(b.id),'未知账目');return getEntry(book,b.id)
    case 'history':return historyOf(book,b.id).map(h=>b.id?h:{...h,before:visible(h.before)})
    case 'edit':return cmd.edit(id,b.target,b.draft)
    case 'delete':return cmd.remove(id,b.target)
    case 'undo':return cmd.undo(id,b.target,b.historyId)
    case 'catalog':return cmd.configure(id,b.version,b.catalog)
    case 'discard':{
      check(book.review.some(r=>r.id===b.id),'核对项已处理')
      book.review=book.review.filter(r=>r.id!==b.id)
      book.info.revision++
      return {ok:true}
    }
    default:throw Error('此本地版本未开放该功能')
  }
}
