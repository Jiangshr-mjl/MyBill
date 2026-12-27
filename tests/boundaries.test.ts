import test from 'node:test'
import { strict as assert } from 'node:assert'
import { Database } from '../server/database.ts'
import { Ledger } from '../server/ledger.ts'
import { aggregate,rowsFor,select,reconciliation } from '../shared/report.ts'
import { DAY,period,today,money,comparison } from '../shared/model.ts'
import type { Draft } from '../shared/model.ts'
const book='blank'
const original:Draft={kind:'expense',category:'meal',date:'2026-11-12',account:'card',title:'午餐',cents:2800,tags:['trip']}
test('4B 多标签使用并集，账户使用交集，未细分不含下级，同步口径保持一致',()=>{
  const db=new Database(),ledger=new Ledger(db),c=db.info(book).catalog
  const f={...period('month',original.date),view:'cash' as const}
  ledger.add(book,{op:'a',draft:{...original,tags:['trip','work']}})
  ledger.add(book,{op:'b',draft:{...original,cents:4100,account:null,category:'food'}})
  ledger.add(book,{op:'c',draft:{...original,cents:3200,category:'takeout',tags:['weekend']}})
  const rows=rowsFor(db.entries(book),c,'cash')
  const tags=['trip','work']
  assert.equal(aggregate(select(rows,c,{...f,tags})).expense,6900)
  assert.equal(aggregate(select(rows,c,{...f,tags,accounts:['card']})).expense,2800)
  assert.equal(aggregate(select(rows,c,{...f,categories:['food']})).expense,10100)
  assert.equal(aggregate(select(rows,c,{...f,categories:['food'],exactCategory:true})).expense,4100)
})
test('5D 一笔条件失效，整组更新、操作历史和提交版本同时回滚',()=>{
  const db=new Database(),ledger=new Ledger(db)
  const one=ledger.add(book,{op:'a',draft:original}).entry!
  const two=ledger.add(book,{op:'b',draft:{...original,cents:1600,category:'taxi'}}).entry!
  ledger.toggleSimulator(book,true)
  const proposal=ledger.ask(book,{type:'edit',reason:'批量核对',targets:[
    {id:one.id,version:one.version,patch:{cents:2700}},
    {id:two.id,version:two.version,patch:{cents:1000}}
  ]})
  ledger.add(book,{op:'refund',draft:{...original,kind:'refund',original:two.id,cents:1500}})
  const before=db.info(book).revision
  assert.throws(()=>ledger.decide(book,proposal.id,true),/退款/)
  assert.equal(db.info(book).revision,before)
  assert.equal(db.entry(book,one.id).cents,2800)
  assert.equal(db.history(book).length,0)
  assert.equal(db.proposals(book)[0].state,'pending')
})
test('5E 拒绝删车费 44 元，重新申请后 28 元，恢复及批量修改不影响总额',()=>{
  const db=new Database(),ledger=new Ledger(db)
  const one=ledger.add(book,{op:'l',draft:original}).entry!
  const two=ledger.add(book,{op:'t',draft:{...original,cents:1600,category:'taxi'}}).entry!
  ledger.toggleSimulator(book,true)
  const sum=()=>aggregate(rowsFor(db.entries(book),db.info(book).catalog,'cash')).expense
  const del=()=>ledger.ask(book,{type:'delete',reason:'示例',targets:[two]})
  const refused=del()
  assert.equal(sum(),4400)
  ledger.decide(book,refused.id,false)
  assert.equal(sum(),4400)
  ledger.decide(book,del().id,true)
  assert.equal(sum(),2800)
  const restored=ledger.undo(book,db.entry(book,two.id))
  const group=ledger.ask(book,{type:'edit',reason:'同一标签',targets:[one,restored].map(e=>({id:e.id,version:e.version,patch:{tags:['work']}}))})
  assert.ok(db.entries(book).every(e=>e.tags[0]==='trip'))
  ledger.decide(book,group.id,true)
  assert.ok(db.entries(book).every(e=>e.tags[0]==='work'))
  assert.equal(sum(),4400)
})
test('5B / 5D 一次性授权不能跨记录、被撤销后或逾期继续读取',()=>{
  let now=Date.now()
  const db=new Database(':memory:',()=>now),ledger=new Ledger(db)
  const e=ledger.add(book,{op:'l',draft:{...original,note:'甲'}}).entry!
  ledger.toggleSimulator(book,true)
  const request=()=>ledger.ask(book,{type:'note',targets:[e],reason:'只读此条'})
  const revoked=request()
  ledger.decide(book,revoked.id,true)
  ledger.toggleSimulator(book,false)
  ledger.toggleSimulator(book,true)
  assert.throws(()=>ledger.readOnce(book,revoked.id))
  const expired=request()
  ledger.decide(book,expired.id,true)
  now+=DAY
  assert.throws(()=>ledger.readOnce(book,expired.id))
  assert.throws(()=>ledger.ask(book,{type:'edit',targets:[{id:e.id,version:1,patch:JSON.parse('{"note":"不可写"}')}],reason:'不允许'}))
  assert.equal(db.entry(book,e.id).note,'甲')
})
test('1A 时区和月界，保存后切换时区不改写旧账',()=>{
  const time=Date.parse('2026-03-31T16:35:00Z')
  assert.equal(today('Asia/Shanghai',time),'2026-04-01')
  assert.equal(today('America/Los_Angeles',time),'2026-03-31')
  const db=new Database(),ledger=new Ledger(db)
  const e=ledger.add(book,{op:'l',draft:{...original,date:'2026-03-31'}}).entry!
  const {catalog,configVersion}=db.info(book)
  ledger.configure(book,configVersion,{...catalog,timeZone:'America/Los_Angeles'})
  assert.equal(db.entry(book,e.id).date,'2026-03-31')
})
test('1A 接近整数分上界时仍按分显示，超出范围整笔回滚',()=>{
  assert.equal(money(Number.MAX_SAFE_INTEGER),'90,071,992,547,409.91')
  assert.equal(money(Number.MAX_SAFE_INTEGER-1),'90,071,992,547,409.90')
  const db=new Database(),ledger=new Ledger(db)
  const e=ledger.add(book,{op:'x',draft:original}).entry!
  assert.equal(db.info(book).grossCents,2800)
  const edited=ledger.edit(book,e,{...original,cents:2801})
  assert.equal(db.info(book).grossCents,2801)
  const deleted=ledger.remove(book,edited)
  assert.equal(db.info(book).grossCents,0)
  db.bump(book,b=>{b.grossCents=Number.MAX_SAFE_INTEGER-2000})
  const revision=db.info(book).revision
  assert.throws(()=>ledger.undo(book,deleted),/超出可准确/)
  assert.equal(db.info(book).revision,revision)
  assert.ok(db.entry(book,e.id).deleted)
  assert.throws(()=>ledger.add(book,{op:'over',draft:original}),/超出可准确/)
  assert.equal(db.receipt(book,'over'),undefined)
  db.close()
})
test('4C 已结束的二月同比覆盖完整闰月，未结束时只比到同一日',()=>{
  const feb=period('month','2025-02-01')
  assert.deepEqual(comparison('month',feb,'2025-03-01',true),{start:'2024-02-01',end:'2024-02-29'})
  assert.deepEqual(comparison('month',feb,'2025-02-26',true),{start:'2024-02-01',end:'2024-02-26'})
})
test('6D 恢复预览分月、分类、账户及标签均按两种口径重算',()=>{
  const db=new Database(),ledger=new Ledger(db)
  const e=ledger.add(book,{op:'a',draft:{...original,category:'clothes',cents:30000,date:'2026-03-31',tags:['trip','work']}}).entry!
  ledger.add(book,{op:'b',draft:{...original,kind:'refund',date:'2026-04-02',original:e.id,cents:10000,account:'wechat'}})
  ledger.add(book,{op:'c',draft:{...original,cents:8000,date:'2026-04-03',tags:[],account:null}})
  const {catalog,entries}=db.snapshot(book)
  const check=(view:'cash'|'cost')=>reconciliation(rowsFor(entries,catalog,view),catalog)
  const a=check('cash'),b=check('cost')
  assert.deepEqual(a.month.map(m=>[m.id,m.expense]),[['2026-04',-2000],['2026-03',30000]])
  assert.deepEqual(b.month.map(m=>[m.id,m.expense]),[['2026-04',8000],['2026-03',20000]])
  assert.equal(a.account.find(i=>i.id==='wechat')?.expense,-10000)
  assert.equal(b.account.find(i=>i.id==='card')?.expense,20000)
  assert.equal(b.account.find(i=>i.id==='-')?.expense,8000)
  for(const t of [a,b]){
    assert.equal(t.category.find(i=>i.id==='shop')?.expense,20000)
    assert.equal(t.tag.find(i=>i.id==='work')?.expense,20000)
    assert.equal(t.tag.find(i=>i.id==='trip')?.expense,20000)
    assert.equal(t.tag.find(i=>i.id==='-')?.expense,8000)
  }
  db.close()
})
