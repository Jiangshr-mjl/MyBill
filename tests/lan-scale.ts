import { strict as assert } from 'node:assert'
import { addDays } from '../shared/model.ts'
import type { Complete } from '../shared/model.ts'
import { allEntries, createReplica, getEntry, journal,tick } from '../local/ledger.ts'
import { deltaFor, merge } from '../local/merge.ts'
import type { Delta } from '../local/merge.ts'
import { newSecret, seal, unseal } from '../local/boxes.ts'
import { aggregate,rowsFor } from '../shared/report.ts'

const count=50_000
const computer=createReplica(),mobile=createReplica()
const now=Date.now(),secret=newSecret()
let first=''
for(let i=0;i<count;i++){
  const cents=1000+i%100
  const id=crypto.randomUUID()
  const value:Complete={id,cents,title:'演练收支 '+i,date:addDays('2016-01-01',i%3652),kind:'expense',
    account:'card',category:'meal',tags:['work'],note:'虚构备注',version:1,source:'manual',created:now+i,updated:now+i,deleted:null}
  const stamp=tick(computer)
  computer.rows.set(id,{id,value,born:stamp,stamp,history:[]})
  computer.info.revision++
  computer.info.grossCents!+=cents
  if(!i)first=id
}
const start=performance.now()
const challenge=crypto.randomUUID()
const packet=deltaFor(computer,mobile.seen)
const packed=await seal(secret,challenge,'computer',packet)
const read=await unseal<Delta>(secret,challenge,'computer',packed)
const synced=merge(mobile,read)
assert.equal(synced.received,count)
assert.equal(synced.conflicts.length,0)
assert.equal(synced.book.rows.size,count)
const original=aggregate(rowsFor(allEntries(synced.book),synced.book.info.catalog,'cash'))
assert.equal(original.expense,52_475_000)
assert.equal(synced.book.info.grossCents,original.expense)
const duration=performance.now()-start
const empty=deltaFor(synced.book,computer.seen)
assert.equal(empty.rows.length,0)
const previous=getEntry(synced.book,first)
journal(synced.book,now+count).edit(synced.book.info.id,previous,{...previous,cents:previous.cents+1})
const added=deltaFor(synced.book,computer.seen)
assert.equal(added.rows.length,1)
const second=crypto.randomUUID()
const delta=await seal(secret,second,'phone',added)
const end=merge(computer,await unseal<Delta>(secret,second,'phone',delta))
assert.equal(end.received,1)
assert.equal(end.book.info.grossCents,original.expense+1)
assert.equal(getEntry(end.book,first).cents,1001)
assert.equal(deltaFor(end.book,synced.book.seen).rows.length,0)
console.log('PASS 50,000 synthetic rows (in-memory devices), encrypted round trip and an exact 1-cent incremental update')
console.log(JSON.stringify({count,fullBytes:packed.length,deltaBytes:delta.length,repeatRows:empty.rows.length,firstMs:Math.round(duration),
  peakMiB:Math.round(process.resourceUsage().maxRSS/1024),initialCents:original.expense,updatedCents:end.book.info.grossCents}))
