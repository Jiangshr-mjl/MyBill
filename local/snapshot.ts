import { inventory,parseSnapshot } from '../shared/archive.ts'
import type { Snapshot } from '../shared/archive.ts'
import { cleanDraft,initialCatalog,cleanCatalog } from '../shared/catalog.ts'
import { check,Issue,validId,visible } from '../shared/model.ts'
import type { History,Pending } from '../shared/model.ts'
import { allEntries,createReplica,expire,historyOf,known } from './ledger.ts'
import type { Replica,Stamp,Seen } from './ledger.ts'
import { checkSeen,isDevice } from './merge.ts'
import { decryptBackup,encryptBackup } from './backup-crypto.ts'
import type { PublicPart } from './backup-crypto.ts'

type Mark={id:string;born:Stamp;stamp:Stamp;retired:boolean}
type Review={id:string;at:number;draft:Pending['draft'];matches:string[]}
interface Image{
  kind:'mybill-replica-1'
  origin:string
  seen:Seen
  configVersion:number
  settings?:Stamp
  snapshot:Snapshot
  marks:Mark[]
  review:Review[]
  retired:number
  pending:number
}
export type Recovered={book:Replica;captured:number;archived:number;keyId:string}
const invalid='副本中的变更标识或清单不一致'
const stampId=(s:Stamp)=>s.device+'-'+s.seq
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0
function stamp(s:Stamp,seen:Seen){
  check(s&&isDevice(s.device)&&positive(s.seq)&&known(seen,s),invalid)
  return {device:s.device,seq:s.seq}
}
function collect(book:Replica,captured:number):Image{
  const entries=allEntries(book),history=historyOf(book),receipts=[...book.receipts.values()]
  const snapshot:Snapshot={format:'bill-test',version:2,currency:'CNY',captured,revision:book.info.revision,
    counts:inventory(entries,history,receipts),catalog:book.info.catalog,entries,history,receipts}
  const marks=Array.from(book.rows.values(),r=>({id:r.id,born:r.born,stamp:r.stamp,retired:r.value===null}))
  const review=book.review.map(r=>({id:r.id,at:r.at,draft:r.draft,matches:r.conflicts?.map(e=>e.id)??[]}))
  return {kind:'mybill-replica-1',origin:book.device,seen:book.seen,configVersion:book.info.configVersion,
    settings:book.settings,marks,snapshot,review,retired:marks.length-entries.length,pending:review.length}
}

// Rebuild from an allowlist. The container never carries permission grants,
// backup configuration, session credentials, network addresses or pairing keys.
export function readImage(raw:unknown,now=Date.now()){
  const data=raw as Image
  check(data?.kind==='mybill-replica-1'&&isDevice(data.origin)&&positive(data.configVersion)&&
    data.snapshot?.version===2&&Array.isArray(data.marks)&&Array.isArray(data.review),invalid)
  checkSeen(data.seen)
  check(data.seen[data.origin]!==undefined&&data.review.length===data.pending,invalid)
  const s=parseSnapshot(data.snapshot)
  const book=createReplica()
  book.device=data.origin
  book.info.id='local-'+data.origin
  book.info.catalog=s.catalog
  book.info.revision=s.revision
  book.info.configVersion=data.configVersion
  book.seen={...data.seen}
  const used=new Set<string>()
  if(data.settings){
    book.settings=stamp(data.settings,book.seen)
    used.add(stampId(book.settings))
  }else check(JSON.stringify(cleanCatalog(initialCatalog()))===JSON.stringify(s.catalog),invalid)
  const items=new Map(s.entries.map(e=>[e.id,e]))
  const history=new Map<string,History[]>()
  for(const h of s.history){
    const items=history.get(h.before.id)??[]
    items.push(h)
    history.set(h.before.id,items)
  }
  check(data.marks.length===data.retired+items.size&&data.retired>=0,invalid)
  let archived=0
  for(const m of data.marks){
    check(m&&isDevice(m.id)&&!book.rows.has(m.id)&&m.retired===!items.has(m.id),invalid)
    const born=stamp(m.born,book.seen),changed=stamp(m.stamp,book.seen)
    check(!used.has(stampId(born))&&!used.has(stampId(changed))&&
      (born.device!==changed.device||born.seq<=changed.seq),invalid)
    used.add(stampId(born));used.add(stampId(changed))
    const value=items.get(m.id)??null
    if(!value)archived++
    else if(!value.deleted)book.info.grossCents!+=value.cents
    book.rows.set(m.id,{id:m.id,born,stamp:changed,value,history:history.get(m.id)??[]})
  }
  check(archived===data.retired,invalid)
  for(const r of s.receipts){
    check(book.rows.has(r.target),invalid)
    book.receipts.set(r.op,r)
  }
  const pending=new Set<string>()
  for(const row of data.review){
    check(row&&validId(row.id)&&!pending.has(row.id)&&!book.receipts.has(row.id)&&positive(row.at)&&
      Array.isArray(row.matches)&&row.matches.every(id=>book.rows.has(id)),invalid)
    const draft=cleanDraft(row.draft,book.info.catalog,undefined,true)
    check(draft.kind==='expense'||draft.kind==='income',invalid)
    pending.add(row.id)
    const conflicts=row.matches.flatMap(id=>{
      const e=book.rows.get(id)?.value
      return e&&!e.deleted?[visible(e)]:[]
    })
    book.review.push({id:row.id,book:book.info.id,at:row.at,status:'review',draft,conflicts})
  }
  // A restored copy cannot lengthen the original 30-day history window.
  book.nextCleanup=0
  expire(book,now)
  return {book,captured:s.captured,archived:s.counts!.active}
}
export async function saveImage(book:Replica,pub:PublicPart,now=Date.now()){
  const image=collect(book,now)
  // Invalid source data must not replace a readable previous backup.
  readImage(image,now)
  return encryptBackup(image,pub)
}
export async function openImage(box:string,key:string,now=Date.now()):Promise<Recovered>{
  const {payload,keyId}=await decryptBackup(box,key)
  try{return {...readImage(payload,now),keyId}}
  catch(e){if(e instanceof Issue)throw e;throw new Issue('副本校验失败，未改动本机账本')}
}
