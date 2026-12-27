import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DAY,Issue,today } from '../shared/model.ts'
import { daily,due,protectBeforeRestore } from '../local/daily.ts'
import type { Commit,Configuration } from '../local/daily.ts'
import type { Saved,Folder } from '../local/backup-files.ts'
import { makeRecoveryKey,checkRecoveryKey,fingerprint } from '../local/backup-crypto.ts'
import { openImage } from '../local/snapshot.ts'
import { createReplica } from '../local/ledger.ts'

const pair=await makeRecoveryKey()
const pub=await checkRecoveryKey(pair.text)
const t=Date.parse('2026-12-26T15:59:00Z')
function setup(){
  const archive=new Map<string,string>()
  const folder:Folder={kind:'android',token:crypto.randomUUID(),label:'演练'}
  let cfg:Configuration={...pub,folder,generation:crypto.randomUUID(),copies:[]}
  const commit:Commit=async(was,patch)=>{
    assert.equal(was.generation,cfg.generation)
    cfg={...cfg,...patch,generation:crypto.randomUUID()}
    return cfg
  }
  const io={write:async(f:Folder,item:Saved,data:string)=>{
    assert.equal(f,folder)
    assert.equal(await fingerprint(data),item.sha)
    assert.equal(data.length,item.size)
    assert.ok(!archive.has(item.name))
    archive.set(item.name,data)
  },retire:async(f:Folder,item:Saved)=>{
    assert.equal(f,folder)
    assert.ok(!cfg.copies.some(s=>s.name===item.name))
    assert.equal(item.sha,await fingerprint(archive.get(item.name)!))
    archive.delete(item.name)
  }}
  const book=createReplica()
  return {archive,book,commit,io,cfg:()=>cfg,run:(at:number,force=false)=>daily(book,cfg,commit,force,at,io)}
}
test('每日按账本时区运行，当日更新、暂停、隔日补做，保留最近 30 个成功备份日',async()=>{
  const s=setup()
  await s.run(t)
  assert.equal(s.cfg().copies[0].day,'2026-12-26')
  const first=s.cfg()
  await s.run(t+2000)
  assert.equal(s.cfg(),first)
  s.book.info.revision++
  await s.run(t+3000)
  assert.ok(!s.archive.has(first.copies[0].name))
  assert.equal(s.archive.size,1)
  await s.run(t+61000)
  assert.equal(s.cfg().copies[0].day,'2026-12-27')
  await s.commit(s.cfg(),{paused:true})
  assert.ok(!due(s.cfg(),today('UTC',t+DAY*5),3,t+DAY*5))
  await s.commit(s.cfg(),{paused:false})
  const manual='MyBill-Export-manual.billbak'
  s.archive.set(manual,'人工保留')
  for(let i=3;i<38;i++)await s.run(t+DAY*i)
  const list=s.cfg().copies
  assert.equal(list.length,30)
  assert.equal(s.archive.size,31)
  assert.equal(s.archive.get(manual),'人工保留')
  for(const [i,entry] of list.entries()){
    assert.equal(entry.at,t+DAY*(37-i))
    assert.equal((await openImage(s.archive.get(entry.name)!,pair.text,entry.at)).captured,entry.at)
  }
})
test('权限失效、空间不足、写入中断和索引提交失败时不误报成功或删除旧文件',async()=>{
  const s=setup()
  const first=await s.run(t)
  const prev=first.copies[0].name
  s.book.info.revision++
  const fails={...s.io,write:async()=>{throw new Issue('空间不足')}}
  await assert.rejects(daily(s.book,s.cfg(),s.commit,false,t+1,fails),/空间/)
  assert.equal(s.cfg().copies[0].name,prev)
  assert.equal(s.cfg().error,'空间不足')
  assert.equal(due(s.cfg(),first.copies[0].day,s.book.info.revision,t+20),false)
  assert.equal(due(s.cfg(),first.copies[0].day,s.book.info.revision,t+300002),true)
  assert.ok(s.archive.has(prev))
  await assert.rejects(daily(s.book,s.cfg(),async()=>{throw Error('模拟索引中断')},true,t+3,s.io))
  assert.equal(s.cfg().copies[0].name,prev)
  assert.ok(s.archive.has(prev))
  const changed=await s.run(t+4,true)
  assert.equal(changed.error,undefined)
  assert.notEqual(changed.copies[0].name,prev)
})
test('清理失败留存原文件，即使文件同名也不删除内容已变化的副本',async()=>{
  const s=setup()
  const saved=(await s.run(t)).copies[0]
  s.archive.set(saved.name,'同名模拟文件')
  const updated=await s.run(t+1,true)
  assert.equal(updated.cleanup,true)
  assert.equal(s.archive.get(saved.name),'同名模拟文件')
  assert.ok(s.archive.has(updated.copies[0].name))
})
test('恢复前留存的副本独立于当日自动更新，下一次成功留存后才替换',async()=>{
  const s=setup()
  const original=(await s.run(t)).copies[0].name
  const before=await protectBeforeRestore(s.book,s.cfg(),s.commit,t+1,s.io)
  const file=before.beforeRestore!.name
  assert.notEqual(file,original)
  s.book.info.revision++
  await s.run(t+2)
  assert.ok(s.archive.has(file))
  assert.ok(!s.archive.has(original))
  const fail={...s.io,write:async()=>{throw Error('故障')}}
  await assert.rejects(protectBeforeRestore(s.book,s.cfg(),s.commit,t+3,fail))
  assert.equal(s.cfg().beforeRestore!.name,file)
  assert.ok(s.archive.has(file))
  await protectBeforeRestore(s.book,s.cfg(),s.commit,t+4,s.io)
  assert.ok(!s.archive.has(file)&&s.archive.has(s.cfg().beforeRestore!.name))
  assert.equal(s.cfg().error,undefined)
  assert.equal(s.cfg().failedAt,undefined)
  s.book.info.revision++
  assert.ok(due(s.cfg(),s.cfg().copies[0].day,s.book.info.revision,t+5))
})
