import { useEffect, useState } from 'react'
import { Check, ChevronRight, CloudCheck, HardDrive, Laptop, LogIn, Plus, RefreshCw, Smartphone, WifiOff, BookMarked } from 'lucide-react'
import type { Book, Pending } from '../shared/model.ts'
import { hierarchy, lookup } from '../shared/model.ts'
import { useApp } from './context.ts'
import { activeKey, books, client, problem, useClient } from './client.ts'
import { Dialog, Empty, Price, ErrorLine, timeText, titleOf, useTask } from './ui.tsx'

export function BookChoice({close}:{close?:()=>void}){
  const status=useClient()
  const [list,setList]=useState<Book[]>()
  const last=localStorage.getItem(activeKey)
  const {busy,error,run,setError}=useTask()
  const fetchList=()=>books().then(setList).catch(e=>setError(problem(e)))
  useEffect(()=>{void fetchList()},[])
  const choose=(b:Book)=>run(async()=>{
    if(status.book?.book.id!==b.id)await client.login(b.id)
    close?.()
  })
  return <div className="modal-body stack">
    <p className="subtle">本机开发环境，仅使用虚构账目。不同测试账本的待传记录相互隔离。</p>
    {status.queue.length>0&&<div className="warning">当前有 {status.queue.length} 笔待同步，切换后需回到原账本补传。</div>}
    {list?.map(b=><button className="book-option" key={b.id} disabled={busy} onClick={()=>choose(b)}>
      <BookMarked size={21}/><span><strong>{b.label}</strong><small>{b.id==='demo'?'包含虚构的历月流水和审批示例':b.id==='blank'?'独立保存自行录入的测试记录':'从本机测试副本导入'}</small></span>
      {status.book?.book.id===b.id?<Check/>:last===b.id?<LogIn/>:<ChevronRight/>}
    </button>)}
    <ErrorLine message={error}/>
    {error&&<button className="button" onClick={()=>run(fetchList)}>重新连接</button>}
    {close&&<button className="button" disabled={busy} onClick={()=>run(()=>client.logout())}>退出本次模拟登录</button>}
  </div>
}
export function QueueItem({p}:{p:Pending}){
  const {s,status,show}=useApp()
  const {error,run,busy}=useTask()
  const [discard,setDiscard]=useState(false)
  return <div className="queue-item stack tight">
    <div className="info-pair"><strong>{p.draft.title||lookup(s.catalog.categories,p.draft.category)}　<Price cents={p.draft.cents}/></strong>
      <span className="status amber">{{queued:'待同步',review:'可能重复',blocked:'需要核对'}[p.status]}</span>
    </div>
    <p className="subtle">{p.draft.date} · {hierarchy(s.catalog,p.draft.category)} · {lookup(s.catalog.accounts,p.draft.account)} · 本机新增</p>
    {p.status==='review'&&<>
      <p>账本中已有以下相似记录，请核对是否同一笔。</p>
      {p.conflicts?.map(c=><div className="conflict row split" key={c.id}>
        <div>{titleOf(c,s.catalog)}　<Price cents={c.cents}/><br/><span className="subtle">{c.date} · {hierarchy(s.catalog,c.category)} · {lookup(s.catalog.accounts,c.account)} · {c.source==='agent'?'模拟 Agent':c.source==='sample'?'示例':'手动'}</span></div>
        <button className="button" disabled={busy||!status.connected} onClick={()=>run(()=>client.resolve(p,c.id))}>同一笔</button>
      </div>)}
      <div className="row"><button className="button primary" disabled={busy||!status.connected} onClick={()=>run(()=>client.resolve(p))}>另记一笔</button></div>
    </>}
    {p.status==='blocked'&&<>
      <ErrorLine message={p.error}/>
      <div className="row">
        <button className="button" onClick={()=>show({type:'form',pending:p})}>重新编辑</button>
        <button className="text-btn red" onClick={()=>setDiscard(true)}>舍弃待传内容</button>
      </div>
      {discard&&<div className="warning">这会移除本机草稿。<div className="row">
        <button className="button" onClick={()=>setDiscard(false)}>取消</button><button className="button danger" onClick={()=>run(()=>client.discard(p))}>确认舍弃</button>
      </div></div>}
    </>}
    <ErrorLine message={error}/>
  </div>
}
export function SyncPage(){
  const {s,status,show}=useApp()
  const {busy,run}=useTask()
  const ready=status.sw&&status.prepared&&!status.storageError
  return <div className="column pages-narrow">
    <section className="panel">
      <div className="section-head"><h2 className="row">{status.connected?<CloudCheck/>:<WifiOff/>}{status.connected?'已连接本机服务':'当前离线'}</h2>
        <button className="button" disabled={busy} onClick={()=>run(async()=>{
          await client.refresh(true)
          client.notice(client.value.connected?'已核对最新数据':'仍未连接，请检查本机服务')
        })}><RefreshCw size={15}/>{busy?'核对中…':'立即同步'}</button>
      </div>
      <dl className="facts">
        <dt>账本</dt><dd>{s.book.label}</dd>
        <dt>离线准备</dt><dd>{ready?'可离线记账':'尚未就绪，请联网打开此入口'}</dd>
        <dt>最近同步</dt><dd>{status.recentSync?timeText(status.recentSync):'等待连接'}</dd>
        <dt>数据位置</dt><dd>此电脑的测试库</dd>
      </dl>
      <ErrorLine message={status.storageError}/>
      <p className="subtle">已存本机的待传记录不计入已同步汇总和备份。清除浏览器数据、卸载或更换入口前，请确认待传笔数为零。</p>
      <button className="text-btn" onClick={()=>show({type:'install'})}>安装与离线说明 <ChevronRight size={16}/></button>
    </section>
    <section className="panel">
      <div className="section-head"><h2>待同步 · {status.queue.length} 笔</h2>
        <button className="text-btn" onClick={()=>show({type:'form'})}><Plus size={16}/>记一笔</button>
      </div>
      {status.queue.length?status.queue.map(p=><QueueItem key={p.id} p={p}/>):<Empty title="没有待传账目" text="离线新增的收支会暂存在这里。"/>}
    </section>
  </div>
}
export function Install(){
  const {status,show}=useApp()
  return <Dialog title="安装与离线记账" onClose={()=>show()}>
    <div className="modal-body stack">
      <div className="row"><HardDrive size={20}/><strong>{status.sw&&status.prepared&&!status.storageError?'此入口已准备好离线记账':'离线资源尚未就绪'}</strong></div>
      <p>首次联网进入后，等同步中心显示“可离线记账”。断网时仍可新增收支，联网后保持页面打开或再次打开，就会自动补传。</p>
      <h3 className="row"><Laptop size={19}/>电脑</h3>
      <p>在支持安装的浏览器里，使用地址栏的安装图标或浏览器菜单中的“安装应用”。</p>
      <h3 className="row"><Smartphone size={19}/>手机</h3>
      <p>正式服务获准部署后，可在手机浏览器菜单里选择“添加到主屏幕”，再从新入口联网打开一次。</p>
      <div className="warning">当前服务只在这台电脑上运行。测试离线功能请使用同一浏览器和网址。本机版本无法让另一台手机直接连接。</div>
    </div>
  </Dialog>
}
