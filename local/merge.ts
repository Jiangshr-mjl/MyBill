import { cleanCatalog } from '../shared/catalog.ts'
import { check,rootId,visible } from '../shared/model.ts'
import type { Catalog,Entry,History } from '../shared/model.ts'
import { parseSnapshot } from '../shared/archive.ts'
import { allEntries,expire,historyOf,known,tick,journal } from './ledger.ts'
import type { RecordLine, Replica, Seen, Stamp } from './ledger.ts'

// A clock advances only for a change made by that device. Wall-clock time
// never selects a winner. One successful exchange acknowledges the entire cut.
export interface Delta {
  format:1;device:string;seen:Seen
  settings?:{stamp:Stamp;value:Catalog}
  rows:RecordLine[]
}
export type Choice='mine'|'theirs'|'both'
export type Choices=Record<string,Choice>
export type Collision={key:string;kind:'edit'|'similar'|'settings';mine?:Entry;theirs?:Entry;mineLabel?:string;theirLabel?:string;differentNote?:boolean}
export type Outcome={book:Replica;conflicts:Collision[];received:number}

export const isDevice=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)
export function checkSeen(seen:Seen){
  check(seen&&typeof seen==='object'&&!Array.isArray(seen)&&Object.keys(seen).length<=128&&
    Object.entries(seen).every(([d,v])=>isDevice(d)&&Number.isSafeInteger(v)&&v>=0),'同步版本无效')
}
export const covers=(mine:Seen,theirs:Seen)=>Object.entries(theirs).every(([k,v])=>(mine[k]??0)>=v)
export const sameCut=(a:Seen,b:Seen)=>covers(a,b)&&covers(b,a)
export function deltaFor(book:Replica,peer:Seen):Delta{
  checkSeen(peer)
  check((peer[book.device]??0)<=book.seen[book.device],'本机资料比已同步版本旧，请核对原设备')
  const settings=book.settings&&!known(peer,book.settings)?{stamp:book.settings,value:book.info.catalog}:undefined
  return {format:1,device:book.device,seen:{...book.seen},settings,
    rows:[...book.rows.values()].filter(row=>!known(peer,row.stamp))}
}

function appendMissing<T extends {id:string}>(a:T[],b:T[]){
  const ids=new Set(a.map(x=>x.id))
  return [...a,...b.filter(x=>!ids.has(x.id))]
}
function catalogUnion(first:Catalog,second:Catalog) {
  const union={...first,accounts:appendMissing(first.accounts,second.accounts),
    tags:appendMissing(first.tags,second.tags),categories:appendMissing(first.categories,second.categories)}
  try{return cleanCatalog(union)}
  catch{throw Error('两端设置无法合并。请核对同名分类、标签或账户，在一端改名后重试。')}
}
function label(c:Catalog){
  const account=c.accounts.find(a=>a.id===c.defaultAccount)?.name??'未指定'
  return c.timeZone+' · 默认账户 '+account+' · '+c.categories.length+' 个分类 · '+c.tags.length+' 个标签'
}
function changeKey(v:Stamp){return v.device+'-'+v.seq}
function summary(row:RecordLine){return row.value?visible(row.value):undefined}
function resolveEdit(book:Replica,a:RecordLine,b:RecordLine,pick:Choice,now:number){
  const kept=pick==='mine'?a:b
  const history=appendMissing(a.history,b.history)
  for(const row of [a,b]){
    if(row.value)history.unshift({id:crypto.randomUUID(),at:now,actor:'manual',action:'edit',before:row.value})
  }
  const version=1+Math.max(a.value?.version??0,b.value?.version??0)
  const value=kept.value?{...kept.value,version,updated:now}:null
  book.rows.set(a.id,{id:a.id,born:a.born,value,history:value?history:[],stamp:tick(book)})
}
const signature=(e:Entry,c:Catalog)=>[e.kind,e.date,e.cents,rootId(c,e.category)].join('/')
const candidate=(r:RecordLine)=>r.value&&!r.value.deleted&&(r.value.kind==='expense'||r.value.kind==='income')
function assertStamp(stamp:Stamp,seen:Seen){
  check(stamp&&isDevice(stamp.device)&&Number.isSafeInteger(stamp.seq)&&stamp.seq>0&&known(seen,stamp),'变更标识无效')
}
function settingsChoice(book:Replica,remote:Delta,picks:Choices,conflicts:Collision[]){
  const incoming=remote.settings
  if(!incoming)return
  assertStamp(incoming.stamp,remote.seen)
  if(known(book.seen,incoming.stamp))return
  const catalog=cleanCatalog(incoming.value)
  if(book.settings&&!known(remote.seen,book.settings)){
    const key='settings-'+changeKey(book.settings)+'-'+changeKey(incoming.stamp)
    const pick=picks[key]
    if(pick!=='mine'&&pick!=='theirs'){
      conflicts.push({key,kind:'settings',mineLabel:label(book.info.catalog),theirLabel:label(catalog)})
      return
    }
    const a=book.info.catalog
    book.info.catalog=pick==='mine'?catalogUnion(a,catalog):catalogUnion(catalog,a)
    book.settings=tick(book)
  }else{
    book.info.catalog=cleanCatalog(catalog,book.info.catalog)
    book.settings=incoming.stamp
  }
  book.info.configVersion++
}

// Pure preview. Nothing is published while a conflict is unresolved, validation
// fails, or the receiving device has changed since the synchronization started.
export function merge(source:Replica,remote:Delta,picks:Choices={},now=Date.now()):Outcome{
  check(remote?.format===1&&isDevice(remote.device)&&remote.device!==source.device&&Array.isArray(remote.rows),'同步数据来源有误')
  checkSeen(remote.seen)
  check(remote.seen[remote.device]!==undefined&&(remote.seen[source.device]??0)<=source.seen[source.device],'设备版本不一致，请检查原账本')
  const book=structuredClone(source)
  const conflicts:Collision[]=[]
  let received=0
  settingsChoice(book,remote,picks,conflicts)
  const unique=new Set<string>()
  const newcomers:RecordLine[]=[]
  for(const other of remote.rows){
    check(other&&isDevice(other.id)&&!unique.has(other.id)&&
      (other.value===null||other.value?.id===other.id)&&Array.isArray(other.history)&&
      other.history.every((h:History)=>h.before?.id===other.id),'变更记录重复或不完整')
    unique.add(other.id)
    assertStamp(other.born,remote.seen)
    assertStamp(other.stamp,remote.seen)
    if(known(source.seen,other.stamp))continue
    const mine=book.rows.get(other.id)
    if(mine)check(changeKey(mine.born)===changeKey(other.born),'两笔不同账目使用了同一编号')
    if(mine&&!known(remote.seen,mine.stamp)){
      const key='row-'+changeKey(mine.stamp)+'-'+changeKey(other.stamp)
      const pick=picks[key]
      if(pick!=='mine'&&pick!=='theirs'){
        conflicts.push({key,kind:'edit',mine:summary(mine),theirs:summary(other),differentNote:mine.value?.note!==other.value?.note})
        continue
      }
      resolveEdit(book,mine,other,pick,now)
    }else{
      const row=structuredClone(other)
      if(row.value===null)row.history=[]
      book.rows.set(row.id,row)
      if(!mine&&candidate(row)&&!known(source.seen,row.born))newcomers.push(row)
    }
    received++
  }
  const bySignature=new Map<string,RecordLine[]>()
  for(const row of source.rows.values()){
    if(!candidate(row)||known(remote.seen,row.born)||unique.has(row.id))continue
    const key=signature(row.value!,book.info.catalog)
    const list=bySignature.get(key)??[]
    list.push(row)
    bySignature.set(key,list)
  }
  // Include the imported amounts before a duplicate decision moves either
  // record to the trash. parseSnapshot below verifies the final exact total.
  book.info.grossCents=allEntries(book).reduce((sum,e)=>sum+(e.deleted?0:e.cents),0)
  for(const other of newcomers){
    const mine=bySignature.get(signature(other.value!,book.info.catalog))?.shift()
    if(!mine)continue
    const key='same-'+changeKey(mine.stamp)+'-'+changeKey(other.stamp)
    const decision=picks[key]
    if(decision==='both')continue
    if(decision==='mine'||decision==='theirs'){
      const discard=decision==='mine'?other:mine
      journal(book,now).remove(book.info.id,{id:discard.id,version:discard.value!.version})
    }else conflicts.push({key,kind:'similar',mine:summary(mine),theirs:summary(other),differentNote:mine.value?.note!==other.value?.note})
  }
  if(conflicts.length)return {book:source,conflicts,received:0}
  for(const [k,v] of Object.entries(remote.seen))book.seen[k]=Math.max(book.seen[k]??0,v)
  book.nextCleanup=0
  expire(book,now)
  const validated=parseSnapshot({format:'bill-test',version:1,currency:'CNY',captured:now,revision:book.info.revision,
    catalog:book.info.catalog,entries:allEntries(book),history:historyOf(book),receipts:[]})
  const timelines=new Map<string,History[]>()
  for(const h of validated.history){
    const list=timelines.get(h.before.id)??[]
    list.push(h)
    timelines.set(h.before.id,list)
  }
  for(const e of validated.entries){
    const row=book.rows.get(e.id)!
    row.value=e
    row.history=timelines.get(e.id)??[]
  }
  book.info.catalog=validated.catalog
  book.info.grossCents=validated.entries.reduce((n,e)=>n+(e.deleted?0:e.cents),0)
  return {book,conflicts,received}
}
