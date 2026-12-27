import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DAY } from '../shared/model.ts'
import type { Draft } from '../shared/model.ts'
import { createReplica,digestDraft,expire,journal,submit,historyOf,allEntries,getEntry } from '../local/ledger.ts'
import type { Replica } from '../local/ledger.ts'
import { checkRecoveryKey,makeRecoveryKey,decryptBackup,encryptBackup } from '../local/backup-crypto.ts'
import { saveImage,openImage,readImage } from '../local/snapshot.ts'
import { assertPreview,compareBooks,emptySelection,recover } from '../local/recovery.ts'
import { merge,deltaFor } from '../local/merge.ts'

const t=Date.parse('2026-12-27T00:00:00+08:00')
const sample:Draft={kind:'expense',title:'午饭',note:'虚构私人内容',date:'2026-11-30',category:'meal',
  tags:['work','trip'],account:'wechat',cents:3100}
async function add(book:Replica,more:Partial<Draft>={},op:string=crypto.randomUUID()){
  const draft={...sample,...more}
  return submit(book,{draft,op},await digestDraft(draft),t)
}
const key=await makeRecoveryKey(),pub=await checkRecoveryKey(key.text,key.keyId)
const imageOf=async(b:Replica,at=t)=>openImage(await saveImage(b,pub,t),key.text,at)
const next=(a:Replica,b:Replica)=>merge(a,deltaFor(b,a.seen),{},t+4).book
const amend=(a:Replica,id:string,cents:number)=>journal(a,t).edit(a.info.id,getEntry(a,id),{...getEntry(a,id),cents})
const remove=(a:Replica,id:string)=>journal(a,t).remove(a.info.id,getEntry(a,id))

test('独立恢复密钥须验证，文件互不复用，损坏和密钥错配均拒绝',async()=>{
  const other=await makeRecoveryKey()
  await assert.rejects(checkRecoveryKey(other.text,key.keyId),/刚才/)
  const swapped={...JSON.parse(key.text),privateKey:JSON.parse(other.text).privateKey}
  await assert.rejects(checkRecoveryKey(JSON.stringify(swapped)),/密钥/)
  assert.deepEqual(Object.keys(pub).sort(),['keyId','publicKey'])
  const a=createReplica()
  await add(a)
  const copy=await saveImage(a,pub,t)
  const again=await saveImage(a,pub,t)
  assert.notEqual(copy,again)
  assert.doesNotMatch(copy,/私人|午饭|privateKey|publicKey|meal|3100.*[\u4e00-\u9fa5]/)
  await assert.rejects(openImage(copy,other.text),/不匹配/)
  await assert.rejects(openImage(copy.slice(1),key.text),/完整/)
  for(const field of ['iv','ciphertext','wrapped','keyId','format']){
    const broken=JSON.parse(copy)
    broken[field]=(broken[field].startsWith('a')?'b':'a')+broken[field].slice(1)
    await assert.rejects(openImage(JSON.stringify(broken),key.text))
  }
})

test('空设备恢复分类、跨月退款、分账账户、收据、待核对与历史，保持新设备身份',async()=>{
  const a=createReplica()
  const cmd=journal(a,t)
  const catalog=structuredClone(a.info.catalog)
  catalog.defaultAccount='cash'
  catalog.tags.push({id:'homework',name:'测试分类标签'})
  cmd.configure(a.info.id,1,catalog)
  const first=(await add(a,{},'first')).entry!
  amend(a,first.id,3201)
  await add(a,{kind:'refund',original:first.id,account:'cash',date:'2026-12-01',cents:301})
  await add(a,{kind:'transfer',cents:5000})
  await add(a,{kind:'income',category:'salary',cents:10010})
  await add(a,{cents:3201},'review')
  const gone=(await add(a,{cents:1})).entry!
  remove(a,gone.id)
  const b=createReplica()
  const image=await imageOf(a),plan=compareBooks(b,image)
  assert.ok(plan.fresh)
  assert.equal(plan.backup.income,10010)
  assert.equal(plan.backup.expense,2900)
  assert.equal(plan.backup.active,4)
  assert.equal(plan.backup.items,5)
  assert.equal(plan.pending,1)
  const {book:c}=recover(b,image,emptySelection(),t+1)
  assert.equal(c.device,b.device)
  assert.notEqual(c.device,a.device)
  assert.deepEqual(allEntries(c),allEntries(a))
  assert.equal(c.info.catalog.defaultAccount,'cash')
  assert.equal(c.review[0].book,b.info.id)
  assert.equal(c.review[0].draft.note,sample.note)
  assert.equal(historyOf(c).length,2)
  assert.equal((await add(c,{},'first')).repeated,true)
  assert.equal(recover(c,image,emptySelection(),t+2).changed,false)
  const d=next(a,c)
  assert.equal(deltaFor(c,d.seen).rows.length,0)
  await add(c,{cents:1})
  const after=next(d,c)
  assert.equal(allEntries(after).length,6)
  assert.equal(deltaFor(c,after.seen).rows.length,0)
})

test('同机恢复保留后来新增和旧配对，显式找回与改回可再同步，预览过时拒绝写入',async()=>{
  let a=createReplica()
  const first=(await add(a)).entry!,second=(await add(a,{cents:2})).entry!
  const image=await imageOf(a)
  remove(a,first.id)
  amend(a,second.id,3)
  const fresh=(await add(a,{cents:99})).entry!
  const peer=next(createReplica(),a)
  a=next(a,peer)
  const preview=compareBooks(a,image)
  assert.deepEqual(preview.choices.map(i=>i.reason),['deleted','different'])
  assert.equal(recover(a,image,emptySelection(),t).changed,false)
  const result=recover(a,image,{ids:new Set([first.id,second.id]),settings:false},t+2)
  assert.equal(result.total.expense,3201)
  assert.equal(getEntry(result.book,fresh.id).cents,99)
  assert.equal(historyOf(result.book,second.id)[0].before.cents,3)
  assert.ok(getEntry(a,first.id).deleted)
  assert.throws(()=>assertPreview(result.book,a,image,t+3),/预览/)
  const other=next(peer,result.book)
  assert.deepEqual(allEntries(other),allEntries(result.book))
  assert.equal(recover(result.book,image,emptySelection(),t+3).changed,false)
})

test('30 天清理不因导入延期，保留防复活标记，可从删除前的副本主动找回',async()=>{
  const a=createReplica(),first=(await add(a,{},'one')).entry!
  const before=await imageOf(a)
  remove(a,first.id)
  const stale=await imageOf(a,t+31*DAY)
  const c=recover(createReplica(),stale,emptySelection(),t+31*DAY).book
  assert.equal(c.rows.get(first.id)?.value,null)
  assert.equal(historyOf(c).length,0)
  assert.equal((await add(c,{},'one')).retired,true)
  const restored=recover(c,before,{ids:new Set([first.id]),settings:false},t+31*DAY)
  assert.equal(restored.total.expense,3100)
  expire(a,t+31*DAY)
  assert.equal(getEntry(next(a,restored.book),first.id).cents,3100)
})
test('备份不带配对凭据、授权或目录句柄，金额、版本、退款和收据检查先于导入',async()=>{
  const a=createReplica()
  const first=(await add(a)).entry!
  await add(a,{kind:'refund',original:first.id,cents:1})
  Object.assign(a.info,{publicKey:'DO-NOT-EXPORT-TEST',backup:{error:'DO-NOT-EXPORT-TEST'}})
  Object.assign(a,{link:{secret:'DO-NOT-EXPORT-TEST'},folder:'DO-NOT-EXPORT-TEST'})
  const raw=(await decryptBackup(await saveImage(a,pub,t),key.text)).payload
  assert.doesNotMatch(JSON.stringify(raw),/DO-NOT-EXPORT-TEST|secret|publicKey|privateKey|folder|permission|acknowledged/)
  for(const edit of [(v:any)=>v.snapshot.counts.expense++,(v:any)=>v.marks[0].stamp.seq=0,
    (v:any)=>v.snapshot.entries[1].cents=3101,(v:any)=>v.snapshot.receipts[0].target='no-such-entry',
    (v:any)=>v.marks[1].born=v.marks[0].born,(v:any)=>v.marks.pop()]){
    const copy=structuredClone(raw)
    edit(copy)
    assert.throws(()=>readImage(copy))
    await assert.rejects(openImage(await encryptBackup(copy,pub),key.text))
  }
})
test('恢复找回旧金额与新退款冲突时整批失败，保留当前金额及新增记录',async()=>{
  const a=createReplica(),first=(await add(a)).entry!
  const before=await imageOf(a)
  amend(a,first.id,6000)
  await add(a,{kind:'refund',original:first.id,cents:4000})
  const untouched=structuredClone(a)
  assert.throws(()=>recover(a,before,{ids:new Set([first.id]),settings:false},t+1),/退款/)
  assert.deepEqual(a,untouched)
})
test('不同编号的同日同额消费需本人决定，完全相同的副本不重复入账',async()=>{
  const a=createReplica(),b=createReplica()
  const id=(await add(a)).entry!.id
  await add(b)
  const image=await imageOf(a)
  assert.equal(compareBooks(b,image).choices[0].reason,'similar')
  assert.equal(recover(b,image,emptySelection(),t).changed,false)
  const result=recover(b,image,{ids:new Set([id]),settings:false},t+1)
  assert.equal(result.total.active,2)
  assert.equal(recover(result.book,image,emptySelection(),t+2).changed,false)
})
test('已有未同步账目时，补入带自定义标签的备份而不改变本机默认账户',async()=>{
  const a=createReplica(),b=createReplica()
  const c=structuredClone(a.info.catalog)
  c.defaultAccount='card'
  c.tags.push({id:'trip-a',name:'测试旅行'})
  journal(a,t).configure(a.info.id,1,c)
  const extra=(await add(a,{tags:['trip-a']})).entry!
  await add(b,{cents:1})
  const image=await imageOf(a)
  const result=recover(b,image,emptySelection(),t+1)
  assert.equal(result.book.info.catalog.defaultAccount,null)
  assert.ok(result.book.info.catalog.tags.some(item=>item.id==='trip-a'))
  assert.equal(getEntry(result.book,extra.id).cents,3100)
  assert.equal(result.total.expense,3101)
  const remote=next(a,result.book)
  assert.equal(remote.info.grossCents,3101)
  assert.equal(deltaFor(result.book,remote.seen).rows.length,0)
})
