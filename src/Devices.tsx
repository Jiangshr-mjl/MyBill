import { useEffect,useState } from 'react'
import { ArrowLeftRight, Check, QrCode, ScanLine, HardDrive, MonitorSmartphone, RefreshCw, Wifi } from 'lucide-react'
import { useApp } from './context.ts'
import { client } from './client.ts'
import { link,useLink } from './link.ts'
import { DirectReceive,DirectSend } from './Direct.tsx'
import { InstallDialog,NetworkHint,PairInvite,Scanner } from './Qr.tsx'
import type { Invite } from '../local/invite.ts'
import { phone } from './mode.ts'
import { ErrorLine,Price,timeText } from './ui.tsx'
import { QueueItem } from './Sync.tsx'
import type { Choices,Collision } from '../local/merge.ts'
import type { Entry } from '../shared/model.ts'
import { hierarchy,lookup } from '../shared/model.ts'

export function StorageProblem(){
  return <div className="stack"><p className="subtle">请确认本设备可以保存站点数据。为保护原账本，当前没有创建替代副本。</p>
    <button className="button primary" onClick={()=>client.refresh()}>重试读取</button></div>
}
function Item({entry,label}:{entry?:Entry;label?:string}){
  const {s}=useApp()
  if(label)return <span>{label}</span>
  if(!entry)return <span>已删除，已过恢复期</span>
  return <span>{entry.deleted?'已删除 · ':''}{entry.title||hierarchy(s.catalog,entry.category)}　<Price cents={entry.cents}/>
    <small>{entry.date} · {hierarchy(s.catalog,entry.category)} · {lookup(s.catalog.accounts,entry.account)}</small>
    {entry.tags.length>0&&<small>{entry.tags.map(id=>lookup(s.catalog.tags,id)).join(' · ')}</small>}</span>
}
function Review({list}:{list:Collision[]}){
  const [choices,setChoices]=useState<Choices>({})
  const {working}=useLink()
  const {hidden,toggleHidden}=useApp()
  return <div className="stack">
    <h2>需要核对 · {list.length} 项</h2>
    <p className="subtle">确认前不会改动账目。两端版本分别列出，选择保留的内容。</p>
    {hidden?<button className="button" onClick={toggleHidden}>显示金额后核对</button>:list.map(i=>
      <fieldset className="link-review stack tight" key={i.key}>
        <legend>{i.kind==='similar'?'同一天有两笔相似记录':i.kind==='edit'?'两端改了同一笔':'两端都更新了设置'}</legend>
        {i.kind==='similar'&&<p className="subtle">只保留一笔时，另一笔会移入回收站。</p>}
        {i.differentNote&&<p className="subtle">私人备注不同。如需核对，请先取消并分别打开两端详情。</p>}
        {i.kind==='settings'&&<p className="subtle">保留两端新增的项目。同一项目的名称、启用状态、默认账户及账本时区以选中的设备为准。</p>}
        {(['mine','theirs','both'] as const).filter(k=>k!=='both'||i.kind==='similar').map(k=>
          <label key={k} className="link-option">
            <input type="radio" name={i.key} checked={choices[i.key]===k} onChange={()=>setChoices(v=>({...v,[i.key]:k}))}/>
            <span><strong>{k==='mine'?'保留手机版本':k==='theirs'?'保留电脑版本':'保留两笔'}</strong>
              {k!=='both'&&<Item entry={i[k]} label={k==='mine'?i.mineLabel:i.theirLabel}/>}</span>
          </label>)}
      </fieldset>)}
    <div className="modal-actions">
      <button className="button" disabled={working} onClick={()=>link.cancel()}>取消</button>
      <button className="button primary" disabled={working||hidden||list.some(i=>!choices[i.key])} onClick={()=>link.resolve(choices)}>确认并同步</button>
    </div>
  </div>
}
function Receiver(){
  const s=useLink()
  const [host,setHost]=useState('')
  const [remember,setRemember]=useState<boolean>()
  const [installation,setInstallation]=useState('')
  useEffect(()=>{if(!s.active)void link.addresses()},[s.active])
  const selected=s.active?s.host:s.addresses.some(a=>a.host===host)?host:s.addresses.some(a=>a.host===s.host)?s.host:s.addresses[0]?.host??''
  const install=<button className="button" disabled={s.working||!selected} onClick={()=>setInstallation(selected)}>
    <QrCode size={17}/>{s.paired?'更新安卓版':'扫码安装安卓版'}</button>
  return <>
    {s.active?<div className="stack">
      <div className="row split">
        <div className="row"><Wifi size={18}/><strong>正在接收</strong></div>
        <span className="subtle">电脑地址　<strong className="local-address">{s.host}</strong></span>
      </div>
      {s.code&&s.invite?<PairInvite invite={s.invite} code={s.code}/>:
        <p>请在手机首页点「同步」。</p>}
      <div className="row qr-buttons">
        <button className="button" onClick={()=>link.stop()}>停止接收</button>
        {install}
      </div>
    </div>:<div className="stack">
      <NetworkHint/>
      {s.addresses.length?<label>电脑局域网地址<select value={selected} onChange={e=>setHost(e.target.value)}>
        {s.addresses.map(a=><option key={a.host} value={a.host}>{a.host}　{a.name}</option>)}</select></label>:
        <p role="status">未找到内网地址，请连接后刷新。</p>}
      <label className="link-option"><input type="checkbox" checked={remember??s.resume} onChange={e=>setRemember(e.target.checked)}/>
        <span>配对后，启动时在此地址自动接收</span></label>
      <div className="row qr-buttons">
        {!s.paired&&install}
        <button className="button primary" disabled={s.working||!selected} onClick={()=>link.open(selected,remember??s.resume)}>开启接收</button>
        {s.paired&&install}
        <button className="text-btn" disabled={s.working} onClick={()=>link.addresses()}><RefreshCw size={15}/>刷新地址</button>
      </div>
    </div>}
    {installation&&<InstallDialog host={installation} onClose={()=>setInstallation('')}
      onReady={s.paired?undefined:()=>{if(!s.active)void link.open(installation,remember??s.resume)}}/>}
  </>
}
function Sender(){
  const s=useLink()
  const [address,setAddress]=useState<string>()
  const [code,setCode]=useState('')
  const [scan,setScan]=useState(false)
  const [manual,setManual]=useState(false)
  const [ticket,setTicket]=useState<Invite>()
  useEffect(()=>{if(s.paired){setCode('');setTicket(undefined);setScan(false);setManual(false)}},[s.paired,s.pendingPair])
  useEffect(()=>{
    if(ticket&&!!ticket.direct!==s.direct)setTicket(undefined)
    setCode('');setManual(false);setAddress(undefined)
  },[s.direct])
  useEffect(()=>{if(s.manualOffer)setManual(true)},[s.manualOffer])
  const ip=(address??s.host).trim()
  if(s.conflicts.length)return <Review list={s.conflicts}/>
  const camera=scan&&<Scanner direct={s.direct} onClose={()=>setScan(false)} onManual={()=>{setScan(false);setManual(true)}}
    onFound={invite=>{
      setScan(false);setCode('');setAddress(undefined);setManual(false)
      void link.select(!!invite.direct).then(()=>setTicket(invite))
    }}/>
  if(s.direct)return <>
    <DirectSend ticket={ticket?.direct?ticket:undefined} manual={manual} changeManual={setManual}
      scan={()=>setScan(true)} reset={()=>{setTicket(undefined);setManual(false)}}/>
    {camera}
  </>
  const fields=<form className="stack" autoComplete="off" onSubmit={e=>{e.preventDefault();void link.sync(ip,code)}}>
    {!s.paired&&<p>在电脑上点「查看手动配对码」。</p>}
    <label>电脑地址<input value={address??s.host} maxLength={15} inputMode="url" autoCapitalize="none" spellCheck={false} disabled={s.working} autoComplete="off"
      placeholder="例如 192.168.1.20" required onChange={e=>setAddress(e.target.value)}/></label>
    {!s.paired&&<label>配对码<input value={code} disabled={s.working} maxLength={56} autoComplete="off" spellCheck={false} autoCapitalize="characters"
      placeholder="输入或粘贴电脑上的配对码" required onChange={e=>setCode(e.target.value)}/></label>}
    {!s.paired&&<p>仅配对自己的电脑。同步包含私人备注和近期修改历史。</p>}
    <button type="submit" className="button primary" disabled={s.working||!ip||!s.paired&&!code.trim()}><ArrowLeftRight size={18}/>
      {s.working?'同步中…':s.paired?'立即同步':'配对并同步'}</button>
  </form>
  if(s.paired)return fields
  return <div className="stack">
    {ticket?<div className="stack">
      <dl className="facts"><dt>电脑地址</dt><dd className="local-address">{ticket.host}</dd></dl>
      <p>请核对电脑地址。同步会合并两端账目，包括私人备注和近期修改历史。</p>
      <button className="button primary" disabled={s.working} onClick={()=>void link.sync(ticket.host,'',ticket)}>
        <ArrowLeftRight size={18}/>{s.working?'同步中…':'配对并同步'}</button>
      <div className="row split">
        <button className="text-btn" disabled={s.working} onClick={()=>setTicket(undefined)}>取消</button>
        <button className="text-btn" disabled={s.working} onClick={()=>{setTicket(undefined);setScan(true)}}>重新扫码</button>
      </div>
    </div>:<>
      <NetworkHint/>
      <p>请先在电脑 MyBill 点「开启接收」。</p>
      <button className="button primary" disabled={s.working} onClick={()=>setScan(true)}><ScanLine size={19}/>扫码配对</button>
      <button className="text-btn" aria-expanded={manual} disabled={s.working} onClick={()=>setManual(!manual)}>{manual?'收起手动配对':'手动配对'}</button>
      {manual&&fields}
    </>}
    {camera}
  </div>
}
export function LocalSync(){
  const {s,status}=useApp()
  const state=useLink()
  const [forget,setForget]=useState(false)
  return <div className="column pages-narrow">
    {status.queue.length>0&&<section className="panel">
      <h2>相似记录 · {status.queue.length} 笔</h2>
      <p className="subtle">核对前不计入本机汇总，也不会传给另一端。</p>
      {status.queue.map(p=><QueueItem key={p.id} p={p}/>)}
    </section>}
    <section className="panel stack">
      <div className="section-head sync-heading">
        <div className="row"><h2 className="row"><MonitorSmartphone/>{state.direct?'无线直连':'局域网同步'}</h2>
          <span className="subtle">{state.paired?'已配对':'未配对'}</span>
        </div>
        {!state.conflicts.length&&<button className="text-btn" disabled={state.working}
          onClick={()=>void link.select(!state.direct)}>{state.direct?'局域网同步':'无线直连'}</button>}
      </div>
      <ErrorLine message={state.error}/>
      {state.message&&<div className="link-success row" role="status"><Check size={16}/>{state.message}</div>}
      {phone?<Sender/>:state.direct?<DirectReceive/>:<Receiver/>}
    </section>
    <section className="panel stack">
      <h2 className="row"><HardDrive size={18}/>本机账本</h2>
      <dl className="facts">
        <dt>本机记录</dt><dd>{s.entries.filter(e=>!e.deleted).length} 笔</dd>
        <dt>上次同步</dt><dd>{status.recentSync?timeText(status.recentSync):'尚未同步'}</dd>
        <dt>本机未确认变更</dt><dd>{status.pendingChanges??0} 项</dd>
        <dt>离线使用</dt><dd>{status.sw?'已就绪':'请先完成离线准备'}</dd>
      </dl>
      {state.paired&&(forget?<div className="stack tight">
        <p>只解除本机的配对，两端账目都会保留。下次需重新配对。</p>
        <div className="modal-actions"><button className="button" onClick={()=>setForget(false)}>取消</button>
          <button className="button danger" disabled={state.working} onClick={async()=>{await link.forget();setForget(false)}}>确认解除</button></div>
      </div>:<button className="text-btn red" disabled={state.working} onClick={()=>setForget(true)}>解除本机配对</button>)}
      <ErrorLine message={status.storageError}/>
    </section>
  </div>
}
