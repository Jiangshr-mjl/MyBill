import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DAY, Issue } from '../shared/model.ts'
import type { Draft } from '../shared/model.ts'
import { aggregate,rowsFor } from '../shared/report.ts'
import { allEntries,createReplica,digestDraft,expire,getEntry,historyOf,journal,submit,viewOf } from '../local/ledger.ts'
import type { Replica } from '../local/ledger.ts'
import { deltaFor,merge,sameCut } from '../local/merge.ts'

const now=Date.parse('2026-12-27T01:00:00.000Z')
const sample:Draft={date:'2026-12-26',kind:'expense',title:'虚构餐费',category:'meal',tags:['work'],account:'wechat',cents:3100,note:'仅限虚构数据'}
async function add(b:Replica,change:Partial<Draft>={},op:string=crypto.randomUUID()){
  const draft={...sample,...change}
  return submit(b,{op,draft},await digestDraft(draft),now)
}
const pull=(a:Replica,b:Replica,t=now)=>merge(a,deltaFor(b,a.seen),{},t)
const total=(b:Replica)=>aggregate(rowsFor(allEntries(b),b.info.catalog,'cash'))
const edit=(b:Replica,id:string,cents:number,t=now)=>journal(b,t).edit(b.info.id,getEntry(b,id),{...getEntry(b,id),cents})
function converge(a:Replica,b:Replica){
  const next=pull(a,b)
  assert.equal(next.conflicts.length,0)
  const reply=pull(b,next.book)
  assert.equal(reply.conflicts.length,0)
  assert.ok(sameCut(next.book.seen,reply.book.seen))
  assert.deepEqual(total(next.book),total(reply.book))
  assert.equal(deltaFor(next.book,reply.book.seen).rows.length,0)
  return [next.book,reply.book]
}
test('本地独立写入到分，重复提交只生效一次，不把私人备注交给列表',async()=>{
  const a=createReplica()
  await add(a,{cents:29},'same-op')
  assert.ok((await add(a,{cents:29},'same-op')).repeated)
  await assert.rejects(add(a,{cents:28},'same-op'),Issue)
  const same=await add(a,{cents:29},'other-op')
  assert.equal(same.conflicts?.length,1)
  const p=a.review[0]
  assert.ok(submit(a,{op:p.id,draft:p.draft,matches:same.conflicts![0].id},await digestDraft(p.draft),now).repeated)
  assert.equal(a.review.length,0)
  await add(a,{cents:1})
  assert.equal(total(a).expense,30)
  assert.doesNotMatch(JSON.stringify(viewOf(a)),/仅限虚构数据|note"/)
})
test('两端离线分别记账，回复丢失后重发同一批次与多次空同步都不会重记',async()=>{
  const a=createReplica(),b=createReplica()
  await add(a,{kind:'income',category:'salary',cents:100010})
  await add(b,{cents:2810})
  const packet=deltaFor(a,b.seen)
  const one=merge(b,packet,{},now)
  const two=merge(one.book,packet,{},now)
  assert.equal(two.received,0)
  const [left,right]=converge(a,two.book)
  assert.equal(total(left).balance,97200)
  assert.equal(allEntries(right).length,2)
  assert.equal(getEntry(right,allEntries(left)[0].id).note,sample.note)
  assert.deepEqual(deltaFor(left,right.seen).rows,[])
})
test('同一条记录并发编辑有明确选择，时钟快慢不参与裁决，两个历史版本可见',async()=>{
  const a=createReplica(),id=(await add(a)).entry!.id
  const b=pull(createReplica(),a).book
  edit(a,id,111,now+DAY)
  edit(b,id,222,now-DAY)
  const diff=deltaFor(b,a.seen)
  const first=merge(a,diff,{},now)
  assert.equal(first.conflicts[0].kind,'edit')
  assert.equal(getEntry(a,id).cents,111)
  const ok=merge(a,diff,{[first.conflicts[0].key]:'theirs'},now)
  const [x,y]=converge(ok.book,b)
  assert.equal(getEntry(x,id).cents,222)
  assert.equal(getEntry(y,id).version,3)
  assert.deepEqual(new Set(historyOf(x,id).map(h=>h.before.cents)),new Set([111,222,3100]))
  assert.throws(()=>editVersion(x,id),/记录已改变/)
  function editVersion(q:Replica,key:string){journal(q,now).edit(q.info.id,{id:key,version:2},sample)}
})
test('独立新增同额相似项可保留两笔或保留选定的一笔，确认结果会传回对端',async()=>{
  const a=createReplica(),b=createReplica()
  await add(a,{title:'甲'})
  await add(b,{title:'乙'})
  const delta=deltaFor(b,a.seen)
  const plan=merge(a,delta,{},now)
  assert.equal(plan.conflicts[0].kind,'similar')
  for(const pick of ['both','mine','theirs'] as const){
    const retained=merge(a,delta,{[plan.conflicts[0].key]:pick},now)
    const [x,y]=converge(retained.book,b)
    assert.equal(total(x).expense,pick==='both'?6200:3100)
    if(pick!=='both')assert.equal(allEntries(y).find(e=>!e.deleted)?.title,pick==='mine'?'甲':'乙')
  }
})
test('一端删一端改需选择，30 天后只剩删除标记，离线旧端不会复活账目',async()=>{
  const a=createReplica(),entry=(await add(a)).entry!
  const b=pull(createReplica(),a).book
  const offline=pull(createReplica(),a).book
  journal(a,now).remove(a.info.id,entry)
  edit(b,entry.id,33)
  const conflict=pull(a,b)
  assert.equal(conflict.conflicts[0].kind,'edit')
  const kept=merge(a,deltaFor(b,a.seen),{[conflict.conflicts[0].key]:'mine'},now).book
  const synced=converge(kept,b)[0]
  expire(synced,now+31*DAY)
  assert.equal(historyOf(synced).length,0)
  assert.doesNotMatch(JSON.stringify(deltaFor(synced,offline.seen)),/虚构餐费|仅限虚构数据/)
  const later=pull(offline,synced,now+31*DAY).book
  assert.equal(total(later).expense,0)
  assert.equal(allEntries(later).length,0)
  assert.equal(later.rows.size,1)
})
test('两端各自合法的退款合并后超额，整批拒绝且两端原账保持不变，改正后能同步',async()=>{
  const a=createReplica(),entry=(await add(a)).entry!
  const b=pull(createReplica(),a).book
  const refund={kind:'refund' as const,original:entry.id,date:'2027-01-02',account:'card',cents:1800}
  await add(a,refund)
  const other=(await add(b,refund)).entry!
  await add(a,{cents:1})
  assert.throws(()=>pull(b,a),/退款总额/)
  assert.equal(total(a).expense,1301)
  assert.equal(total(b).expense,1300)
  edit(b,other.id,1300)
  const [x,y]=converge(a,b)
  assert.equal(total(x).expense,1)
  const cash=rowsFor(allEntries(y),y.info.catalog,'cash')
  const cost=rowsFor(allEntries(y),y.info.catalog,'cost')
  assert.equal(aggregate(cash.filter(r=>r.effective==='2027-01-02')).expense,-3100)
  assert.equal(aggregate(cost.filter(r=>r.effective==='2026-12-26')).expense,1)
})
test('两端修改分类设置需确认默认值，两端自定义项均保留',async()=>{
  const a=createReplica(),b=createReplica()
  for(const [index,x] of [a,b].entries()){
    const c=structuredClone(x.info.catalog)
    c.defaultAccount=index?'wechat':'card'
    c.tags.push({id:'custom'+index,name:'新标签'+index})
    journal(x,now).configure(x.info.id,1,c)
    await add(x,{tags:['custom'+index],cents:index+1})
  }
  const preview=pull(a,b)
  const choice=preview.conflicts.find(c=>c.kind==='settings')!
  assert.ok(choice)
  const q=merge(a,deltaFor(b,a.seen),{[choice.key]:'theirs'},now)
  const [x,y]=converge(q.book,b)
  assert.deepEqual(x.info.catalog,y.info.catalog)
  assert.equal(x.info.catalog.defaultAccount,'wechat')
  assert.ok(x.info.catalog.tags.some(t=>t.id==='custom0')&&x.info.catalog.tags.some(t=>t.id==='custom1'))
})
test('格式损坏、错配设备、重复记录、金额越界均拒绝且不修改原副本',async()=>{
  const a=createReplica(),b=createReplica()
  await add(a)
  const delta=deltaFor(a,b.seen)
  assert.throws(()=>merge(a,delta))
  assert.throws(()=>merge(b,{...delta,rows:delta.rows.concat(delta.rows)}))
  const invalid=structuredClone(delta)
  invalid.rows[0].value!.cents=1.1
  assert.throws(()=>merge(b,invalid))
  assert.equal(b.rows.size,0)
  assert.equal(total(a).expense,3100)
})
