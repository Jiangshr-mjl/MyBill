import { ChevronRight } from 'lucide-react'
import { useApp, useSelection } from './context.ts'
import { personal } from './mode.ts'
import { change, select, aggregate, differences } from '../shared/report.ts'
import { comparison, isDate, rootId } from '../shared/model.ts'
import type { Row } from '../shared/report.ts'
import type { Range } from '../shared/model.ts'
import { Composition, Trend } from './Overview.tsx'
import { FilterBar } from './Records.tsx'
import { clearFilter, Empty, inputDate, Price, Segments } from './ui.tsx'

const span=(r:Range)=>inputDate(r.start)+(r.start===r.end?'':' – '+inputDate(r.end))
export function Insights(){
  const {s,rows,filtered,today,route,drill,update,hidden}=useApp()
  const {interval,filter:f}=route
  const expenseKind=f.kind==='expense'||f.kind==='refund'?f.kind:'net'
  const canShow=(key:'expense'|'income'|'balance')=>key==='balance'||!f.kind||
    (key==='income'?f.kind==='income':f.kind!=='income'&&f.kind!=='transfer')
  const now={start:f.start,end:f.start<=today&&today<f.end?today:f.end}
  const currentRows=select(rows,s.catalog,{...f,...now})
  const total=aggregate(filtered), current=aggregate(currentRows)
  const compare=[false,true].map(year=>{
    const range=comparison(interval,f,today,year)
    const selected=isDate(range.start)&&isDate(range.end)?select(rows,s.catalog,{...f,...range}):[]
    return {label:year?'同比':'环比',range,selected,stats:aggregate(selected),available:!!selected.length}
  })
  const missing=compare.filter(item=>!item.available).map(item=>item.label)
  return <>
    <FilterBar analysis/>
    <section className="panel insights-summary">
      <div className="section-head"><h2>收支概况</h2><button className="text-btn" onClick={()=>drill({})}>{total.count} 笔明细 <ChevronRight size={16}/></button></div>
      <div className="metrics">
        {([['expense','支出'],['income','收入'],['balance','结余']] as const).map(([key,label])=>
          <div className={key} key={key}>
            <button disabled={!canShow(key)} onClick={()=>drill(key==='balance'?{}:{kind:key==='income'?'income':expenseKind})}>
              <span>{label}</span><Price cents={total[key]}/></button>
            {compare.filter(item=>item.available).map(item=><button className="delta" key={item.label} disabled={!item.available||!canShow(key)} onClick={()=>drill({...item.range,kind:key==='balance'?f.kind:key==='income'?'income':f.kind==='expense'||f.kind==='refund'?f.kind:'net'},'custom')}>
              <span>{item.label}</span><span>{hidden?'••••':change(current[key],item.stats[key],item.available)}</span>
            </button>)}
          </div>
        )}
      </div>
      {missing.length>0&&<p className="missing-base">{missing.join('、')}暂无可比记录</p>}
      <details className="comparisons"><summary>比较日期与退款口径</summary>
        <p>本期对比截至 {inputDate(now.end)}，{f.view==='cash'?'退款按实际到账日冲减支出。':'退款按原消费日期和原账户冲减支出。'}</p>
        {compare.map(item=><p key={item.label}>{item.label}　{span(item.range)}　{item.available?<Price cents={item.stats.expense}/>: '暂无可比记录'} {item.available&&'支出'}</p>)}
        {!personal&&<p>基期不大于零时展示金额差。短月和闰日按可用的实际日期比较。</p>}
      </details>
    </section>
    {filtered.length?<div className="insight-grid">
      <Trend key={'trend-'+(f.kind||'')} rows={filtered} range={f} interval={interval}/>
      <Composition key={'parts-'+(f.kind||'')+'-'+(f.categories??[]).join(',')} rows={filtered} analysis/>
      <section className="panel top-expenses">
          <div className="section-head"><h2>大额支出</h2><button disabled={!canShow('expense')||f.kind==='refund'} onClick={()=>drill({kind:'expense'})} className="text-btn">查看明细<ChevronRight size={16}/></button></div>
          <Ranked/>
      </section>
    </div>:<section className="panel"><Empty><button className="text-btn" onClick={()=>update(clearFilter(f))}>清除筛选</button></Empty></section>}
    {filtered.some(r=>r.expense!==0)&&<Changes current={currentRows} now={now} compare={compare}/>}
  </>
}
function Changes({current,now,compare}:{current:Row[];now:Range;compare:{label:string;range:Range;selected:Row[]}[]}){
  const {s,route,drill,hidden}=useApp()
  const [kind,setKind]=useSelection<'prior'|'year'>('comparison','prior')
  const base=compare[kind==='prior'?0:1]
  const parts=differences(current,base.selected,s.catalog)
  const diff=parts.reduce((a,p)=>a+p.delta,0)
  const f=route.filter
  function open(id:string,r:Range) {
    const categories=f.categories?.length?f.categories.filter(k=>rootId(s.catalog,k)===id):[id]
    drill({...r,categories,kind:f.kind==='refund'||f.kind==='expense'?f.kind:'net'},'custom')
  }
  return <section className="panel changes">
    <div className="section-head"><h2>分类支出变化</h2><Segments label="比较方式" options={[['prior','环比'],['year','同比']]} value={kind} onChange={setKind}/></div>
    <p className="subtle compared-periods"><span>本期 {span(now)}</span><span>对比 {span(base.range)}</span></p>
    {base.selected.length>0?<><div className="changes-grid changes-head"><span>分类</span><span>本期</span><span>对比期</span><span>增减额</span></div>
      {parts.map(p=><div key={p.id} className="changes-grid">
        <strong>{p.label}</strong>
        <button onClick={()=>open(p.id,now)} aria-label={p.label+'本期明细'}><Price cents={p.value}/></button>
        <button onClick={()=>open(p.id,base.range)} aria-label={p.label+'对比期明细'}><Price cents={p.base}/></button>
        <span className={hidden||!p.delta?'':p.delta>0?'increase':'decrease'}>{!hidden&&p.delta>0?'+':''}<Price cents={p.delta}/></span>
      </div>)}
      <div className="changes-grid"><strong>合计</strong><Price cents={aggregate(current).expense}/><Price cents={aggregate(base.selected).expense}/><strong>{!hidden&&diff>0?'+':''}<Price cents={diff}/></strong></div></>:<p className="subtle">暂无可比记录</p>}
  </section>
}
function Ranked(){
  const {filtered,show,s}=useApp()
  const rows=filtered.filter(r=>r.kind==='expense').sort((a,b)=>b.cents-a.cents).slice(0,5)
  return rows.length?<div className="ranked">{rows.map((r,i)=>
    <button key={r.id} onClick={()=>show({type:'detail',id:r.id})}>
      <span>{i+1}</span><strong>{r.title||s.catalog.categories.find(c=>c.id===r.category)?.name}</strong><small>{r.date}</small><Price cents={r.cents}/>
    </button>)}</div>:<p className="subtle">没有符合条件的支出</p>
}
