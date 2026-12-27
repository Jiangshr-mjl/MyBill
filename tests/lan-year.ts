import assert from 'node:assert/strict'
import { DAY } from '../shared/model.ts'
import type { Draft } from '../shared/model.ts'
import { aggregate,rowsFor } from '../shared/report.ts'
import { allEntries,createReplica,expire,getEntry,journal,submit,digestDraft } from '../local/ledger.ts'
import type { Replica } from '../local/ledger.ts'
import { deltaFor,merge,sameCut } from '../local/merge.ts'
import type { Choices } from '../local/merge.ts'

// The reference model holds just a signed amount for each live ID. It never
// consumes merged values, balance reports, version vectors or cleanup results.
const start=Date.UTC(2025,0,1,4)
let phone=createReplica(),pc=createReplica()
let posts=0,syncs=0,erased=0,retries=0,interruptions=0,differences=0,similar=0
const expected=new Map<string,number>(),pending:string[]=[]
const referenceBalance=()=>[...expected.values()].reduce((sum,x)=>sum+x,0)
async function add(book:Replica,day:number,amount:number,actor:string,t:number) {
  const op=crypto.randomUUID(),income=amount>0
  const draft:Draft={date:new Date(t).toISOString().slice(0,10),kind:income?'income':'expense',title:actor+day,
    category:income?'salary':'meal',tags:[],account:income?'card':'wechat',cents:Math.abs(amount),note:'虚构'}
  const hash=await digestDraft(draft)
  const result=submit(book,{draft,op},hash,t)
  assert.ok(result.entry)
  posts++
  if(day%13===0){
    assert.ok(submit(book,{draft,op},hash,t).repeated)
    retries++
  }
  expected.set(result.entry.id,amount)
  return result.entry.id
}
function change(book:Replica,id:string,cents:number,t:number){
  const prior=getEntry(book,id)
  journal(book,t).edit(book.info.id,prior,{...prior,cents})
}
function exchange(t:number,interrupted=false){
  const incoming=JSON.parse(JSON.stringify(deltaFor(pc,phone.seen)))
  const first=merge(phone,incoming,{},t)
  if(first.conflicts.length){
    const choices:Choices={}
    for(const c of first.conflicts){
      assert.ok(c.kind==='similar'||c.kind==='edit')
      if(c.kind==='similar'){similar++;choices[c.key]='both'}
      else{differences++;choices[c.key]='mine'}
    }
    const second=merge(phone,incoming,choices,t)
    assert.equal(second.conflicts.length,0)
    phone=second.book
  }else phone=first.book
  // Simulate losing the connection after the pull has committed locally.
  if(interrupted){interruptions++;return}
  const sent=JSON.parse(JSON.stringify(deltaFor(phone,pc.seen)))
  const result=merge(pc,sent,{},t)
  assert.equal(result.conflicts.length,0)
  pc=result.book
  assert.ok(sameCut(pc.seen,phone.seen))
  assert.equal(deltaFor(phone,pc.seen).rows.length,0)
  assert.equal(deltaFor(pc,phone.seen).rows.length,0)
  const ref=referenceBalance()
  for(const book of [pc,phone]){
    const rows=allEntries(book).filter(e=>!e.deleted)
    assert.equal(rows.length,expected.size)
    for(const r of rows)assert.equal(expected.get(r.id),r.cents*(r.kind==='expense'?-1:1))
    assert.equal(aggregate(rowsFor(rows,book.info.catalog,'cash')).balance,ref)
    assert.equal(book.rows.size,posts)
  }
  syncs++
}
const anchor=await add(pc,-1,-330,'固定记录',start-DAY)
exchange(start-DAY)
for(let day=0;day<365;day++){
  const t=start+day*DAY
  for(const book of [phone,pc])expire(book,t)
  const charge=-(11+day*13)
  const one=await add(phone,day,charge,'虚构甲',t)
  await add(pc,day,day%17===0?charge:18001-day,'虚构乙',t)
  if(day%9===1)pending.push(one)
  if(day%6===0&&pending.length){
    const id=pending.shift()!
    journal(phone,t+1).remove(phone.info.id,getEntry(phone,id))
    expected.delete(id)
    erased++
  }
  if(day%23===0){
    change(phone,anchor,330+day+1,t+2)
    change(pc,anchor,330+day+2,t+2)
    expected.set(anchor,-(330+day+1))
  }
  if(day>=75&&day<122)continue
  if(day%7===2)continue
  if(day%11===0)exchange(t+3,true)
  exchange(t+4)
}
// Recheck after even the last deletion has passed the recovery period.
exchange(start+400*DAY)
for(const b of [phone,pc]){
  assert.equal([...b.rows.values()].filter(v=>v.value===null).length,erased)
  assert.equal([...b.rows.values()].flatMap(v=>v.history).length,0)
}
const report={syntheticDays:365,consecutiveOfflineDays:47,posts,syncs,active:expected.size,balanceCents:referenceBalance(),
  tombstones:erased,retries,interruptions,concurrentReviews:differences,similarReviews:similar}
assert.deepEqual(report,{syntheticDays:365,consecutiveOfflineDays:47,posts:731,syncs:275,active:691,balanceCents:5284486,
  tombstones:40,retries:58,interruptions:25,concurrentReviews:15,similarReviews:22})
console.log('PASS 365 天虚构账本，逐笔核对两端和独立计算结果',JSON.stringify(report))
