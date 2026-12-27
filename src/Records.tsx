import { useMemo, useState } from 'react'
import { Search, SlidersHorizontal, X, ArrowLeft, ArrowDownUp, ChevronRight } from 'lucide-react'
import { useApp, useSelection } from './context.ts'
import { personal } from './mode.ts'
import { aggregate, rowsFor, select } from '../shared/report.ts'
import { accountsOf, flowLabel, focusDate, hierarchy, lookup, period } from '../shared/model.ts'
import type { Filter, Interval } from '../shared/model.ts'
import { EntriesList, Price, Dialog, ChoiceGroup, Segments, Empty, clearFilter, recent, names } from './ui.tsx'
export function FilterDialog(){
  const {route,s,show,update,rows}=useApp()
  const c=s.catalog
  const [f,set]=useState<Filter>(route.filter)
  const source=useMemo(()=>f.view===route.filter.view?rows:rowsFor(s.entries,c,f.view),[c,s.entries,f.view,rows,route.filter.view])
  const count=select(source,c,f).length
  const close=()=>show()
  return <Dialog title="筛选收支" onClose={close}>
    <div className="modal-body stack filter-sheet">
      <label>统计口径<select value={f.view} onChange={e=>set({...f,view:e.target.value as Filter['view']})}>
        <option value="cash">实际资金流水 · 按退款日</option><option value="cost">最终消费成本 · 按原消费日</option>
      </select></label>
      <div><h3>收支类型</h3><div className="choices">
        {([['','全部'],['net','净支出'],['expense','原支出'],['income','收入'],['refund','退款'],['transfer','不计收支']] as const).map(([kind,label])=>
          <button type="button" key={label} aria-pressed={(f.kind||'')===kind} onClick={()=>set({...f,kind})}>{label}</button>)}
      </div></div>
      <div className="filter-categories"><h3>分类</h3><ChoiceGroup label="分类" items={c.categories.filter(k=>!k.parent)} value={f.categories}
        onChange={categories=>set({...f,categories,exactCategory:false})}/>
        <details className="subfold"><summary>展开二级分类</summary>
          <ChoiceGroup label="二级分类" items={c.categories.filter(k=>k.parent)} value={f.categories} onChange={categories=>set({...f,categories,exactCategory:false})}/>
        </details>
      </div>
      <div><h3>账户</h3><ChoiceGroup label="账户" items={accountsOf(c)} value={f.accounts} onChange={accounts=>set({...f,accounts})}/></div>
      <div className="filter-tags"><h3>标签</h3><ChoiceGroup label="标签" items={c.tags} value={f.tags} onChange={tags=>set({...f,tags})}/>
        {!personal&&<p className="subtle">同组条件满足任一项，跨组条件需同时满足。</p>}</div>
    </div>
    <div className="modal-actions"><button className="text-btn" onClick={()=>set(clearFilter(f))}>重置条件</button>
      <span className="filter-count" role="status">符合 {count} 笔</span>
      <button className="button primary" onClick={()=>{update(f);close()}}>应用筛选</button></div>
  </Dialog>
}
export function FilterBar({analysis=false}:{analysis?:boolean}){
  const {route,update,show,back,today,s,chooseDate}=useApp()
  const {filter:f,interval}=route,c=s.catalog
  const chips:[string,Partial<Filter>][]=[]
  if(f.kind)chips.push([f.kind==='net'?'净支出':f.kind==='expense'?'原支出':flowLabel[f.kind],{kind:''}])
  for(const field of ['categories','accounts','tags'] as const)for(const id of f[field]??[]){
    const title=field==='categories'?hierarchy(c,id)+(f.exactCategory?' · 未细分':''):lookup(c[field],id)
    chips.push([({categories:'分类',accounts:'账户',tags:'标签'}[field])+' · '+title,{[field]:f[field]!.filter(i=>i!==id)}])
  }
  const options=(Object.keys(names) as Interval[]).map(k=>[k,names[k]] as const)
  return <>
    <div className={'tools '+(analysis?'analysis-tools':'')}>
      {route.drill&&<button className="text-btn route-back" aria-label="返回上一级" onClick={back}>
        <ArrowLeft size={17}/>返回{route.origin==='analysis'?'消费分析':route.origin==='home'?'账本概览':'上一级'}
      </button>}
      {analysis?<Segments value={interval} options={options} label="分析周期" onChange={k=>{
        if(k==='custom'){chooseDate(k);return}
        const anchor=focusDate(f,today,route.focusDate)
        update(period(k,anchor),k)
      }}/>:
        <div className="search"><Search size={18}/><input type="search" maxLength={100} value={f.search??''}
          aria-label="搜索收支" placeholder={route.drill?'搜索明细':'搜索项目、分类、标签或金额'} onChange={e=>update({search:e.target.value})}/></div>}
      <div className="tools-end">
        <select aria-label="退款统计口径" value={f.view} onChange={e=>update({view:e.target.value as Filter['view']})}>
          <option value="cash">实际流水 · 退款按到账日</option><option value="cost">消费成本 · 退款按原消费日</option>
        </select>
        <button className={'button filter-trigger'+(chips.length?' applied':'')} aria-label="筛选" onClick={()=>show({type:'filters'})}><SlidersHorizontal size={16}/>筛选{chips.length>0?' ('+chips.length+')':''}</button>
      </div>
    </div>
    {(chips.length>0||analysis&&f.search)&&<div className="active-filters">
      {chips.map(([label,change],i)=><button key={i} aria-label={'移除'+label} onClick={()=>update(change)}><span>{label}</span><X size={14}/></button>)}
      {analysis&&f.search&&<button onClick={()=>update({search:''})}><span>搜索 · {f.search}</span><X size={14}/></button>}
      <button className="text-btn" onClick={()=>update(clearFilter(f))}>清除筛选</button>
    </div>}
  </>
}
export function Records(){
  const {filtered,route,update,go}=useApp()
  const [sort,setSort]=useSelection('sort','date')
  const [limit,setLimit]=useSelection('limit',50)
  const t=aggregate(filtered)
  const sorted=[...filtered].sort(sort==='asc'?(a,b)=>recent(b,a):sort==='amount'?(a,b)=>b.cents-a.cents||recent(a,b):recent)
  return <>
    <FilterBar/>
    <section className="panel ledger-panel all">
      <div className="ledger-count">
        <button className="count-button" onClick={()=>go('analysis',route.filter,route.interval)}>共 {t.count} 笔 <ChevronRight size={14}/></button>
        <dl className="amount-strip">
          <div><dt>收入</dt><dd><Price cents={t.income}/></dd></div>
          <div><dt>支出</dt><dd><Price cents={t.expense}/></dd></div>
          <div><dt>结余</dt><dd><Price cents={t.balance}/></dd></div>
        </dl>
        <label className="sort"><ArrowDownUp size={15}/><select aria-label="排序" value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="date">日期从新到旧</option><option value="asc">日期从旧到新</option><option value="amount">金额从高到低</option>
        </select></label>
      </div>
    {sorted.length?<EntriesList rows={sorted.slice(0,limit)} short={sort==='amount'}/>:<Empty><button className="text-btn" onClick={()=>update(clearFilter(route.filter))}>清除筛选</button></Empty>}
      {sorted.length>limit&&<button className="button more" onClick={()=>setLimit(limit+50)}>再显示 50 笔</button>}
    </section>
  </>
}
