import assert from 'node:assert/strict'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID,createHash } from 'node:crypto'
import { Database } from '../server/database.ts'
import { Ledger } from '../server/ledger.ts'
import { seal } from '../server/vault.ts'
import { generateTestKey, unlock } from '../shared/unlock.ts'
import { initialCatalog } from '../shared/catalog.ts'
import { aggregate, rowsFor } from '../shared/report.ts'
import { addDays } from '../shared/model.ts'
import type { Complete, History } from '../shared/model.ts'
const catalog=initialCatalog()
catalog.tags.push({id:'wait',name:'待核'},{id:'yes',name:'已核'})
const home=mkdtempSync(join(tmpdir(),'bill-load-'))
const file=join(home,'test.sqlite')
const db=new Database(file,Date.now,false)
const clock=Date.now()
const entries:Complete[]=Array.from({length:50_000},(_,i)=>({id:randomUUID(),kind:'expense',cents:1000,source:'manual',account:'card',title:'模拟支出'+i,date:addDays('2016-01-01',i%3652),tags:['wait'],note:'虚构',category:'meal',version:1,created:clock,updated:clock,deleted:null}))
const receipts=entries.map(e=>({target:e.id,op:randomUUID(),hash:createHash('sha256').update(JSON.stringify(e)).digest('hex')}))
const history:History[]=entries.slice(0,2500).map(e=>{
  const before={...e,title:'虚构旧记录'}
  e.version++
  return {id:randomUUID(),at:clock,action:'edit',actor:'manual',before}
})
const {id}=db.restore({format:'bill-test',version:1,revision:1,currency:'CNY',captured:clock,catalog,entries,history,receipts})
const {publicKey,secret}=await generateTestKey()
const one=db.snapshot(id)
const end=entries.at(-1)!
new Ledger(db).edit(id,end,{...end,cents:1200,tags:['yes']})
let size=0
for(const [snap,expected,tag] of [[one,50000000,'wait'],[db.snapshot(id),50000200,'yes']] as const){
  const start=performance.now()
  const cpu=process.cpuUsage()
  const enc=seal(snap,publicKey)
  const encrypted=performance.now()
  const used=process.cpuUsage(cpu)
  size=Buffer.byteLength(JSON.stringify(enc))
  const copy=new Database(':memory:',Date.now,false)
  const target=copy.restore(await unlock(enc,secret))
  const rows=copy.entries(target.id)
  assert.equal(rows.length,50000)
  assert.equal(copy.history(target.id).length,snap.history.length)
  assert.equal(copy.receipt(target.id,receipts.at(-1)!.op)?.target,end.id)
  assert.equal(rows.find(e=>e.id===end.id)?.tags[0],tag)
  const total=aggregate(rowsFor(rows,catalog,'cash')).expense
  assert.equal(total,expected)
  console.log({sumInYuan:total/100,tag,sealMs:Math.round(encrypted-start),sealCpuMs:Math.round((used.user+used.system)/1000),restoreAndCheckMs:Math.round(performance.now()-encrypted)})
  copy.close()
}
const pages=db.db.prepare("SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name").all()
let indexBytes=0
const tables:Record<string,number>={}
for(const p of pages){
  if(['items','receipts','history','proposals','books','sqlite_schema'].includes(String(p.name)))tables[String(p.name)]=Number(p.bytes)
  else indexBytes+=Number(p.bytes)
}
console.log({tables,indexBytes})
db.close()
console.log({rows:entries.length,versions:history.length+1,receipts:receipts.length,sqliteBytes:statSync(file).size,encryptedBytes:size,peakRssKiB:process.resourceUsage().maxRSS,elapsedMs:Date.now()-clock})
