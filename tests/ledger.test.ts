import test from 'node:test'
import assert from 'node:assert/strict'
import { Database } from '../server/database.ts'
import { parseExample } from '../shared/example-agent.ts'
import { Ledger } from '../server/ledger.ts'
import { aggregate, breakdown, change, differences, rowsFor, select, segments } from '../shared/report.ts'
import { DAY, addMonths, comparison, parseMoney, period, shift } from '../shared/model.ts'
import type { Draft, Entry, Filter, View } from '../shared/model.ts'
import { initialCatalog } from '../shared/catalog.ts'
const book='blank'
const base:Draft={date:'2026-03-31',kind:'expense',cents:2800,title:'午饭',category:'meal',account:'card',tags:['trip']}
function fixture(){
  let time=Date.parse('2026-04-02T12:00:00Z')
  const db=new Database(':memory:',()=>time)
  const ledger=new Ledger(db)
  const cat=db.info(book).catalog
  const state=()=>db.sync(book)
  const get=(view:View='cash')=>rowsFor(state().entries,cat,view)
  const add=(op:string,patch:Partial<Draft>={})=>ledger.add(book,{op,draft:{...base,...patch}}).entry!
  return {ledger,db,state,cat,get,add,advance:(n:number)=>time+=n}
}
const target=(e:Entry)=>({id:e.id,version:e.version})

test('1A 金额按分，拒绝零、负数、科学计数和隐藏舍入',()=>{
  assert.equal(parseMoney('0.10')+parseMoney('0.2'),30)
  for(const text of ['0','12.239','-1','1e6','1.','1,23',''])assert.throws(()=>parseMoney(text))
  const {add}=fixture()
  for(const cents of [-1,0,0.01,Number.MAX_SAFE_INTEGER])assert.throws(()=>add('bad',{cents}))
  assert.throws(()=>add('bad',{date:'2026-02-29'}))
})
test('1B / 3B 固定提交编号，断线重试，历史清理后也不复活',()=>{
  const {add,db,ledger,state,advance}=fixture()
  const e=add('repeat')
  for(let i=0;i<2;i++)assert.equal(add('repeat').id,e.id)
  assert.equal(state().entries.length,1)
  assert.throws(()=>add('repeat',{cents:99}),/提交编号/)
  ledger.remove(book,target(e))
  advance(31*DAY)
  assert.equal(state().entries.length,0)
  assert.ok(ledger.add(book,{op:'repeat',draft:base}).retired)
  assert.equal(db.entries(book).length,0)
})
test('2A–2C 收支、筛选、未指定账户、历史改删及找回',()=>{
  const {add,cat,ledger,get,db,state}=fixture()
  add('wage',{kind:'income',category:'salary',tags:[],cents:800000})
  const e=add('meal')
  add('taxi',{category:'taxi',cents:1600})
  add('delivery',{category:'takeout',cents:3200,account:null,tags:[]})
  const f:Filter={view:'cash',...period('month',e.date)}
  const sum=(q:Partial<Filter>)=>aggregate(select(get(),cat,{...f,...q}))
  assert.deepEqual(sum({}),{expense:7600,income:800000,balance:792400,count:4})
  assert.equal(sum({categories:['food']}).expense,6000)
  assert.equal(sum({tags:['trip']}).expense,4400)
  assert.equal(sum({accounts:['-']}).expense,3200)
  cat.defaultAccount='wechat'
  cat.categories.find(k=>k.id==='takeout')!.disabled=true
  ledger.configure(book,1,cat)
  assert.throws(()=>ledger.configure(book,1,cat),/刷新/)
  assert.throws(()=>add('invalid',{category:'takeout'}),/停用/)
  const later=ledger.edit(book,target(e),{...base,cents:3800})
  assert.equal(sum({}).expense,8600)
  assert.equal(sum({tags:['trip']}).expense,5400)
  const gone=ledger.remove(book,target(later))
  assert.equal(sum({}).expense,4800)
  const revived=ledger.undo(book,target(gone))
  assert.equal(sum({}).expense,8600)
  const initial=db.history(book,e.id).at(-1)!
  ledger.undo(book,target(revived),initial.id)
  assert.equal(sum({}).expense,7600)
  assert.equal(state().entries.find(i=>i.category==='takeout')!.account,null)
})
test('3D 相似消费须核对，两个独立编号可以同时保留，旧版本不得覆盖',()=>{
  const {ledger,add,get}=fixture()
  const e=add('first')
  assert.equal(ledger.add(book,{op:'again',draft:base}).conflicts?.length,1)
  assert.equal(ledger.add(book,{op:'again',draft:base,matches:e.id}).entry!.id,e.id)
  assert.equal(aggregate(get()).expense,2800)
  ledger.add(book,{op:'another',draft:base,allowSimilar:true})
  assert.equal(aggregate(get()).expense,5600)
  ledger.edit(book,target(e),{...base,cents:2500})
  assert.throws(()=>ledger.remove(book,target(e)),/记录已改变/)
  const {db}=fixture()
  assert.equal(db.sync('demo',1).entries.length,0)
})
test('4A / 4B / 4D / 4F 部分退款、账户归属、多标签、负值和退款关联',()=>{
  const {get,add,ledger,cat}=fixture()
  const origin=add('clothes',{cents:30000,category:'clothes'})
  const ref:Draft={...base,kind:'refund',original:origin.id,date:'2026-04-02',cents:10000,account:'wechat'}
  add('refund',ref)
  add('meal',{date:'2026-04-03',cents:8000,tags:['work','weekend']})
  const march=period('month',base.date),april=period('month',ref.date)
  for(const view of ['cash','cost'] as const) {
    const rows=get(view)
    assert.equal(aggregate(rows).expense,28000)
    assert.equal(aggregate(select(rows,cat,{view,...march})).expense,view==='cash'?30000:20000)
    assert.equal(aggregate(select(rows,cat,{view,...april})).expense,view==='cash'?-2000:8000)
    assert.equal(aggregate(select(rows,cat,{view,...april,tags:['work','weekend']})).expense,8000)
    assert.equal(aggregate(select(rows,cat,{view,...april,accounts:['wechat']})).expense,view==='cash'?-10000:0)
    assert.equal(rows.find(r=>r.kind==='refund')!.date,'2026-04-02')
  }
  assert.throws(()=>add('bad',{...ref,cents:20001}),/剩余/)
  assert.throws(()=>add('earlier',{...ref,date:'2026-03-30'}),/早于/)
  assert.throws(()=>ledger.remove(book,target(origin)),/关联退款/)
  assert.throws(()=>ledger.edit(book,target(origin),{...origin,cents:9000}),/已退款/)
  add('last',{...ref,cents:20000})
  add('move',{kind:'transfer',cents:50000})
  assert.equal(aggregate(get()).expense,8000)
  assert.equal(aggregate(get()).balance,-8000)
})
test('4C 周、闰日、短月、同比与等长区间',()=>{
  assert.equal(addMonths('2024-02-29',-12),'2023-02-28')
  assert.deepEqual(period('week','2026-01-01'),{start:'2025-12-29',end:'2026-01-04'})
  assert.deepEqual(comparison('month',period('month','2026-03-12'),'2026-03-12'),{start:'2026-02-01',end:'2026-02-12'})
  assert.deepEqual(comparison('month',period('month','2026-03-12'),'2026-03-12',true),{start:'2025-03-01',end:'2025-03-12'})
  assert.equal(comparison('month',period('month','2024-03-30'),'2024-03-30').end,'2024-02-29')
  assert.deepEqual(shift('custom',{start:'2024-03-01',end:'2024-03-05'},-1),{start:'2024-02-25',end:'2024-02-29'})
  assert.equal(change(120,0,true),'↑ ¥1.20')
  assert.equal(change(120,-100,true),'↑ ¥2.20')
  assert.equal(change(120,0,false),'暂无可比记录')
})
test('4E 月报、分类明细和趋势按分核对',()=>{
  const db=new Database(':memory:',()=>Date.parse('2026-12-26'))
  const c=initialCatalog(),rows=rowsFor(db.entries('demo'),c,'cash')
  const sets=['2026-10-12','2026-11-12'].map(d=>select(rows,c,{...period('month',d),view:'cash'}))
  assert.deepEqual(sets.map(r=>aggregate(r).expense),[410000,450000])
  const parts=sets.map(set=>breakdown(set,c))
  const delta=(id:string)=>parts[1].find(p=>p.id===id)!.value-parts[0].find(p=>p.id===id)!.value
  assert.deepEqual(['study','food','traffic'].map(delta),[30000,8000,2000])
  assert.equal(differences(sets[1],sets[0],c).reduce((a,p)=>a+p.delta,0),40000)
  assert.equal(segments(rows,period('month','2026-11-01')).reduce((sum,s)=>sum+s.expense,0),450000)
})
test('5A 指定短句拆成两笔，逐笔回执，相同批次重试且模拟查询口径一致',()=>{
  const {ledger,cat,add,get}=fixture()
  ledger.toggleSimulator(book,true)
  const drafts=parseExample('午饭 28 元，打车 16 元',cat,'2026-04-03')
  assert.equal(drafts.length,2)
  assert.throws(()=>parseExample('午饭 21.567，打车',cat,'2026-04-03'))
  for(let i=0;i<3;i++)ledger.simulate(book,'add-many',{op:'example',drafts})
  assert.equal(aggregate(get()).expense,4400)
  assert.equal(get().length,2)
  const src=add('source',{kind:'expense',cents:30000,category:'clothes'})
  add('refund',{kind:'refund',original:src.id,date:'2026-04-02',cents:10000,account:'wechat'})
  for(const view of ['cash','cost'] as const){
    const filter={view,...period('month','2026-04-01')}
    const result=ledger.simulate(book,'summary',{filter}) as {expense:number}
    assert.equal(result.expense,view==='cash'?-5600:4400)
    assert.equal(result.expense,aggregate(select(get(view),cat,filter)).expense)
  }
})
test('5A / 5B 独立模拟接口、按需明细、私人备注只读一次',()=>{
  const {ledger,state,get}=fixture()
  ledger.toggleSimulator(book,true)
  const sim=(name:string,data:Record<string,unknown>)=>ledger.simulate(book,name,data)
  const e=(sim('add',{op:'one',draft:{...base,note:'私密标记A'}}) as {entry:Entry}).entry
  sim('add',{op:'two',draft:{...base,cents:1600,category:'taxi',note:'私密标记B'}})
  assert.equal(aggregate(get()).expense,4400)
  const filter={...period('month',base.date),view:'cash'}
  const result=sim('summary',{filter}) as {revision:number;expense:number}
  assert.equal(result.expense,4400)
  const request=sim('request',{type:'note',targets:[target(e)]}) as {id:string}
  assert.throws(()=>sim('read-once',request),/读取许可/)
  assert.throws(()=>sim('details',{...result,filter}),/最新汇总/)
  const fresh=sim('summary',{filter}) as {scope:string;revision:number}
  assert.throws(()=>sim('details',{...fresh,filter:{...filter,kind:'income'}}),/最新汇总/)
  const exported=[state(),sim('details',{revision:fresh.revision,scope:fresh.scope,filter}),result,sim('add',{op:'r',draft:base})]
  assert.doesNotMatch(JSON.stringify(exported),/私密标记|"note":/)
  ledger.decide(book,request.id,true)
  assert.deepEqual(sim('read-once',request),[{id:e.id,note:'私密标记A'}])
  assert.throws(()=>sim('read-once',request),/读取许可/)
  for(const cmd of ['delete','edit','approve','decide','backup','keys','restore','export','list-all'])assert.throws(()=>sim(cmd,{}),/权限/)
})
test('5C–5E 版本变化、拒绝、过期、撤销与批量原子提交',()=>{
  const {add,ledger,get,db,advance}=fixture()
  ledger.toggleSimulator(book,true)
  const a=add('lunch'),b=add('taxi',{category:'taxi',cents:1600})
  const ask=(...es:Entry[])=>ledger.ask(book,{type:'edit',reason:'核对',targets:es.map(e=>({...target(e),patch:{cents:3800}}))})
  const stale=ask(b,a)
  const changed=ledger.edit(book,target(a),{...base,cents:2500})
  assert.equal(ledger.decide(book,stale.id,true).state,'stale')
  assert.equal(aggregate(get()).expense,4100)
  const next=ask(changed)
  assert.equal(ledger.decide(book,next.id,true).changed,true)
  assert.equal(ledger.decide(book,next.id,true).changed,false)
  assert.equal(db.history(book,a.id).length,2)
  assert.equal(aggregate(get()).expense,5400)
  const del=()=>ledger.ask(book,{type:'delete',targets:[target(b)],reason:'重复'})
  ledger.decide(book,del().id,false)
  assert.equal(aggregate(get()).expense,5400)
  const expired=del()
  advance(DAY)
  assert.equal(ledger.decide(book,expired.id,true).state,'expired')
  ledger.decide(book,del().id,true)
  assert.equal(aggregate(get()).expense,3800)
  ledger.undo(book,target(db.entry(book,b.id)))
  const batch=ledger.ask(book,{type:'edit',targets:get().map(e=>({...target(e),patch:{tags:['family']}})),reason:'复核'})
  ledger.decide(book,batch.id,true)
  assert.ok(get().every(e=>e.tags[0]==='family'))
  const pending=ask(get()[0])
  ledger.toggleSimulator(book,false)
  assert.equal(ledger.decide(book,pending.id,true).state,'revoked')
  assert.throws(()=>ledger.simulate(book,'summary',{}),/未启用/)
})
test('6A 第 29 天找回和 30 天清理，不覆盖后来记入的账',()=>{
  const {ledger,add,db,advance,state}=fixture()
  const e=add('old')
  const gone=ledger.remove(book,target(e))
  add('new',{cents:700})
  advance(29*DAY)
  const revived=ledger.undo(book,target(gone))
  assert.equal(db.history(book,e.id).length,2)
  assert.equal(state().entries.length,2)
  ledger.remove(book,target(revived))
  const rev=state().revision
  advance(30*DAY)
  assert.throws(()=>ledger.undo(book,{id:e.id,version:4}))
  const after=db.sync(book,rev)
  assert.equal(after.full,true)
  assert.equal(after.entries.length,1)
  assert.equal(db.history(book,e.id).length,0)
})
