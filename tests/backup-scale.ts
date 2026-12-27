import assert from 'node:assert/strict'
import { createReplica,getEntry,tick,journal } from '../local/ledger.ts'
import type { Complete } from '../shared/model.ts'
import { addDays } from '../shared/model.ts'
import { makeRecoveryKey,checkRecoveryKey } from '../local/backup-crypto.ts'
import { saveImage,openImage } from '../local/snapshot.ts'
import { emptySelection,recover } from '../local/recovery.ts'
import { deltaFor,merge } from '../local/merge.ts'

// The large input is synthetic. No book, key or output is read from disk.
const origin=createReplica(),target=createReplica(),now=Date.now(),count=50_000
const key=await makeRecoveryKey(),pub=await checkRecoveryKey(key.text)
let total=0
const hash='ab'.repeat(32)
for(let i=0;i<count;i++){
  const id=crypto.randomUUID(),op=crypto.randomUUID(),stamp=tick(origin)
  const value:Complete={id,date:addDays('2016-01-01',i%3653),cents:300+i%100,category:'meal',title:'合成数据 '+i,
    note:'测试隐私',account:i%2?'card':'cash',tags:['family','trip'],version:1,source:'manual',kind:'expense',
    created:now-2000,updated:now-2000,deleted:null}
  total+=value.cents
  origin.rows.set(id,{id,value,stamp,born:stamp,history:[]})
  origin.info.revision++
  origin.receipts.set(op,{op,hash,target:id})
}
origin.info.grossCents=total
const start=performance.now()
const encrypted=await saveImage(origin,pub,now)
const saved=performance.now()
const data=await openImage(encrypted,key.text,now)
const result=recover(target,data,emptySelection(),now+1)
const end=performance.now()
assert.equal(result.total.items,count)
assert.equal(result.total.expense,total)
assert.equal(result.total.submissions,count)
assert.equal(result.book.device,target.device)
assert.equal(deltaFor(result.book,origin.seen).rows.length,0)
for(const [id,row] of origin.rows){
  assert.deepEqual(result.book.rows.get(id),row)
}
const first=getEntry(result.book,origin.rows.keys().next().value!)
journal(result.book,now+2).edit(result.book.info.id,first,{...first,cents:first.cents+1})
const diff=deltaFor(result.book,origin.seen)
assert.equal(diff.rows.length,1)
const synced=merge(origin,diff,{},now+3)
assert.equal(synced.book.info.grossCents,total+1)
assert.equal(deltaFor(synced.book,result.book.seen).rows.length,0)
console.log('PASS 50,000 rows and receipts survive a full encrypted backup and restore with all IDs, followed by a 1-cent edit and an empty sync')
console.log(JSON.stringify({count,total,bytes:encrypted.length,writeMs:Math.round(saved-start),restoreMs:Math.round(end-saved),peakMiB:Math.round(process.resourceUsage().maxRSS/1024)}))
