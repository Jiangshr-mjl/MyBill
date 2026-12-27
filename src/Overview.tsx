import { useState, useRef, useLayoutEffect } from 'react'
import { ChevronRight, ChevronLeft, ArrowLeft, ChartNoAxesCombined } from 'lucide-react'
import { useApp, useSelection } from './context.ts'
import { phone,personal } from './mode.ts'
import { useVault } from './vault.ts'
import { aggregate, breakdown, segments } from '../shared/report.ts'
import type { Row, Part } from '../shared/report.ts'
import { money, yuan, lookup } from '../shared/model.ts'
import type { Range, Interval } from '../shared/model.ts'
import { Empty, Price, EntriesList, Segments, ActionAdd, recent, dayText } from './ui.tsx'

type Mode='income'|'expense'
const dimensions=[['expense','支出'],['income','收入']] as const
export function Overview({label}:{label:string}){
  const {s,status,filtered,show,go,drill,route,hidden}=useApp()
  const vault=useVault()
  const backupError=personal?vault.warning??vault.config?.error:s.backup.error
  const t=aggregate(filtered)
  const f=route.filter
  const large=!hidden&&Math.max(Math.abs(t.balance),t.income,Math.abs(t.expense))>=100_000_000
  const balance=money(t.balance)
  return <>
    <div className="overview-grid">
      <section className={'balance-panel'+(large?' wide-amount':'')}>
        <div className="balance-main">
          <div className="balance-hd"><span>{label}结余</span>{f.view==='cost'&&<small>最终消费成本</small>}</div>
          <button className={'balance-num'+(!hidden&&balance.length>=17?' extra-long':'')}
            onClick={()=>drill({})} aria-label={'查看'+label+'收支明细'}>
            {!hidden&&<span>{t.balance<0?'−':''}¥</span>}{hidden?'••••••':balance}
          </button>
        </div>
        <div className="balance-split">
          <button onClick={()=>drill({kind:'income'})}><span className="balance-caption">收入</span><Price cents={t.income}/></button>
          <button onClick={()=>drill({kind:'net'})}><span className="balance-caption out">{!hidden&&t.expense<0?'净支出':'支出'}</span><Price cents={t.expense}/></button>
        </div>
      </section>
      {filtered.length>0?<div className="home-columns">
        <section className="panel ledger-panel recent">
          <div className="section-head"><h2>最近收支</h2>
            <button className="text-btn" onClick={()=>drill({})}>全部明细 </button></div>
          <EntriesList short rows={[...filtered].sort(recent).slice(0,7)}/>
        </section>
        <div className="home-charts">
          <Trend rows={filtered} range={f} interval="month" compact/>
          <Composition rows={filtered}/>
        </div>
      </div>:<section className="panel starter">
        <Empty title={s.entries.some(e=>!e.deleted)?'这个月还没记账':'从第一笔收支开始'} text={personal?undefined:'记下金额和分类，就可以查看消费趋势。'}>
          <ActionAdd first/>
          <div className="starter-links">
            <button className="text-btn" onClick={()=>go('accounts')}>设置常用账户</button>
            {personal&&!status.paired&&!s.entries.length&&<button className={'text-btn'+(phone?'':' mobile-install')} onClick={()=>go('sync')}>
              {phone?'连接电脑，扫码配对':'安装到安卓手机'}</button>}
          </div>
        </Empty>
      </section>}
    </div>
    {backupError&&<button onClick={()=>go('backup')} className="notice-line">{personal?'备份未完成，查看原因':backupError}<ChevronRight size={16}/></button>}
    {!personal&&!s.entries.length&&<button className="text-btn" onClick={()=>show({type:'install'})}>查看安装与离线说明</button>}
  </>
}

// Abbreviate axis ticks only. The selected point always exposes the exact amount.
function tick(v:number){
  const unit=Math.abs(v)>=1e8?1e8:Math.abs(v)>=1e4?1e4:1
  const amount=Number((Math.abs(v)/unit).toFixed(3))
  return (v<0?'−':'')+amount+(unit===1e8?'亿':unit===1e4?'万':'')
}

export function Trend({rows,range,interval,compact=false}:{rows:Row[];range:Range;interval:Interval;compact?:boolean}){
  const {drill,today,hidden,route}=useApp()
  const [mode,setMode]=useSelection<Mode>('trend',route.filter.kind==='income'?'income':'expense')
  const [over,setOver]=useState<number|null>(null)
  const [cursor,saveCursor]=useSelection<{domain:string;index:number}|undefined>('trendPoint',undefined)
  const domain=[mode,range.start,range.end].join('/')
  const touch=!hidden&&cursor?.domain===domain?cursor.index:null
  const setTouch=(index:number|null)=>saveCursor(index===null?undefined:{domain,index})
  const area=useRef<HTMLDivElement>(null)
  const tapping=useRef(false)
  const [width,setWidth]=useState(360)
  useLayoutEffect(()=>{
    const target=area.current
    if(!target)return
    const listener=new ResizeObserver(([entry])=>setWidth(Math.max(168,Math.floor(entry.contentRect.width))))
    listener.observe(target)
    return ()=>listener.disconnect()
  },[])
  useLayoutEffect(()=>{setOver(null)},[domain,hidden])
  const parts=segments(rows,range)
  const toDate=today>=range.start&&today<range.end?today:range.end
  const values=parts.map(p=>p[mode]/100)
  const high=Math.max(0,...values),low=Math.min(0,...values)
  const rough=Math.max((high-low)/3,0.01)
  const mag=Math.pow(10,Math.floor(Math.log10(rough)))
  const step=Math.max(.01,Math.ceil(([1,1.5,2,2.5,3,4,5,6,8,10].find(t=>t*mag>=rough)??10)*mag*100)/100)
  const max=high===0&&low===0?3*step:Math.ceil(high/step)*step
  const min=Math.floor(low/step)*step
  const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>Math.round((max-step*i)*100)/100)
  const pad=14+Math.max(...ticks.map(v=>tick(v).length))*8
  const w=width-pad-9,h=compact?116:150,height=h+42
  const x=(i:number)=>parts.length===1?pad+w/2:pad+i*w/(parts.length-1)
  const y=(v:number)=>10+(max-v)*h/(max-min||1)
  const pts=parts.map((p,index)=>({x:x(index),y:y(values[index]),p,index})).filter(o=>o.p.start<=toDate||o.p.count)
  const path=pts.map(({x,y},i)=>i?'L'+x+' '+y:'M'+x+' '+y).join(' ')
  const active=pts.find(o=>o.index===(touch??over))
  const stride=Math.max(1,Math.ceil((parts.length-1)/Math.max(2,Math.floor(w/54))))
  const open=(i:number)=>{
    const p=parts[i]
    drill({start:p.start,end:p.end,kind:mode==='income'?'income':route.filter.kind==='refund'||route.filter.kind==='expense'?route.filter.kind:'net'},p.start===p.end?'day':'custom')
  }
  const total=aggregate(rows)
  const dayOnly=interval==='day'||range.start===range.end
  const chart=!hidden&&(high!==0||low!==0)&&!dayOnly
  const selected=touch!==null?parts[touch]:undefined
  return <section className="panel trend-panel">
    <div className="section-head"><h2>{mode==='expense'?'支出':'收入'}趋势</h2>
      <Segments label="趋势类型" options={dimensions} value={mode} onChange={v=>{if(touch!==null)setTouch(null);setMode(v)}}/>
    </div>
    <div className="plot" ref={area} onMouseLeave={()=>setOver(null)}>
      {hidden?<div className="masked">金额已隐藏</div>:high===0&&low===0?<div className="masked">当前范围暂无{mode==='expense'?'支出':'收入'}</div>:
        dayOnly?<button className="day-total" onClick={()=>open(0)}><ChartNoAxesCombined/><span>{dayText(range.start)} 小计</span><Price cents={total[mode]}/><ChevronRight/></button>:
        <>
          <svg viewBox={'0 0 '+width+' '+height} width={width} height={height} role="img" aria-label={(mode==='expense'?'支出':'收入')+'趋势，合计'+yuan(total[mode])}>
            {ticks.map((v,i)=><g key={i}>
              <line x1={pad} x2={pad+w} y1={y(v)} y2={y(v)} stroke={v?'var(--line)':'var(--axis)'} strokeDasharray={v?'3 4':undefined}/>
              <text x={pad-9} y={y(v)+4} textAnchor="end">{tick(v)}</text>
            </g>)}
            {parts.map((p,i)=>(i===0||i===parts.length-1||i%stride===0&&parts.length-1-i>=stride*.95)&&
              <text key={i} x={x(i)} y={height-7} textAnchor={i===parts.length-1?'end':i===0?'start':'middle'}>{p.label}</text>)}
            {pts.length>0&&<>
              <path d={path} fill="none" stroke="var(--green)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              {pts.length===1&&<circle cx={pts[0].x} cy={pts[0].y} r="3.25" fill="var(--green)"/>}
            </>}
            {active&&<g><line x1={active.x} x2={active.x} y1={10} y2={h+10} stroke="var(--green)" strokeDasharray="3 3"/><circle cx={active.x} cy={active.y} r={4.5} fill="var(--green)" stroke="var(--paper)" strokeWidth="2"/></g>}
          </svg>
          <div className="plot-targets" style={{left:pad,right:9}}>
            {parts.map((p,i)=><button key={i} aria-label={p.label+' '+yuan(p[mode])+'，查看明细'}
              style={{left:Math.max(0,i-.5)*100/(parts.length-1)+'%',width:(i===0||i===parts.length-1 ? .5 : 1)*100/(parts.length-1)+'%'}}
              onKeyDown={e=>{
                if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return
                e.preventDefault()
                const next=e.key==='ArrowRight'?e.currentTarget.nextElementSibling:e.currentTarget.previousElementSibling
                if(next instanceof HTMLButtonElement)next.focus()
              }}
              onPointerDown={e=>{tapping.current=e.pointerType==='touch'}}
              onPointerEnter={e=>{if(e.pointerType==='mouse'){if(touch!==null)setTouch(null);setOver(i)}}}
              onFocus={()=>setOver(i)} onBlur={()=>setOver(null)}
              onClick={e=>{
                if(e.detail&&tapping.current&&touch!==i)setTouch(i)
                else open(i)
                tapping.current=false
              }}/>)}
          </div>
          {active&&touch===null&&<div role="status" className="chart-pop" style={active.x>width-188?{right:0}:{left:Math.max(0,active.x-68)}}>
            {active.p.label}　{yuan(active.p[mode])}
          </div>}
        </>}
    </div>
    {chart&&selected&&touch!==null&&<div className="touch-point">
      <button className="icon-btn" aria-label="上一个数据点" disabled={!touch} onClick={()=>setTouch(touch-1)}><ChevronLeft size={18}/></button>
      <button className="text-btn" onClick={()=>open(touch)}>{selected.label} <Price cents={selected[mode]}/> <ChevronRight size={15}/></button>
      <button className="icon-btn" aria-label="下一个数据点" disabled={touch===parts.length-1} onClick={()=>setTouch(touch+1)}><ChevronRight size={18}/></button>
    </div>}
  </section>
}

export function Composition({rows,analysis=false}:{rows:Row[];analysis?:boolean}){
  const {s,drill,go,route,hidden}=useApp()
  const [mode,setMode]=useSelection<Mode>('composition',route.filter.kind==='income'?'income':'expense')
  const [parent,setParent]=useSelection<string|undefined>('parent',undefined)
  const [by,setBy]=useSelection<'category'|'account'>('group','category')
  const c=s.catalog
  const grouped=breakdown(rows,c,mode,parent,by==='account')
  const total=grouped.reduce((sum,p)=>sum+p.value,0)
  const neg=grouped.some(p=>p.value<0)
  const peak=Math.max(1,...grouped.map(p=>Math.abs(p.value)))
  const parts=grouped.length>5&&!analysis&&!neg?[...grouped.slice(0,4),{...grouped[4],id:'__more__',label:'其余 '+(grouped.length-4)+' 类',value:grouped.slice(4).reduce((sum,p)=>sum+p.value,0)}]:grouped
  function choose(p:Part){
    if(!parent&&analysis&&by==='category'&&c.categories.some(k=>k.parent===p.id)) {setParent(p.id);return}
    const type=mode==='income'?'income':route.filter.kind==='expense'||route.filter.kind==='refund'?route.filter.kind:'net'
    const ids=p.id==='__more__'?grouped.slice(4).map(i=>i.id):[p.id]
    if(by==='account')drill({accounts:ids,kind:type})
    else {
      const current=route.filter.categories
      const reduced=!parent&&current?.length?current.filter(id=>ids.includes(id)||c.categories.some(k=>k.id===id&&ids.includes(k.parent??''))):undefined
      drill({categories:reduced?.length?reduced:ids,kind:type,exactCategory:!!parent&&p.id===parent})
    }
  }
  return <section className="panel composition">
    <div className="section-head">
      <h2>{mode==='expense'?'支出':'收入'}{by==='account'?'账户':'构成'}</h2>
      {analysis?<Segments label="构成类型" options={dimensions} value={mode} onChange={v=>{setParent(undefined);setMode(v)}}/>:
        <button className="text-btn" onClick={()=>go('analysis',route.filter,'month')}>查看分析</button>}
    </div>
    {analysis&&<div className="break-tabs"><Segments label="分组依据" options={[['category','按分类'],['account','按账户']]} value={by} onChange={v=>{setBy(v);setParent(undefined)}}/></div>}
    {parent&&<div className="category-path">
      <button className="text-btn" onClick={()=>setParent(undefined)} aria-label="返回一级分类"><ArrowLeft size={16}/>一级分类</button>
      <strong>{lookup(c.categories,parent)}</strong>
      {!!parts.length&&<Price cents={total}/>}
    </div>}
    {!parts.length?<Empty title="当前范围没有对应收支"/>:
      <div className="composition-body">
        {!personal&&neg&&!hidden&&<p className="negative-note">退款超过支出时，净额显示在零线左侧</p>}
        {analysis&&!parent&&<div className="composition-total"><span>合计</span><Price cents={total}/></div>}
        <div className="legend">
          {parts.map(p=>{
            const percent=total>0?p.value*100/total:0
            const length=neg?Math.abs(p.value)*50/peak:percent
            const start=neg?(p.value<0?50-length:50):0
            return <button key={p.id} onClick={()=>choose(p)}
              className={'part'+(hidden?' masked-part':neg?' negative':'')}>
              <span className="part-label">{p.label}</span>
              {!hidden&&<span className="barline" aria-hidden="true">
                <i style={{width:length+'%',left:start+'%'}}/>
              </span>}
              {!hidden&&!neg&&<span className="part-percent">{percent.toFixed(1)}%</span>}
              <Price cents={p.value}/>
            </button>
          })}
        </div>
      </div>}
  </section>
}
