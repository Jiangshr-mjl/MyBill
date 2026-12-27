import { check, isDate, trimText, validId } from './model.ts'
import type { Catalog, Complete, History } from './model.ts'
import { cleanCatalog, cleanDraft } from './catalog.ts'
export interface Receipt { op:string; hash:string; target:string }
export interface Snapshot {
  format:'bill-test'
  version: 1 | 2
  counts?: ReturnType<typeof inventory>
  currency:'CNY'
  revision:number
  captured:number
  catalog:Catalog
  entries:Complete[]
  history:History[]
  receipts:Receipt[]
}
export function inventory(entries:Complete[],history:History[],receipts:Receipt[]) {
  let active=0,income=0,expense=0,gross=0
  for(const e of entries){
    if(e.deleted)continue
    active++
    gross+=e.cents
    if(e.kind==='income')income+=e.cents
    if(e.kind==='expense')expense+=e.cents
    if(e.kind==='refund')expense-=e.cents
  }
  check(Number.isSafeInteger(gross)&&Number.isSafeInteger(income)&&Number.isSafeInteger(expense),'金额合计超出可准确表示范围')
  return {items:entries.length,active,income,expense,versions:history.length,submissions:receipts.length}
}
export interface Envelope { format:'bill-box-1'; keyId:string; wrapped:string; iv:string; ciphertext:string }
export function checkLinks(entries:Complete[]) {
  const byId=new Map(entries.map(e=>[e.id,e]))
  const used=new Map<string,number>()
  for (const e of entries) {
    if (e.deleted || e.kind!=='refund') continue
    const src=byId.get(e.original!)
    check(src && !src.deleted && src.kind==='expense','存在关联退款，请先处理退款再修改原消费')
    check(e.date>=src.date,'退款日期不能早于原消费')
    const sum=(used.get(src.id)??0)+e.cents
    check(sum<=src.cents,'退款总额不能超过原消费')
    used.set(src.id,sum)
  }
}
const positive=(v:unknown): v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>0
export function parseSnapshot(s:Snapshot):Snapshot {
  check(s && s.format==='bill-test' && (s.version===1||s.version===2) && s.currency==='CNY','副本格式不受支持')
  check(positive(s.captured)&&positive(s.revision)&&Array.isArray(s.entries)&&Array.isArray(s.history)&&Array.isArray(s.receipts),'副本信息不完整')
  const catalog=cleanCatalog(s.catalog)
  function validate(e:Complete):Complete {
    check(e&&validId(e.id)&&isDate(e.date)&&positive(e.version)&&positive(e.created)&&positive(e.updated)&&(e.deleted===null||positive(e.deleted))&&['sample','manual','agent'].includes(e.source),'记录格式错误')
    return {...cleanDraft(e,catalog,undefined,true),id:e.id,version:e.version,source:e.source,created:e.created,updated:e.updated,deleted:e.deleted}
  }
  const entries=s.entries.map(validate)
  const ids=new Set(entries.map(e=>e.id))
  check(entries.length===ids.size,'副本中存在重复记录')
  checkLinks(entries)
  const history=s.history.map(h=>{
    check(h&&validId(h.id)&&positive(h.at)&&['manual','agent'].includes(h.actor)&&['edit','restore','delete'].includes(h.action),'历史记录格式错误')
    const before=validate(h.before)
    check(ids.has(before.id),'历史记录缺少对应账目')
    return {id:h.id,at:h.at,action:h.action,actor:h.actor,before}
  })
  const receipts=s.receipts.map(r=>{
    check(r&&validId(r.op)&&typeof r.hash==='string'&&/^[a-f0-9]{64}$/.test(r.hash)&&validId(r.target),'提交信息无效')
    return {op:r.op,hash:trimText(r.hash,64),target:r.target}
  })
  for(const fields of [receipts.map(r=>r.op),history.map(h=>h.id)])check(new Set(fields).size===fields.length,'副本里有重复编号')
  // Version 1 keeps the same stable identifiers. Version 2 checks the enclosed manifest as well.
  const counts=inventory(entries,history,receipts)
  if(s.version===2)for(const field of Object.keys(counts) as (keyof typeof counts)[])
    check(counts[field]===s.counts?.[field],'副本中的笔数、金额或历史与清单不一致')
  return {format:'bill-test',version:2,counts,currency:'CNY',revision:s.revision,captured:s.captured,catalog,entries,history,receipts}
}
