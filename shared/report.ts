import { addDays, addMonths, check, days, isDate, lookup, validId, visible } from './model.ts'
import type { Catalog, Entry, Filter, Range, View } from './model.ts'

export interface Row extends Entry {
  effective: string
  group: string
  attributedAccount: string | null
  expense: number
  income: number
}
export type Totals = { income: number; expense: number; balance: number; count: number }
export const emptyTotals = (): Totals => ({income:0, expense:0, balance:0, count:0})
function include(t:Totals, row:Row) {
  t.income += row.income
  t.expense += row.expense
  t.balance = t.income-t.expense
  t.count++
  return t
}
export function rowsFor(entries:Entry[], c: Catalog, view:View): Row[] {
  const active = entries.filter(e=>!e.deleted)
  const originals = new Map(active.filter(e=>e.kind==='expense').map(e=>[e.id,e]))
  const parent = new Map(c.categories.map(cat=>[cat.id, cat.parent||cat.id]))
  return active.map(e=>{
    const src = e.kind==='refund' ? originals.get(e.original!) : undefined
    const item = visible(e)
    if (src) { item.category=src.category; item.tags=[...src.tags] }
    const cost = src && view === 'cost'
    return {
      ...item, effective:cost?src.date:e.date, group:parent.get(item.category)??item.category,
      attributedAccount:cost?src.account:e.account,
      income:e.kind==='income'?e.cents:0, expense:e.kind==='expense'?e.cents:e.kind==='refund'?-e.cents:0
    }
  })
}
export function validateFilter(f:Filter) {
  check(f && isDate(f.start) && isDate(f.end) && f.start<=f.end,'请选择有效的起止日期')
  check(['cash','cost'].includes(f.view) && ['','expense','income','transfer','refund','net'].includes(f.kind??''),'统计范围无效')
  for (const ids of [f.categories,f.tags,f.accounts]) {
    check(!ids || (Array.isArray(ids) && ids.length<=500 && ids.every(validId)),'筛选条件无效')
  }
  check(f.search==null || (typeof f.search==='string'&& f.search.length<=100),'搜索词过长')
}
export function select(rows:Row[], c:Catalog, f:Filter) {
  validateFilter(f)
  const q=f.search?.trim().toLowerCase()
  return rows.filter(e=>{
    if(e.effective < f.start || e.effective > f.end) return false
    if(f.kind && (f.kind==='net' ? e.expense===0 : f.kind!==e.kind)) return false
    if(f.categories?.length && (f.exactCategory || !f.categories.includes(e.group)) && !f.categories.includes(e.category)) return false
    if(f.tags?.length && !e.tags.some(id=>f.tags!.includes(id))) return false
    if(f.accounts?.length && !f.accounts.includes(e.attributedAccount??'-')) return false
    return !q || [e.title,lookup(c.categories,e.category),lookup(c.categories,e.group),lookup(c.accounts,e.attributedAccount),
      ...e.tags.map(tag=>lookup(c.tags,tag)),(e.cents/100).toFixed(2)].some(t=>t.toLowerCase().includes(q))
  })
}
export function aggregate(rows: Row[]): Totals {
  return rows.reduce(include,emptyTotals())
}
// Independent reconciliation tables. A tagged transaction belongs to each chosen tag once.
export function reconciliation(rows:Row[],catalog:Catalog) {
  const month=new Map<string,Totals>(),category=new Map<string,Totals>(),account=new Map<string,Totals>(),tag=new Map<string,Totals>()
  function add(map:Map<string,Totals>,id:string,e:Row){
    map.set(id,include(map.get(id)??emptyTotals(),e))
  }
  for(const e of rows) {
    add(month,e.effective.slice(0,7),e)
    add(category,e.kind==='transfer'?'-':e.group,e)
    add(account,e.attributedAccount??'-',e)
    if(!e.tags.length)add(tag,'-',e)
    else for(const id of new Set(e.tags))add(tag,id,e)
  }
  const table=(m:Map<string,Totals>,name:(id:string)=>string)=>[...m].map(([id,t])=>({id,label:name(id),...t}))
  return {
    month:table(month,id=>id).sort((a,b)=>b.id.localeCompare(a.id)),
    category:table(category,id=>id==='-'?'不计收支':lookup(catalog.categories,id)),
    account:table(account,id=>lookup(catalog.accounts,id)),
    tag:table(tag,id=>id==='-'?'无标签':lookup(catalog.tags,id))
  }
}
export interface Part extends Totals { id:string; label:string; value:number; color:string }
export function breakdown(rows:Row[], c:Catalog, mode:'expense'|'income'='expense', parent?:string, byAccount=false) {
  const parts=new Map<string,Part>()
  for(const row of rows) {
    if(!row[mode] || (parent&&row.group!==parent)) continue
    const id=byAccount?(row.attributedAccount??'-'):parent ? row.category : row.group
    let p = parts.get(id)
    if(!p) {
      const cat=c.categories.find(k=>k.id===id)
      p={...emptyTotals(),id,label:byAccount?lookup(c.accounts,id):parent===id?'未细分':cat?.name??'其他',color:cat?.color??'#729693',value:0}
      parts.set(id,p)
    }
    include(p,row)
    p.value=p[mode]
  }
  return [...parts.values()].sort((a,b)=>b.value-a.value)
}
export function segments(rows:Row[], r:Range) {
  const n=days(r.start,r.end)
  const step = n<=31 ? 'day':n<=100?'week':n<=731?'month':'year'
  const results: (Totals & Range & {label:string})[] = []
  let start=r.start
  while(start<=r.end) {
    const next= step==='day'?addDays(start,1):step==='week'?addDays(start,7):step==='month'?addMonths(start.slice(0,7)+'-01',1):addMonths(start.slice(0,4)+'-01-01',12)
    const end=next>r.end?r.end:addDays(next,-1)
    const label=step==='day'&&r.start.slice(0,7)===r.end.slice(0,7)?Number(start.slice(-2))+'日':
      step==='year'?start.slice(0,4):step==='month'?(r.start.slice(0,4)===r.end.slice(0,4)?Number(start.slice(5,7))+'月':start.slice(2,7).replace('-','/')):start.slice(5).replace('-','/')
    results.push({...emptyTotals(),start,end,label})
    start=next
  }
  for (const e of rows) {
    if(e.effective<r.start||e.effective>r.end)continue
    const point=step==='day'?results[days(r.start,e.effective)-1]:results.find(p=>p.start<=e.effective&&p.end>=e.effective)
    if(point) include(point,e)
  }
  return results
}
export function change(value:number, base:number, available:boolean) {
  if (!available) return '暂无可比记录'
  const diff=value-base
  return !diff?'持平':(diff>0?'↑ ':'↓ ')+(base<=0 ? '¥'+(Math.abs(diff)/100).toFixed(2) : (Math.abs(diff)*100/base).toFixed(1)+'%')
}
export function differences(current:Row[], prior:Row[], c:Catalog) {
  const a = breakdown(current,c)
  const b = breakdown(prior,c)
  const ids=new Set([...a,...b].map(p=>p.id))
  return [...ids].map(id=>{
    const value=a.find(p=>p.id===id)?.value??0
    const base=b.find(p=>p.id===id)?.value??0
    return {id,label:lookup(c.categories,id),value,base,delta:value-base}
  }).sort((x,y)=>Math.abs(y.delta)-Math.abs(x.delta))
}
