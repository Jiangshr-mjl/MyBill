import test from 'node:test'
import assert from 'node:assert/strict'
import { generateTestKey, unlock } from '../shared/unlock.ts'
import { Database } from '../server/database.ts'
import { Vault, retention, seal } from '../server/vault.ts'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../server/ledger.ts'
import { DAY, addDays, today } from '../shared/model.ts'
import { aggregate, rowsFor } from '../shared/report.ts'
import { spawnSync } from 'node:child_process'
const key=generateTestKey()
test('6B–6E 云端不可用模拟，旧快照、错误输入、完整导出和独立恢复',async()=>{
  let now=Date.parse('2026-11-12T04:00:00Z')
  const temp=mkdtempSync(join(tmpdir(),'bill-simulation-'))
  const db=new Database(':memory:',()=>now)
  const ledger=new Ledger(db),vault=new Vault(db,temp)
  const {publicKey,secret}=await key
  const b='blank'
  ledger.toggleSimulator(b,true)
  const entry=ledger.add(b,{op:'test-1',draft:{kind:'expense',date:'2026-03-31',title:'虚构',tags:['trip'],category:'book',account:'card',cents:30000,note:'保密样例'}}).entry!
  ledger.add(b,{op:'test-2',draft:{...entry,kind:'refund',original:entry.id,cents:10000,date:'2026-04-02'}})
  vault.setup(b,publicKey)
  assert.ok(vault.tick(b))
  assert.ok(!vault.tick(b))
  const original=vault.download(b,today('Asia/Shanghai',now))
  const info=db.info(b)
  assert.equal(info.backup.last,now)
  assert.doesNotMatch(JSON.stringify(original),/保密样例|虚构/)
  now+=DAY
  ledger.edit(b,entry,{...entry,cents:31000,tags:['family'],note:'保密样例'})
  const manual=vault.export(b)
  assert.ok(vault.tick(b))
  assert.equal(vault.list(b).length,2)
  const wrong={...original,ciphertext:original.ciphertext.replace(/^./,x=>x==='a'?'b':'a')}
  await assert.rejects(unlock(wrong,secret),/解密失败/)
  await assert.rejects(unlock(original,{...secret,keyId:'invalid'}),/不匹配/)
  await assert.rejects(unlock(original,{...secret,privateKey:'wrong'}),/解密失败/)
  const one=await unlock(original,secret)
  const two=await unlock(manual.envelope,secret)
  assert.notEqual(one.revision,two.revision)
  assert.throws(()=>db.restore({...two,version:0} as unknown as typeof two))
  assert.equal(db.books().length,2)
  db.close()
  const empty=new Database(':memory:',()=>now,false)
  for(const [snap,value] of [[one,20000],[two,21000]] as const) {
    const book=empty.restore(snap)
    const state=empty.sync(book.id)
    for(const v of ['cash','cost'] as const)assert.equal(aggregate(rowsFor(state.entries,state.catalog,v)).expense,value)
    assert.equal(empty.entry(book.id,entry.id).note,'保密样例')
    assert.equal(state.agent,false)
    assert.equal(state.proposals.length,0)
    assert.equal(state.backup.keyId,undefined)
    assert.equal(empty.history(book.id).length,snap===one?0:1)
  }
  const file=join(temp,'out.billbak'),testkey=join(temp,'test.key'),out=join(temp,'copy.sqlite')
  writeFileSync(file,JSON.stringify(original))
  writeFileSync(testkey,JSON.stringify(secret))
  const run=()=>spawnSync(process.execPath,['server/recover.ts',file,testkey,out],{encoding:'utf8'})
  const report=run()
  assert.equal(report.status,0)
  assert.match(report.stdout,/恢复副本 1/)
  assert.match(report.stdout,/净支出 ¥200.00/)
  assert.doesNotMatch(report.stdout,/保密样例/)
  assert.notEqual(run().status,0)
  const copy=new Database(out,()=>now,false)
  assert.equal(copy.entries(copy.books()[0].id).length,2)
  copy.close()
})
test('6C 失败不清除上一完整副本，按成功日期保留',async()=>{
  let now=Date.parse('2026-11-12T00:00:00Z')
  const db=new Database(':memory:',()=>now)
  const temp=mkdtempSync(join(tmpdir(),'bill-vault-'))
  const vault=new Vault(db,temp)
  const {publicKey}=await key
  vault.setup('demo', publicKey)
  vault.tick('demo')
  const good=db.info('demo').backup.last
  now+=DAY
  const old=vault.root
  vault.root=join(temp,'simulate-unwritable')
  writeFileSync(vault.root,'blocked')
  assert.equal(vault.tick('demo'),false)
  assert.equal(db.info('demo').backup.last,good)
  assert.ok(db.info('demo').backup.error)
  vault.root=old
  assert.equal(vault.list('demo').length,1)
  const write=vault.writePart
  vault.writePart=(p,b)=>write(p,b.subarray(0,100))
  assert.throws(()=>vault.tick('demo',true),/未完成/)
  assert.equal(vault.list('demo').length,1)
  assert.equal(db.info('demo').backup.last,good)
  await unlock(vault.download('demo',vault.list('demo')[0]),(await key).secret)
  vault.writePart=write
  assert.ok(vault.tick('demo',true))
  assert.equal(vault.list('demo').length,2)
  const dates=Array.from({length:520},(_,n)=>addDays('2026-03-31',-n))
  const kept=retention(dates)
  assert.ok(dates.slice(0,30).every(d=>kept.has(d)))
  assert.ok(kept.has('2025-04-30')&&!kept.has('2025-03-31'))
})
test('6F 模拟切换，新写入的 16 元可按原提交号补入一次',async()=>{
  const db=new Database(),ledger=new Ledger(db),{publicKey,secret}=await key
  const original=ledger.add('blank',{op:'before',draft:{kind:'expense',date:'2026-03-31',account:'card',category:'clothes',cents:30000,tags:['trip'],note:'历史备注',title:'衣服'}}).entry!
  ledger.edit('blank',original,{...original,note:'新备注'})
  ledger.add('blank',{op:'prior-refund',draft:{...original,kind:'refund',original:original.id,date:'2026-04-02',account:'wechat',cents:10000}})
  const snap=db.snapshot('blank')
  const backup=seal({...snap,version:1,counts:undefined},publicKey)
  assert.equal((await unlock(backup,secret)).version,2)
  assert.throws(()=>db.restore({...snap,counts:{...snap.counts!,active:1}}),/清单/)
  const add={op:'after',draft:{kind:'expense' as const,date:'2026-04-12',account:null,category:'taxi',cents:1600,tags:[],title:'车费'}}
  ledger.add('blank',add)
  const restored=db.restore(await unlock(backup,secret))
  ledger.add(restored.id,add)
  ledger.add(restored.id,add)
  const entries=db.entries(restored.id)
  assert.equal(entries.length,3)
  assert.equal(entries.filter(e=>e.cents===1600).length,1)
  assert.equal(db.entry(restored.id,original.id).note,'新备注')
  assert.equal(db.history(restored.id,original.id)[0].before.note,'历史备注')
  for(const view of ['cash','cost'] as const){
    const rows=rowsFor(entries,snap.catalog,view)
    assert.equal(aggregate(rows.filter(r=>r.effective.startsWith('2026-03'))).expense,view==='cash'?30000:20000)
    assert.equal(aggregate(rows).expense,21600)
  }
})
