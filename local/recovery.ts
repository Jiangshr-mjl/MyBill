import { check,plain,rootId } from '../shared/model.ts'
import type { Catalog,Complete } from '../shared/model.ts'
import { inventory,parseSnapshot } from '../shared/archive.ts'
import { cleanCatalog } from '../shared/catalog.ts'
import { allEntries,expire,historyOf,known,tick } from './ledger.ts'
import type { RecordLine,Replica,Stamp } from './ledger.ts'
import { checkSeen } from './merge.ts'
import type { Recovered } from './snapshot.ts'

const sameStamp=(a:Stamp,b:Stamp)=>a.device===b.device&&a.seq===b.seq
const content=(e:Complete)=>JSON.stringify({...plain(e),note:e.note,deleted:!!e.deleted})
const same=(a?:Complete|null,b?:Complete|null)=>!a||!b?!a&&!b:content(a)===content(b)
const signature=(e:Complete,c:Catalog)=>[e.kind,e.date,e.cents,rootId(c,e.category)].join('/')
function extra<T extends {id:string}>(first:T[],second:T[]){
  const present=new Set(first.map(x=>x.id))
  return [...first,...second.filter(x=>!present.has(x.id))]
}
function combined(first:Catalog,second:Catalog){
  return {...first,accounts:extra(first.accounts,second.accounts),tags:extra(first.tags,second.tags),
    categories:extra(first.categories,second.categories)}
}
const equals=(a:Catalog,b:Catalog)=>JSON.stringify(cleanCatalog(a))===JSON.stringify(cleanCatalog(b))
export type ChoiceLine={id:string;reason:'deleted'|'different'|'similar';backup:Complete;current?:Complete}
export interface Selection{ids:Set<string>;settings:boolean}
export const emptySelection=():Selection=>({ids:new Set(),settings:false})
export const ledgerTotals=(book:Replica)=>inventory(allEntries(book),historyOf(book),[...book.receipts.values()])
export function compareBooks(base:Replica,image:Recovered){
  const other=image.book
  const fresh=!base.rows.size&&!base.settings&&!base.review.length&&!base.receipts.size&&
    Object.values(base.seen).every(v=>v===0)
  check((other.seen[base.device]??0)<=base.seen[base.device],'副本含本机更高的版本，请在空白设备核对，当前账本已保留')
  const existing=new Map<string,Complete>()
  for(const row of base.rows.values())if(row.value&&!row.value.deleted)existing.set(signature(row.value,base.info.catalog),row.value)
  const choices:ChoiceLine[]=[]
  let additions=0,kept=0,trash=0
  for(const row of other.rows.values()){
    const prior=base.rows.get(row.id),e=row.value
    check(!prior||sameStamp(prior.born,row.born),'发现不同来源的相同编号，请在空白设备核对')
    if(!e||e.deleted){if(!prior)trash++;continue}
    const current=prior?.value
    if(!prior){
      const similar=existing.get(signature(e,other.info.catalog))
      if(similar)choices.push({id:row.id,reason:'similar',backup:e,current:similar})
      else additions++
    }else if(!current||current.deleted)choices.push({id:row.id,reason:'deleted',backup:e,current:current??undefined})
    else if(!same(current,e))choices.push({id:row.id,reason:'different',backup:e,current})
    else kept++
  }
  const pending=other.review.filter(q=>!base.receipts.has(q.id)&&!base.review.some(p=>p.id===q.id)).length
  const settings=!fresh&&!equals(base.info.catalog,other.info.catalog)
  return {fresh,choices,additions,trash,kept,pending,settings,base:ledgerTotals(base),backup:ledgerTotals(other)}
}
export type Comparison=ReturnType<typeof compareBooks>
function alive(book:Replica,now:number){
  const rows=allEntries(book),history=historyOf(book)
  parseSnapshot({format:'bill-test',version:1,currency:'CNY',captured:now,revision:book.info.revision,
    catalog:book.info.catalog,entries:rows,history,receipts:[...book.receipts.values()]})
  book.info.grossCents=rows.reduce((sum,e)=>sum+(e.deleted?0:e.cents),0)
}
function update(book:Replica,prior:RecordLine,row:RecordLine,now:number){
  const before=prior.value,e=row.value!
  const history=extra(prior.history,row.history)
  if(before)history.unshift({id:crypto.randomUUID(),at:now,action:'restore',actor:'manual',before})
  const version=Math.max(e.version,before?.version??0)+1
  check(Number.isSafeInteger(version),'账目版本超出范围')
  book.rows.set(row.id,{id:row.id,born:prior.born,stamp:tick(book),
    value:{...e,version,deleted:null,updated:now},history})
}
export const stale='预览后本机已有变化，请重新预览'
export function assertPreview(book:Replica,base:Replica,image:Recovered,now:number){
  check(book.device===base.device&&book.info.revision===base.info.revision&&
    book.nextCleanup>now&&image.book.nextCleanup>now,stale)
}
// Recovery is an explicit local transaction. A fresh device keeps its identity
// but learns the original clock so an old peer can send any later changes.
// On an existing device no backup deletion is applied to a live local row.
export function recover(base:Replica,image:Recovered,selection:Selection,now=Date.now()){
  assertPreview(base,base,image,now)
  const other=image.book
  const plan=compareBooks(base,image)
  const optional=new Set(plan.choices.map(c=>c.id))
  check([...selection.ids].every(id=>optional.has(id))&&(!selection.settings||plan.settings),'恢复选择已经过期')
  const next=structuredClone(base)
  const restoreSettings=plan.fresh||selection.settings
  const selected=(id:string)=>!optional.has(id)||selection.ids.has(id)
  const missing=[...other.rows.values()].filter(row=>!base.rows.has(row.id)&&selected(row.id))
  // A device clock is a contiguous prefix. Never mark an unselected change as
  // observed just because a later row from that device was in the file.
  const ceiling={...other.seen}
  const hold=(s:Stamp)=>{if(!known(base.seen,s))ceiling[s.device]=Math.min(ceiling[s.device],s.seq-1)}
  if(!plan.fresh){
    for(const row of other.rows.values()){
      const prior=base.rows.get(row.id)
      if(!prior&&!selected(row.id))hold(row.born)
      if(prior&&!same(prior.value,row.value)&&(!row.value||row.value.deleted||!selection.ids.has(row.id)))hold(row.stamp)
    }
  }
  const learn=(s:Stamp)=>{
    if(known(next.seen,s))return
    check(s.seq<=ceiling[s.device],'副本中有相互关联的未同步变更，请先核对同一设备的记录或在空白设备恢复')
    next.seen[s.device]=s.seq
  }
  if(plan.fresh){
    next.seen={...other.seen,[base.device]:0}
    next.settings=other.settings
    next.info.catalog=other.info.catalog
    next.info.configVersion=other.info.configVersion
  }else if(missing.length||selection.ids.size||plan.pending||restoreSettings){
    const current=base.info.catalog,backup=other.info.catalog
    const c=cleanCatalog(restoreSettings?combined(backup,current):combined(current,backup),current)
    // Catalogs are merged as a whole. The selected side supplies the default
    // account and time zone, and both sides retain missing referenced items.
    // Record a fresh decision if we have not seen the other catalog yet.
    const unseen=other.settings&&!known(base.seen,other.settings)
    if(!equals(current,c)||unseen&&!equals(current,backup)){
      next.info.catalog=c
      next.info.configVersion++
      next.settings=tick(next)
    }
    if(other.settings&&other.settings.seq<=ceiling[other.settings.device])learn(other.settings)
  }
  for(const row of missing){
    learn(row.born)
    const copy=structuredClone(row)
    if(row.stamp.seq<=ceiling[row.stamp.device])learn(row.stamp)
    else copy.stamp=tick(next)
    next.rows.set(copy.id,copy)
  }
  checkSeen(next.seen)
  for(const id of selection.ids){
    const prior=base.rows.get(id)
    if(prior)update(next,prior,other.rows.get(id)!,now)
  }
  const pendingIds=new Set(next.review.map(q=>q.id))
  for(const receipt of other.receipts.values()){
    if(!next.rows.has(receipt.target)||pendingIds.has(receipt.op))continue
    const prior=next.receipts.get(receipt.op)
    check(!prior||prior.hash===receipt.hash&&prior.target===receipt.target,'提交记录冲突，已停止恢复')
    next.receipts.set(receipt.op,receipt)
  }
  for(const item of other.review){
    if(pendingIds.has(item.id)||next.receipts.has(item.id))continue
    next.review.push({...item,book:base.info.id,conflicts:item.conflicts?.filter(e=>next.rows.has(e.id))})
  }
  const changed=missing.length>0||selection.ids.size>0||next.info.configVersion!==base.info.configVersion||
    next.receipts.size!==base.receipts.size||next.review.length!==base.review.length||!equals(base.info.catalog,next.info.catalog)
  if(!changed)return {book:base,changed:false,total:plan.base}
  next.nextCleanup=0
  expire(next,now)
  alive(next,now)
  return {book:next,changed:true,total:ledgerTotals(next)}
}
