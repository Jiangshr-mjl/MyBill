import { useEffect,useState } from 'react'
import { ArrowDown,ArrowUp,Bot,BookOpenText,Check,ChevronRight,CloudCheck,DatabaseBackup,Info,ArrowRightLeft,
  FolderOpen,History as Log,KeyRound,MonitorDown,PenLine,Plus,Tags,Wallet,Trash2,LockKeyhole,Download,Shield,ChevronLeft } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { personal } from './mode.ts'
import { LocalBackup,backupLabel } from './LocalBackup.tsx'
import { useVault } from './vault.ts'
import { client,problem } from './client.ts'
import { useApp } from './context.ts'
import { check, lookup, RETAIN, DAY, yuan } from '../shared/model.ts'
import type { Catalog, History, Dimension, Item, Category, Entry } from '../shared/model.ts'
import { aggregate, reconciliation, rowsFor } from '../shared/report.ts'
import type { Envelope, Snapshot } from '../shared/archive.ts'
import { generateTestKey, unlock } from '../shared/unlock.ts'
import { Dialog, Empty, EntryPrice, ErrorLine, IconTile, Segments, timeText, titleOf, useTask } from './ui.tsx'

const sections=[['categories','分类管理',FolderOpen],['tags','标签管理',Tags],['accounts','账户与默认值',Wallet],
  ['history','修改历史与回收站',Log],['backup','导出、备份与恢复',DatabaseBackup]] as const
type Section=typeof sections[number][0]
const zoneNames=['Asia/Shanghai','Asia/Tokyo','Asia/Singapore','Europe/London','Europe/Berlin','America/New_York','America/Los_Angeles','Australia/Sydney','UTC']
export function Settings(){
  const {s,status,show,go,route}=useApp()
  const [section,setSection]=useState<Section|undefined>(route.section)
  const {busy,error,run}=useTask()
  const {catalog:c}=s
  const vault=useVault()
  const counts={categories:c.categories.length+' 项',tags:c.tags.length+' 个',accounts:c.defaultAccount?'默认 '+lookup(c.accounts,c.defaultAccount):'未指定',history:'保留 30 天',backup:s.backup.last?'上次 '+timeText(s.backup.last):'未设置'}
  if(section) return <div className="pages-narrow column">
    <button className="text-btn route-back" onClick={()=>setSection(undefined)}><ChevronLeft size={16}/>返回设置</button>
    {section==='history'?<HistoryPanel/>:section==='backup'?(personal?<LocalBackup/>:<Backup/>):<CatalogList kind={section}/>}
  </div>
  return <div className="pages-narrow column">
    <section className="panel settings-list">
      <h2>我的账本</h2>
      {!personal&&<Row icon={BookOpenText} title={s.book.label} label="切换测试账本" onClick={()=>show({type:'switch'})}/>}
      {sections.map(([key,title,Icon])=><Row key={key} icon={Icon} title={personal&&key==='backup'?'备份与恢复':title}
        label={personal&&key==='backup'?backupLabel(vault,s.revision,s.catalog.timeZone):counts[key]} onClick={()=>{setSection(key);window.scrollTo(0,0)}}/>)}
      <label className="setting-row"><span>账本时区</span><select disabled={busy||!status.connected} value={c.timeZone}
        onChange={e=>run(()=>saveCatalog({...c,timeZone:e.target.value},s.configVersion))}>
        {[...new Set([c.timeZone,...zoneNames])].map(z=><option key={z}>{z}</option>)}
      </select></label>
    </section>
    <section className="panel settings-list"><h2>{personal?'应用':'设备与权限'}</h2>
      <Row icon={personal?ArrowRightLeft:CloudCheck} title="同步中心" label={personal?(status.paired?'已配对':'未配对'):status.connected?(status.queue.length?'待同步 '+status.queue.length+' 笔':'本机已同步'):'离线'} onClick={()=>go('sync')}/>
      {personal?<Row icon={Info} title="关于 MyBill" onClick={()=>show({type:'about'})}/>:<>
      <Row icon={MonitorDown} title="安装与离线记账" label={status.sw&&status.prepared&&!status.storageError?'可离线新增':'未准备好'} onClick={()=>show({type:'install'})}/>
      <div className="setting-row"><Bot size={19}/><span>模拟 Agent</span>
        <button className="button" disabled={busy||!status.connected} onClick={()=>run(async()=>{
          await client.mutate('agent-mode',{on:!s.agent})
          client.notice(s.agent?'已撤销模拟授权及未完成申请':'已启用本机模拟')
        })}>{s.agent?'撤销模拟授权':'启用本机模拟'}</button></div>
      <p className="subtle">仅用于测试新增、按需读取与审批。未连接真实 Agent。撤销会同时作废未完成的申请和备注许可。</p></>}
      <ErrorLine message={error}/>
    </section>
  </div>
}
function Row({icon:Icon,title,label,onClick}:{icon:LucideIcon;title:string;label?:string;onClick:()=>void}){
  return <button className="setting-row" onClick={onClick}><Icon size={19}/><span>{title}</span>{label&&<small>{label}</small>}<ChevronRight size={17}/></button>
}
async function saveCatalog(catalog:Catalog,version:number){
  await client.mutate('catalog',{catalog,version})
  client.notice('设置已更新')
}
type Editing={item?:Item;parent?:string}
function CatalogList({kind}:{kind:Dimension}){
  const {s,status}=useApp(),c=s.catalog
  const [edit,setEdit]=useState<Editing>()
  const [flow,setFlow]=useState<Category['flow']>('expense')
  const {error,busy,run}=useTask()
  const items=c[kind]
  const label={accounts:'账户',categories:'分类',tags:'标签'}[kind]
  const save=(next:Catalog)=>run(()=>saveCatalog(next,s.configVersion))
  function list(i:Item){
    const parent=(i as Category).parent
    const name=i.name
    const peers=kind==='categories' ? c.categories.filter(k=>k.flow===flow&&k.parent===parent):items
    const index=peers.findIndex(k=>k.id===i.id)
    const move=(delta:number)=>{
      const next=structuredClone(c)
      const order:Item[]=next[kind]
      const a=order.findIndex(v=>v.id===i.id),b=order.findIndex(v=>v.id===peers[index+delta].id)
      const prior=order[a]
      order[a]=order[b];order[b]=prior
      void save(next)
    }
    const lock=busy||!status.connected
    return <div key={i.id} className={'catalog-line'+(parent?' child':'')}>
      {!parent&&kind==='categories'&&<IconTile category={i.id} small/>}
      <span>{name}{i.disabled&&<small>已停用</small>}{kind==='accounts'&&c.defaultAccount===i.id&&<small>默认</small>}</span>
      <div className="row tight">
        <button className="icon-btn" aria-label={name+'上移'} disabled={lock||!index} onClick={()=>move(-1)}><ArrowUp size={15}/></button>
        <button className="icon-btn" aria-label={name+'下移'} disabled={lock||index===peers.length-1} onClick={()=>move(1)}><ArrowDown size={15}/></button>
        {!parent&&kind==='categories'&&<button aria-label={name+'添加二级分类'} disabled={lock||i.disabled} className="icon-btn" onClick={()=>setEdit({parent:i.id})}><Plus size={16}/></button>}
        <button className="icon-btn" disabled={lock} aria-label={'编辑'+name} onClick={()=>setEdit({item:i,parent})}><PenLine size={16}/></button>
      </div>
    </div>
  }
  return <section className="panel">
    <div className="section-head"><h2>{label}管理</h2><button className="button primary" disabled={!status.connected} onClick={()=>setEdit({})}><Plus size={16}/>新增{label}</button></div>
    {kind==='categories'&&<div className="row split"><Segments value={flow} onChange={setFlow} label="分类类型" options={[['expense','支出'],['income','收入']]}/>
      {!personal&&<small>一级分类右侧的加号可新增二级分类</small>}</div>}
    {kind==='accounts'&&<label className="setting-row"><span>新账默认账户</span><select disabled={busy||!status.connected} value={c.defaultAccount??''}
      onChange={e=>save({...c,defaultAccount:e.target.value||null})}>
      <option value="">未指定</option>{c.accounts.filter(i=>!i.disabled).map(i=><option value={i.id} key={i.id}>{i.name}</option>)}</select></label>}
    <ErrorLine message={error}/>
    {kind==='categories'?c.categories.filter(k=>!k.parent&&k.flow===flow).map(k=>
      <div key={k.id}>{list(k)}{c.categories.filter(sub=>sub.parent===k.id).map(list)}</div>):items.map(list)}
    {edit&&<ItemDialog edit={edit} kind={kind} label={label} flow={flow} close={()=>setEdit(undefined)}/>}
  </section>
}
function ItemDialog({edit,kind,label,flow,close}:{edit:Editing;kind:Dimension;label:string;flow:Category['flow'];close:()=>void}){
  const {s}=useApp()
  const [source]=useState(s)
  const c=source.catalog
  const {busy,error,run}=useTask()
  const [name,setName]=useState(edit.item?.name??'')
  const [disabled,setDisabled]=useState(edit.item?.disabled??false)
  const related=edit.item?s.entries.filter(e=>kind==='categories'?(e.category===edit.item?.id||c.categories.some(k=>k.id===e.category&&k.parent===edit.item?.id)):kind==='accounts'?e.account===edit.item?.id:e.tags.includes(edit.item!.id)).length:0
  const save=()=>run(async()=>{
    const next=structuredClone(c)
    if(edit.item) {
      Object.assign(next[kind].find(i=>i.id===edit.item!.id)!,{name,disabled})
      if(kind==='accounts'&&disabled&&next.defaultAccount===edit.item.id)next.defaultAccount=null
    }else{
      const item={name,id:crypto.randomUUID()}
      if(kind==='categories'){
        const parent=c.categories.find(k=>k.id===edit.parent)
        next.categories.push({...item,flow,parent:edit.parent,icon:parent?.icon??'other',color:parent?.color??['#518d82','#ba7e55','#7186ae','#ae78a0'][c.categories.length%4]})
      }else next[kind].push(item)
    }
    await saveCatalog(next,source.configVersion)
    close()
  })
  return <Dialog title={(edit.item?'编辑':'新增')+(edit.parent?'二级':'')+label} onClose={close} busy={busy}>
    <form onSubmit={e=>{e.preventDefault();void save()}}>
      <div className="modal-body stack">
        {edit.parent&&<p>上级分类　{lookup(c.categories,edit.parent)}</p>}
        <label>名称<input required maxLength={20} data-first value={name} onChange={e=>setName(e.target.value)}/></label>
        {edit.item&&<>
          <label className="check-line"><input type="checkbox" checked={disabled} onChange={e=>setDisabled(e.target.checked)}/>停用此{label}</label>
          {(!personal||related>0)&&<p className="subtle">改名会更新 {related} 笔记录的显示。停用后仍可查询历史记录。</p>}
        </>}
        <ErrorLine message={error}/>
      </div>
      <div className="modal-actions"><button type="button" className="button" onClick={close}>取消</button><button className="button primary" disabled={busy}>保存</button></div>
    </form>
  </Dialog>
}
function HistoryPanel(){
  const {s,show,status}=useApp()
  const [tab,setTab]=useState<'trash'|'history'>('trash')
  const [hist,setHist]=useState<History[]>()
  const [attempt,retry]=useState(0)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    setHist(undefined)
    setError('')
    if(status.connected)client.api<History[]>('history').then(rows=>{if(active)setHist(rows)}).catch(e=>{if(active)setError(problem(e))})
    return ()=>{active=false}
  },[s.revision,status.connected,attempt])
  const trash=s.entries.filter(e=>e.deleted).sort((a,b)=>b.deleted!-a.deleted!)
  function line(e:Entry,at:number,label:string,key:string){
    return <button className="setting-row" key={key} onClick={()=>show({type:'detail',id:e.id})}>
      {tab==='trash'?<Trash2 size={17}/>:<Log size={17}/>}
      <span>{titleOf(e,s.catalog)}<small>{timeText(at)} · {label} · 剩余 {Math.max(0,Math.ceil((at+RETAIN-Date.now())/DAY))} 天</small></span>
      <EntryPrice e={e}/><ChevronRight size={16}/></button>
  }
  return <section className="panel settings-list"><div className="section-head"><h2>历史与回收站</h2></div>
    <Segments label="恢复范围" options={[['trash','回收站'],['history','修改历史']]} value={tab} onChange={setTab}/>
    {tab==='history'&&(!status.connected?<p className="subtle">当前离线，联网后查看修改历史。</p>:error?<><ErrorLine message={'历史读取失败。'+error}/><button className="button" onClick={()=>retry(attempt+1)}>重试</button></>:!hist?<p className="subtle">正在读取修改历史…</p>:null)}
    {tab==='trash'?trash.map(e=>line(e,e.deleted!,'已删除',e.id)):hist?.map(h=>line(h.before,h.at,{edit:'修改前',delete:'删除前',restore:'恢复前'}[h.action],h.id))}
    {(tab==='trash'?!trash.length:status.connected&&hist?.length===0)&&<Empty title="近 30 天没有相关记录"/>}
  </section>
}
function download(value:unknown,name:string){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/octet-stream'}))
  const a=document.createElement('a')
  a.href=url
  a.download=name
  a.click()
  window.setTimeout(()=>URL.revokeObjectURL(url),30_000)
}
async function readJson(file?:File) {
  check(file&&file.size<=120*1024*1024,'请选择 120 MB 以内的测试文件')
  try{return JSON.parse(await file.text())}
  catch{throw new Error('无法解析文件，请检查文件是否完整')}
}
function Backup(){
  const {s,status,show,hidden,toggleHidden}=useApp()
  const {busy,error,run}=useTask()
  const [key,setKey]=useState<File>()
  const [archive,setArchive]=useState<File>()
  const [preview,setPreview]=useState<Snapshot>()
  const [pair,setPair]=useState<Awaited<ReturnType<typeof generateTestKey>>>()
  const [dates,setDates]=useState<string[]>([])
  const [disconnect,setDisconnect]=useState(false)
  const {backup:b}=s
  const off=busy||!status.connected
  useEffect(()=>{
    if(status.connected)client.api<string[]>('vault-list').then(setDates).catch(()=>setDates([]))
  },[status.connected,s.revision])
  const generate=()=>run(async()=>{
    const info=await generateTestKey()
    setPair(info)
    download(info.secret,'MyBill-测试恢复密钥-'+info.secret.keyId+'.key')
  })
  const saveKey=()=>run(async()=>{
    check(pair,'请先生成测试密钥')
    await client.mutate('vault-setup',{publicKey:pair.publicKey})
    setPair(undefined)
    client.notice('已设置测试公钥')
  })
  const save=()=>run(async()=>{
    const {envelope}=await client.api<{envelope:Envelope}>('vault-export')
    download(envelope,'MyBill-测试导出-'+s.book.id+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'.billbak')
  })
  const restore=()=>run(async()=>{
    check(preview,'请先解密预览')
    const copy=await client.mutate<{label:string}>('restore',{snapshot:preview})
    setPreview(undefined)
    client.notice('已创建'+copy.label+'，原账本保持不变')
    show({type:'switch'})
  })
  return <>
    <section className="panel stack">
      <h2>本机加密副本</h2>
      <div className="warning">这里仅用于虚构账目演练。副本和主库在同一台电脑，未连接独立备份服务。测试服务运行时，每日首次同步会尝试生成当日副本。</div>
      {status.queue.length>0&&<p className="warning">尚未同步的 {status.queue.length} 笔不包含在副本中。</p>}
      {!b.keyId?<><p>测试密钥由浏览器生成。请分开保存密钥文件和加密副本，丢失密钥将无法恢复对应副本。</p>
        {!pair?<button className="button" onClick={generate} disabled={off}><KeyRound size={16}/>生成并下载测试恢复密钥</button>:
          <div className="row"><button className="button" onClick={()=>download(pair.secret,'MyBill-'+pair.secret.keyId+'.key')}>重新下载密钥</button>
            <button className="button primary" onClick={saveKey} disabled={off}>已保管密钥，启用本机演练</button></div>}</>:
        <>
          <dl className="facts"><dt>测试公钥编号</dt><dd>{b.keyId}</dd><dt>最近成功</dt><dd>{b.last?timeText(b.last):'待首次生成'}</dd><dt>截止版本</dt><dd>{b.version??'—'}</dd></dl>
          <ErrorLine message={b.error}/>
          <div className="row"><button className="button primary" onClick={save} disabled={off}><Download size={16}/>手动加密导出</button>
            <button className="button" disabled={off} onClick={()=>run(async()=>{await client.mutate('vault-run');client.notice('当前副本已更新')})}>更新今日副本</button>
            <button className="text-btn" onClick={()=>setDisconnect(!disconnect)}>停用演练</button></div>
          {disconnect&&<div className="warning">停用后保留已有副本和原测试密钥的对应关系。
            <button className="button" onClick={()=>run(async()=>{await client.mutate('vault-stop');setDisconnect(false)})}>确认停用</button></div>}
        </>}
      {dates.length>0&&<details className="subfold"><summary>本机历史副本 · {dates.length} 份</summary>
        {dates.map(date=><button className="setting-row" key={date} onClick={()=>run(async()=>{
          const data=await client.api<Envelope>('vault-download',{date})
          download(data,'MyBill-本机副本-'+date+'.billbak')
        })}><span>{date}</span><Download size={16}/>下载</button>)}</details>}
      <ErrorLine message={error}/>
    </section>
    <section className="panel stack">
      <h2>恢复至独立测试账本</h2>
      <p className="subtle">仅选择本工具生成的测试文件。密钥只在此浏览器中使用。确认后，解密内容会导入本机新账本，旧的登录和授权不会恢复。</p>
      <label>加密副本<input type="file" accept=".billbak" onChange={e=>{setArchive(e.target.files?.[0]);setPreview(undefined)}}/></label>
      <label>测试恢复密钥<input type="file" accept=".key" onChange={e=>{setKey(e.target.files?.[0]);setPreview(undefined)}}/></label>
      <button className="button" disabled={!key||!archive||busy} onClick={()=>run(async()=>{
        setPreview(undefined)
        setPreview(await unlock(await readJson(archive),await readJson(key)))
      })}><LockKeyhole size={16}/>解密并预览</button>
      {preview&&hidden&&<button className="button" onClick={toggleHidden}>显示金额并核对副本</button>}
      {preview&&!hidden&&<><Preview snapshot={preview}/><button className="button primary" disabled={off} onClick={restore}><Check size={16}/>确认恢复到新账本</button></>}
      <ErrorLine message={error}/>
      <small className="row"><Shield size={16}/>本机服务不可用时，可按项目说明执行独立恢复。</small>
    </section>
  </>
}
function Preview({snapshot:s}:{snapshot:Snapshot}){
  const entries=s.entries.filter(e=>!e.deleted).sort((a,b)=>a.date.localeCompare(b.date))
  return <div className="stack tight">
    <strong>已校验 {entries.length} 笔 · {entries[0]?.date??'空账本'} {entries.length?'至 '+entries.at(-1)!.date:''}</strong>
    <p>截止版本 {s.revision} · {s.catalog.accounts.length} 个账户 · {s.catalog.categories.length} 项分类 · {s.catalog.tags.length} 个标签 · {s.history.length} 条历史</p>
    {(['cash','cost'] as const).map(view=>{
      const rows=rowsFor(entries,s.catalog,view)
      const t=aggregate(rows)
      const tables=reconciliation(rows,s.catalog)
      return <details className="subfold" key={view}><summary>{view==='cash'?'实际资金流水':'最终消费成本'} · 支出 {yuan(t.expense)}</summary>
        <p>收入 {yuan(t.income)} · 结余 {yuan(t.balance)}</p>
        {([['month','月份'],['category','分类'],['account','账户'],['tag','标签']] as const).map(([field,label])=>
          <details key={field} className="subfold"><summary>{label}小计 · {tables[field].length} 项</summary>
            {field==='tag'&&<p className="subtle">一笔可以有多个标签，标签小计不可直接相加。</p>}
            {tables[field].map(p=><p key={p.id}>{p.label}　{p.count} 笔 · 收入 {yuan(p.income)} · 支出 {yuan(p.expense)}</p>)}
          </details>)}
      </details>
    })}
  </div>
}
