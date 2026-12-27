import { useEffect, useState, useMemo } from 'react'
import { ArrowLeftRight, House, ChartNoAxesColumn, ClipboardCheck, Settings2, CheckCheck, ChevronDown,
  WifiOff, RefreshCw, Plus, FlaskConical, CloudCheck, Bell, BookOpenText, MonitorDown, QrCode, CloudUpload, ArrowRightLeft } from 'lucide-react'
import { useClient } from './client.ts'
import { personal, environment,phone } from './mode.ts'
import { link,useLink } from './link.ts'
import { LocalSync, StorageProblem } from './Devices.tsx'
import { About } from './About.tsx'
import { focusDate,isDate, period,today as getToday } from '../shared/model.ts'
import type { State,Filter, Interval } from '../shared/model.ts'
import { rowsFor, select } from '../shared/report.ts'
import type { Snapshot } from './client.ts'
import { AppContext } from './context.ts'
import type { Page,Modal,Route } from './context.ts'
import { ActionAdd, AmountToggle, Dates, Dialog, ErrorLine } from './ui.tsx'
import { Overview } from './Overview.tsx'
import { FilterDialog, Records } from './Records.tsx'
import { Insights } from './Insights.tsx'
import { Detail, EntryForm } from './Forms.tsx'
import { BookChoice, Install, SyncPage } from './Sync.tsx'
import { Settings } from './Settings.tsx'
import { Requests, Review, Simulator } from './Requests.tsx'

const navigation=[
  ['home','账本概览',House],['entries','收支明细',ArrowLeftRight],
  ['analysis','消费分析',ChartNoAxesColumn],['requests','待确认',ClipboardCheck],['settings','设置',Settings2]
] as const
export default function App(){
  const status=useClient()
  if(status.loading)return <main className="starting" role="status"><img src="/icon.svg" alt="" width="45"/>正在打开本机账本…</main>
  if(status.signIn||!status.book)return <main className="login">
    <section className="panel"><div className="brand"><img src="/icon.svg" alt=""/>MyBill</div><h1>{status.signIn||'进入本机测试'}</h1>{personal?<StorageProblem/>:<BookChoice/>}</section>
  </main>
  return <Workspace key={status.book.book.id} s={status.book} status={status}/>
}
function Workspace({s,status}:{s:State;status:Snapshot}){
  const today=getToday(s.catalog.timeZone)
  const [modal,show]=useState<Modal>()
  const [dateChoice,chooseDate]=useState<Interval>()
  const [hidden,setHidden]=useState(false)
  const init=():Route=>({page:'home',filter:{...period('month',today),view:'cash'},interval:'month',focusDate:today})
  const [route,setRoute]=useState<Route>(()=>history.state?.book===s.book.id?history.state.route:init())
  const page=!s.revision?'sync':route.page
  const f=route.filter
  const rows=useMemo(()=>rowsFor(s.entries,s.catalog,f.view),[s.entries,s.catalog,f.view])
  const filtered=useMemo(()=>select(rows,s.catalog,f),[rows,s.catalog,f])
  const pending=s.proposals.filter(p=>p.state==='pending').length
  function go(target:Page|'accounts'|'backup',filter?:Filter,type?:Interval,drill?:boolean){
    const section=target==='accounts'||target==='backup'?target:undefined
    const p=target==='accounts'||target==='backup'?'settings':target
    const carry=(p==='requests'||p==='analysis'&&page==='entries'||p==='entries'&&page==='analysis')&&!filter
    const group=filter??(carry?f:{...period('month',focusDate(f,today,route.focusDate)),view:f.view})
    if(!isDate(group.start)||!isDate(group.end)||group.start>group.end)return
    const next:Route={page:p,section,interval:type??(carry?route.interval:'month'),filter:group,drill,origin:drill?page:undefined,focusDate:focusDate(group,today,route.focusDate)}
    // Keep keyboard focus by position. No titles, amounts or note text enter browser history.
    const active=document.activeElement
    const returnIndex=drill&&active instanceof HTMLButtonElement&&active.matches(':focus-visible')?
      Array.from(document.querySelectorAll('main button')).indexOf(active):undefined
    history.replaceState({book:s.book.id,selection:history.state?.book===s.book.id?history.state.selection:{},route:{...route,top:scrollY,returnIndex}},'')
    history.pushState({book:s.book.id,route:next},'','#'+p)
    setRoute(next)
    chooseDate(undefined)
    show(undefined)
    window.scrollTo(0,0)
    if(returnIndex!==undefined)requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.tools .route-back')?.focus({preventScroll:true}))
  }
  function update(change:Partial<Filter>,interval?:Interval,focus?:string){
    const filter={...route.filter,...change}
    const next={...route,filter,focusDate:focusDate(filter,today,focus??route.focusDate),interval:interval??route.interval}
    if(!isDate(next.filter.start)||!isDate(next.filter.end)||next.filter.start>next.filter.end)return
    const selection=history.state?.book===s.book.id?{...history.state.selection}:{}
    if(filter.kind!==route.filter.kind){
      for(const key of ['trend','composition','trendPoint','parent'])delete selection[key]
    }
    if(JSON.stringify(filter.categories??[])!==JSON.stringify(route.filter.categories??[]))delete selection.parent
    history.replaceState({book:s.book.id,selection,route:next},'')
    setRoute(next)
  }
  useEffect(()=>{
    const pop=(ev:PopStateEvent)=>{
      const next:Route=ev.state?.book===s.book.id?ev.state.route:init()
      show(undefined)
      chooseDate(undefined)
      setRoute(next)
      requestAnimationFrame(()=>{
        if(next.returnIndex!==undefined)document.querySelectorAll<HTMLButtonElement>('main button')[next.returnIndex]?.focus({preventScroll:true})
        window.scrollTo(0,next.top||0)
      })
    }
    history.scrollRestoration='manual'
    window.addEventListener('popstate',pop)
    return ()=>window.removeEventListener('popstate',pop)
  },[s.book.id])
  const ready=!!s.revision
  useEffect(()=>{
    const add=(event:KeyboardEvent)=>{
      if(!ready||event.defaultPrevented||event.repeat||event.isComposing||
        !event.altKey||event.shiftKey||event.ctrlKey||event.metaKey||event.code!=='KeyN'||
        document.querySelector('dialog[open]'))return
      const target=event.target
      if(target instanceof HTMLElement&&(target.isContentEditable||target.closest('input,textarea,select')))return
      event.preventDefault()
      show({type:'form'})
    }
    window.addEventListener('keydown',add)
    return ()=>window.removeEventListener('keydown',add)
  },[ready])
  const monthLabel=f.start===period('month',today).start?'本月':Number(f.start.slice(5,7))+'月'
  const title=navigation.find(i=>i[0]===page)?.[1]??'同步中心'
  const activeQueue=status.queue.length
  const lan=useLink()
  const quick=phone&&lan.paired&&(lan.direct?!!lan.directHost&&!lan.manualDirect:!!lan.host)&&!lan.conflicts.length&&page!=='sync'&&!activeQueue
  const openSync=()=>{
    go('sync')
    if(quick)void link.quick()
  }
  const method=lan.direct?'无线直连':'局域网同步'
  const conn=personal?(activeQueue?activeQueue+' 笔待核对':status.paired?(status.pendingChanges?'待同步 '+status.pendingChanges+' 项':status.recentSync?method:'待确认'):method):!status.connected?'离线':status.syncing?'同步中':activeQueue?activeQueue+' 笔待处理':'已同步'
  const SyncIcon=personal?ArrowRightLeft:!status.connected?WifiOff:status.syncing?RefreshCw:activeQueue?CloudUpload:CloudCheck
  const showDate=page==='home'||page==='entries'||page==='analysis'
  const drill=(data:Partial<Filter>,t?:Interval)=>go('entries',{...route.filter,...data},t??route.interval,true)
  const close=()=>show(undefined)
  const needsAmount=hidden&&(modal?.type==='simulator'||modal?.type==='proposal'||modal?.type==='form'&&modal.pending)
  const view={s,status,today,route,rows,filtered,go,drill,show,update,dateChoice,chooseDate,back:()=>history.back(),pending,hidden,toggleHidden:()=>setHidden(!hidden)}
  return <AppContext.Provider value={view}><div className="shell">
    <aside className="rail">
      <div className="brand"><img src="/icon.svg" alt=""/>MyBill</div>
      <button className="book-picker" onClick={()=>personal?go('sync'):show({type:'switch'})}><BookOpenText size={17}/><span>{s.book.label}</span><ChevronDown size={15}/></button>
      <nav aria-label="账本导航">
        {navigation.filter(([key])=>!personal||key!=='requests').map(([key,name,Icon])=><button key={key} onClick={()=>go(key)} aria-current={page===key?'page':undefined}>
          <Icon size={19}/>{name}{key==='requests'&&pending>0&&<small className="number">{pending}</small>}</button>)}
      </nav>
      <div className="rail-bottom">
        {personal?<button className="install" onClick={()=>go('sync')}><QrCode size={17}/>{phone?'连接电脑':'手机安装与配对'}</button>:<>
          <button className="install" onClick={()=>show({type:'install'})}><MonitorDown size={17}/>安装应用</button>
          <button className="environment" onClick={()=>show({type:'switch'})}>
            <FlaskConical size={19}/><span><strong>{environment}</strong><small>仅使用虚构账目</small></span>
          </button>
        </>}
      </div>
    </aside>
    <main className={'workspace page-'+page}>
      <div className="main-frame">
        <header className="page-head">
          <h1><span className="page-title">{title}</span>{page==='home'&&<span className="mobile-balance-label">{monthLabel}结余</span>}</h1>
          <button className="mobile-brand" onClick={()=>personal?go('sync'):show({type:'switch'})}><strong>MyBill</strong><span>{s.book.label}</span><ChevronDown size={15}/></button>
          {showDate&&<Dates/>}
          <div className="head-actions">
            <AmountToggle/>
            <button className={'sync-state '+(quick?'sync-now':status.connected&&!activeQueue?'':'alert')} onClick={openSync}
              disabled={quick&&lan.working} aria-label={quick?'一键同步':'同步中心，'+conn}>
              <SyncIcon size={17}/><span>{quick?(lan.working?'同步中':lan.direct?'直连同步':'同步'):conn}</span></button>
            {!personal&&<button className="mobile-bell icon-btn" aria-label={'待确认 '+pending+' 笔'} onClick={()=>go('requests')}>
              <Bell size={19}/>{pending>0&&<i/>}</button>}
            <ActionAdd/>
          </div>
        </header>
        <ErrorLine message={status.storageError}/>
        {(!status.connected||activeQueue>0)&&page!=='sync'&&<button className="notice-line" onClick={()=>go('sync')}>
          <SyncIcon size={17}/>{personal?'有 '+activeQueue+' 笔相似记录待核对':<>{status.connected?'有待处理记录':'离线，可新增收支'}　{activeQueue>0?'待同步 '+activeQueue+' 笔':'查看同步状态'}</>}</button>}
        {page==='home'?<Overview label={monthLabel}/>:page==='entries'?<Records/>:page==='analysis'?<Insights/>:
          page==='requests'?<Requests/>:page==='settings'?<Settings key={route.section}/>:personal?<LocalSync/>:<SyncPage/>}
        {!personal&&<div className="mobile-foot">{environment} · 仅使用虚构账目</div>}
      </div>
    </main>
    <nav className="dock" aria-label="手机导航">
      {([0,1,-1,2,4] as number[]).map(i=>{
        if(i<0)return <button className="dock-add" aria-label="记一笔" aria-keyshortcuts="Alt+N" key="new" onClick={()=>show({type:'form'})}><span><Plus size={25}/></span></button>
        const [key,,Icon]=navigation[i]
        return <button key={key} aria-current={page===key?'page':undefined} onClick={()=>go(key)}>
          <Icon size={21}/>{['概览','明细','分析','','设置'][i]}</button>
      })}
    </nav>
    {needsAmount&&<Dialog title="金额已隐藏" onClose={close}><div className="modal-body stack">
      <p>显示金额后可以核对这次操作涉及的账目。</p>
      <button className="button" onClick={()=>setHidden(false)}>显示金额并继续</button>
    </div></Dialog>}
    {!needsAmount&&modal?.type==='form'&&<EntryForm mode={modal}/>}
    {modal?.type==='detail'&&<Detail key={modal.id} id={modal.id}/>}
    {modal?.type==='filters'&&<FilterDialog/>}
    {personal&&modal?.type==='about'&&<About/>}
    {!personal&&modal?.type==='install'&&<Install/>}
    {!personal&&modal?.type==='switch'&&<Dialog title="切换测试账本" onClose={close}><BookChoice close={close}/></Dialog>}
    {!needsAmount&&modal?.type==='proposal'&&<Review id={modal.id}/>}
    {!needsAmount&&modal?.type==='simulator'&&<Simulator/>}
    {status.notice&&<div className="toast" role="status"><CheckCheck size={18}/>{hidden?status.notice.replace(/−?¥[0-9,.]+/g,'••••'):status.notice}</div>}
  </div></AppContext.Provider>
}
