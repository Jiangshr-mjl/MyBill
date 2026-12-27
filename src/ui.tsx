import { useEffect, useRef, useState, useId } from 'react'
import type { ReactNode, FormEvent } from 'react'
import {
  ArrowLeft,ChevronLeft,ChevronRight,X,Check,ChevronDown,Ellipsis,
  Utensils,House,CarFront,ShoppingBag,Clapperboard,BookOpen,HeartPulse,BriefcaseBusiness,
  ArrowRightLeft,Gift,CircleAlert,Eye,EyeOff,ReceiptText,Plus
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { addDays,addMonths,categoryOf,days,focusDate,flowLabel,isDate,lookup,money,period,rangeLabel,rootId,shift,yuan } from '../shared/model.ts'
import type { Catalog, Entry, Filter, Interval, Item, Range } from '../shared/model.ts'
import type { Row } from '../shared/report.ts'
import { useApp } from './context.ts'
import { client, problem } from './client.ts'

export const icons:Record<string,LucideIcon>={food:Utensils,home:House,traffic:CarFront,shop:ShoppingBag,play:Clapperboard,study:BookOpen,other:Ellipsis,medical:HeartPulse,salary:BriefcaseBusiness,bonus:Gift,transfer:ArrowRightLeft}
export const names:Record<Interval,string>={day:'日',week:'周',month:'月',year:'年',custom:'自定义'}
export const dayText=(d:string)=>Number(d.slice(5,7))+'月'+Number(d.slice(8))+'日'
export const shortDay=(d:string,now:string)=>d===now?'今天':d.slice(0,4)===now.slice(0,4)?dayText(d):d
export const timeText=(ms:number)=>new Date(ms).toLocaleString('zh-CN',{hour12:false,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
export const inputDate=(d:string)=>d.replaceAll('-','.')
export function titleOf(e:Entry,c:Catalog){
  return e.title||(e.kind==='refund'?'消费退款':e.kind==='transfer'?'不计收支':lookup(c.categories,e.category))
}
export function IconTile({category,kind,small}:{category:string;kind?:string;small?:boolean}){
  const {s}=useApp(),c=s.catalog
  const k=categoryOf(c,rootId(c,category))
  const icon=kind==='transfer'?'transfer':k?.icon||'other'
  const Icon=icons[icon]??Ellipsis
  return <span className={'icon-tile'+(small?' small':'')} aria-hidden="true"><Icon size={small?17:19}/></span>
}
export function Price({cents,compact=false,sign=false}:{cents:number;compact?:boolean;sign?:boolean}){
  const {hidden}=useApp()
  const value=hidden?'••••':(sign&&cents>0?'+':'')+yuan(cents,compact)
  return <span className={'price'+(value.length>=11?' long-price':'')+(value.length>=15?' extra-long':'')}>{value}</span>
}
export function EntryPrice({e}:{e:Entry}){
  const {hidden}=useApp()
  return <span className={'line-amount '+e.kind+(!hidden&&e.cents>=100_000_000?' large':'')}>{hidden?'••••':(e.kind==='expense'?'−':e.kind==='transfer'?'':'+')+'¥'+money(e.cents)}</span>
}
export function Dialog({title,children,onClose,wide,detail=false,back,busy}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean;detail?:boolean;back?:()=>void;busy?:boolean}){
  const ref=useRef<HTMLDialogElement>(null)
  const titleId=useId()
  useEffect(()=>{
    const el=ref.current!
    const last=document.activeElement
    el.showModal()
    const first=el.querySelector<HTMLElement>('[data-first]')
    first?.focus()
    const overflow=document.body.style.overflow
    document.body.style.overflow='hidden'
    return ()=>{
      el.close()
      document.body.style.overflow=overflow
      if(last instanceof HTMLElement&&last.isConnected)last.focus({preventScroll:true})
    }
  },[])
  return <dialog className={(wide?'wide ':'')+(detail?'drawer':'')} aria-labelledby={titleId} ref={ref}
    onCancel={e=>{e.preventDefault();if(!busy)onClose()}}
    onClick={e=>{
      if(busy||e.target!==ref.current)return
      const box=ref.current!.getBoundingClientRect()
      if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)onClose()
    }}>
    <div className="modal-inner"><header className="modal-head">
      {back&&<button aria-label="返回" className="icon-btn" onClick={back}><ArrowLeft/></button>}
      <h2 id={titleId}>{title}</h2>
      <button type="button" disabled={busy} className="icon-btn" onClick={onClose} aria-label="关闭"><X/></button>
    </header>{children}</div>
  </dialog>
}
export function useTask(){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const lock=useRef(false)
  async function run(fn:()=>unknown|Promise<unknown>){
    if(lock.current)return
    lock.current=true
    setError('');setBusy(true)
    try{await fn()}catch(e){setError(problem(e))}finally{lock.current=false;setBusy(false)}
  }
  return {error,busy,run,setError}
}
export function ErrorLine({message}:{message?:string}){
  return message?<p className="error-line" role="alert"><CircleAlert size={16}/>{message}</p>:null
}
export function Empty({title='没有符合条件的记录',text,children}:{title?:string;text?:string;children?:ReactNode}){
  return <div className="empty"><ReceiptText size={31} strokeWidth={1.5}/><strong>{title}</strong>{text&&<p>{text}</p>}{children}</div>
}
export function AmountToggle(){
  const {hidden,toggleHidden}=useApp()
  const text=hidden?'显示金额':'隐藏金额'
  const Icon=hidden?EyeOff:Eye
  return <button className="icon-btn visibility" title={text} aria-label={text} onClick={toggleHidden}><Icon size={18}/></button>
}
export function ActionAdd({first=false}:{first?:boolean}){
  const {show}=useApp()
  return <button className="button primary add" aria-keyshortcuts="Alt+N" title="记一笔 (Alt + N)" onClick={()=>show({type:'form'})}>
    <Plus size={19}/>{first?'记第一笔':'记一笔'}
  </button>
}
export function Segments<T extends string>({options,onChange,value,label}:{options:readonly (readonly [T,string])[];onChange:(v:T)=>void;value:T;label:string}){
  return <div role="group" aria-label={label} className="segmented">
    {options.map(([key,name])=><button type="button" key={key} aria-pressed={key===value} onClick={()=>onChange(key)}>{name}</button>)}
  </div>
}
export function ChoiceGroup({items,value,onChange,label}:{items:Item[];value?:string[];onChange:(ids:string[])=>void;label:string}){
  const ids=value??[]
  return <div className="choices" role="group" aria-label={label}>
    {items.map(i=><button type="button" key={i.id} aria-pressed={ids.includes(i.id)} onClick={()=>onChange(ids.includes(i.id)?ids.filter(v=>v!==i.id):[...ids,i.id])}>
      {ids.includes(i.id)&&<Check size={14}/>}{i.name}{i.disabled?'（停用）':''}
    </button>)}
  </div>
}
export function Dates(){
  const {route,today,update,dateChoice,chooseDate}=useApp()
  const {interval,filter,page}=route
  const focus=focusDate(filter,today,route.focusDate)
  const move=(d:number)=>{
    const next=shift(interval,filter,d)
    if(isDate(next.start)&&isDate(next.end)){
      const anchor=interval==='year'||interval==='month' ? addMonths(focus,d*(interval==='year'?12:1)) : addDays(focus,d*days(filter.start,filter.end))
      update(next,interval,anchor)
    }
  }
  const label=rangeLabel(filter,interval)
  return <>
    <div className="date-nav">
      <button className="icon-btn" aria-label="上一期" onClick={()=>move(-1)}><ChevronLeft size={16}/></button>
      <button className="date-label" aria-label={'选择日期 '+label} onClick={()=>chooseDate(interval)}>{label}<ChevronDown size={13}/></button>
      <button className="icon-btn" aria-label="下一期" onClick={()=>move(1)}><ChevronRight size={16}/></button>
    </div>
    {dateChoice&&<DateDialog initial={filter} focus={focus} type={dateChoice} onlyMonth={page==='home'} now={today} close={()=>chooseDate()} save={(r,t,pivot)=>{update(r,t,pivot);chooseDate()}}/>}
  </>
}
function DateDialog({initial,focus,type,onlyMonth,now,save,close}:{initial:Range;focus:string;type:Interval;onlyMonth:boolean;now:string;save:(r:Range,t:Interval,pivot?:string)=>void;close:()=>void}){
  const [t,setT]=useState(type),[from,setFrom]=useState(type==='week'?focus:initial.start),[to,setTo]=useState(initial.end)
  const [year,setYear]=useState(Number(initial.start.slice(0,4)))
  const input=(e:FormEvent)=>{
    e.preventDefault()
    if(isDate(from)&&isDate(to)&&(t!=='custom'||from<=to))save(period(t,from,to),t,from)
  }
  const quick=(n:number)=>save(period('month',year+'-'+String(n).padStart(2,'0')+'-01'),'month')
  return <Dialog title="选择日期" onClose={close}>
    <form onSubmit={input}>
      <div className="modal-body stack">
        {!onlyMonth&&<Segments label="时间范围" value={t} options={(Object.keys(names) as Interval[]).map(k=>[k,names[k]] as const)} onChange={setT}/>}
        {t==='month'||t==='year'?<>
          <div className="row split">
            <button type="button" className="icon-btn" disabled={year<=1900} onClick={()=>setYear(year-1)} aria-label="上一年"><ChevronLeft/></button>
            <strong>{year} 年</strong>
            <button type="button" className="icon-btn" disabled={year>=2199} onClick={()=>setYear(year+1)} aria-label="下一年"><ChevronRight/></button>
          </div>
          {t==='month'?<div className="months">{Array.from({length:12},(_,i)=><button type="button" key={i}
            aria-pressed={Number(from.slice(5,7))===i+1&&Number(from.slice(0,4))===year} onClick={()=>quick(i+1)}>{i+1}月</button>)}</div>:
            <button type="button" className="button primary" onClick={()=>save(period(t,year+'-01-01'),t)}>查看 {year} 年</button>}
        </>:<>
          <label>{t==='custom'?'开始日期':'选择一天'}<input type="date" required min="1900-01-01" max="2199-12-31" value={from} onChange={e=>setFrom(e.target.value)}/></label>
          {t==='custom'&&<label>结束日期<input type="date" required min={from} max="2199-12-31" value={to} onChange={e=>setTo(e.target.value)}/></label>}
        </>}
      </div>
      <footer className="modal-actions"><button type="button" className="text-btn" onClick={()=>save(period('month',now),'month',now)}>回到本月</button>
        {t!=='month'&&t!=='year'&&<button className="button primary">应用日期</button>}</footer>
    </form>
  </Dialog>
}
export function EntriesList({rows,short=false}:{rows:Row[];short?:boolean}){
  const {s,show,today}=useApp(),c=s.catalog
  return <div className={'ledger-list'+(short?' short':'')}>
    <div className="ledger-head"><span>收支项目</span><span>分类</span><span>账户</span><span>日期</span><span>金额</span><span/></div>
    {rows.map((e,i)=>{
      const note=e.kind==='refund'&&e.date!==e.effective
      return <div key={e.id}>
        {!short&&rows[i-1]?.effective!==e.effective&&<div className="day-divider">{shortDay(e.effective,today)}</div>}
        <button className="ledger-line" onClick={()=>show({type:'detail',id:e.id})}>
          <span className="line-title"><IconTile category={e.category} kind={e.kind}/>
            <span className="line-name"><strong>{titleOf(e,c)}</strong>
              <span className="line-sub">{e.kind==='transfer'?flowLabel.transfer:lookup(c.categories,e.category)} · {lookup(c.accounts,e.attributedAccount)}{short&&<span className="line-when"> · {shortDay(e.effective,today)}</span>}</span>
              {note&&<small className="cash-date">到账 {shortDay(e.date,today)}</small>}</span>
            {e.tags.length>0&&<small className="tag">{lookup(c.tags,e.tags[0])}{e.tags.length>1?' +'+(e.tags.length-1):''}</small>}
          </span>
          <span className="line-desktop">{e.kind==='transfer'?flowLabel.transfer:lookup(c.categories,e.group)}</span>
          <span className="line-desktop">{lookup(c.accounts,e.attributedAccount)}</span>
          <span className="line-desktop">{shortDay(e.effective,today)}{note&&<small>到账 {shortDay(e.date,today)}</small>}</span>
          <span className="line-value"><EntryPrice e={e}/>{(e.kind==='refund'||e.kind==='transfer')&&<small>{flowLabel[e.kind]}</small>}</span>
          <ChevronRight className="line-more" size={16}/>
        </button>
      </div>
    })}
  </div>
}
export const recent=(a:Row,b:Row)=>b.effective.localeCompare(a.effective)||b.created-a.created||a.id.localeCompare(b.id)
export function clearFilter(f:Filter): Filter { return {start:f.start,end:f.end,view:f.view,exactCategory:false,kind:'',search:'',categories:[],accounts:[],tags:[]} }
export function offlineWarn(){ client.notice('此操作需要连接本机服务') }
