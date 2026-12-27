import { useState } from 'react'
import { ArrowRight, Bot, ChevronRight, ShieldCheck, CircleCheck, LockKeyhole } from 'lucide-react'
import { parseExample } from '../shared/example-agent.ts'
import { client } from './client.ts'
import { useApp } from './context.ts'
import { Dialog, Empty, Segments, titleOf, timeText, useTask, ErrorLine, IconTile } from './ui.tsx'
import { check, hierarchy, lookup, parseMoney, yuan } from '../shared/model.ts'
import type { AddResult, Change, Draft, Proposal, Catalog } from '../shared/model.ts'
import type { Totals } from '../shared/report.ts'

const actionName={edit:'修改',delete:'删除',note:'读取私人备注'}
function stateStyle(state:Proposal['state']){
  if(state==='pending'||state==='stale')return 'status amber'
  return state==='accepted'||state==='used'?'status':'status neutral'
}
const stateName={pending:'待本人确认',accepted:'已确认',rejected:'已拒绝',expired:'已过期',revoked:'已撤销',stale:'原记录已变化',used:'已使用'}
function summary(p:Proposal,c:Catalog){
  return p.before.length>1?p.before.length+' 笔账目':titleOf(p.before[0],c)
}
function changeText(p:Proposal,c:Catalog){
  const before=p.before[0]
  const patch=p.targets[0].patch
  if(p.type==='note')return '仅限本次指定记录'
  if(p.type==='delete')return '共 '+yuan(p.before.reduce((a,b)=>a+b.cents,0))
  if(p.before.length>1)return '批量处理'
  if(patch?.cents)return yuan(before.cents)+' → '+yuan(patch.cents)
  if(patch?.category)return hierarchy(c,before.category)+' → '+hierarchy(c,patch.category)
  return p.reason
}
export function Requests(){
  const {s,show,status,pending,go,hidden}=useApp()
  const [filter,setFilter]=useState<'open'|'past'>('open')
  const list=s.proposals.filter(p=>filter==='open'?p.state==='pending':p.state!=='pending')
  return <div className="pages-narrow column">
    <div className="tools">
      <Segments value={filter} onChange={setFilter} label="审批状态" options={[['open','待确认 ('+pending+')'],['past','处理记录']]}/>
      {s.agent?<button className="button desktop" disabled={!status.connected} onClick={()=>show({type:'simulator'})}><Bot size={18}/>模拟 Agent 操作</button>:
        <button className="text-btn desktop" onClick={()=>go('settings')}>前往设置启用模拟</button>}
    </div>
    <div className="panel approvals">
      <div className="section-head"><h2>Agent 申请</h2><span className="subtle">{s.book.label}</span></div>
      {list.map(p=><button key={p.id} className="approval-row" onClick={()=>show({type:'proposal',id:p.id})}>
        <span className="agent-symbol"><Bot size={21}/></span>
        <span className="approval-title"><strong>{actionName[p.type]} · {summary(p,s.catalog)}</strong><small>模拟 Agent　{timeText(p.created)}</small></span>
        <span className="approval-impact">{hidden&&p.type!=='note'?'••••':changeText(p,s.catalog)}</span>
        <span className={stateStyle(p.state)}>{stateName[p.state]}</span>
        <ChevronRight size={16}/>
      </button>)}
      {!list.length&&<Empty title={filter==='open'?'目前没有需要确认的申请':'还没有处理记录'} text="模拟 Agent 提交的修改、删除和备注读取申请会出现在这里。"/>}
    </div>
    <p className="subtle approval-help"><ShieldCheck size={16}/>打开申请不会改账。只有你在本页明确确认后，申请才会执行。</p>
  </div>
}
export function Review({id}:{id:string}){
  const {s,show,status}=useApp(),c=s.catalog
  const p=s.proposals.find(p=>p.id===id)
  const close=()=>show()
  const {busy,error,run}=useTask()
  if(!p)return <Dialog title="申请详情" onClose={close}><Empty title="该申请已失效"/></Dialog>
  const decide=(approve:boolean)=>run(async()=>{
    const result=await client.mutate<{state:Proposal['state'];changed:boolean}>('decide',{id,approve})
    client.notice(result.state==='stale'?'记录已变化，请重新发起申请':stateName[result.state])
    close()
  })
  const from=p.before.reduce((v,r)=>v+r.cents,0)
  const to=p.type==='delete'?0:p.targets.reduce((v,t,i)=>v+(t.patch?.cents??p.before[i].cents),0)
  const stale=p.state==='stale'
  return <Dialog title={'申请'+actionName[p.type]} onClose={close} busy={busy}>
    <div className="modal-body stack">
      <div className="info-pair"><span className="row"><Bot size={18}/>模拟 Agent</span><span className={stateStyle(p.state)}>{stateName[p.state]}</span></div>
      <p>{p.reason} · 共 {p.targets.length} 笔</p>
      {p.before.map((e,i)=>{
        const patch=p.targets[i].patch
        const current=s.entries.find(v=>v.id===e.id)
        return <div className="proposal-detail" key={e.id}>
          <div className="row"><IconTile category={e.category} small/><strong>{titleOf(e,c)}</strong><small>{e.date}</small></div>
          <p className="subtle">{hierarchy(c,e.category)}　{lookup(c.accounts,e.account)} · {yuan(e.cents)}</p>
          {patch?.cents!==undefined&&<div className="diff"><div><small>申请时金额</small><strong>{yuan(e.cents)}</strong></div><ArrowRight size={18}/><div><small>申请金额</small><strong>{yuan(patch.cents)}</strong></div></div>}
          {patch?.tags&&<p>标签　{e.tags.map(id=>lookup(c.tags,id)).join('、')||'无'} → {patch.tags.map(id=>lookup(c.tags,id)).join('、')||'无'}</p>}
          {patch?.category&&<p>分类　{hierarchy(c,e.category)} → {hierarchy(c,patch.category)}</p>}
          {patch?.title!==undefined&&<p>名称　{e.title||'无'} → {patch.title||'无'}</p>}
          {patch?.account!==undefined&&<p>账户　{lookup(c.accounts,e.account)} → {lookup(c.accounts,patch.account)}</p>}
          {patch?.date&&<p>日期　{e.date} → {patch.date}</p>}
          {stale&&<p className="warning">最新金额　{current&&!current.deleted?yuan(current.cents):'已删除'}</p>}
        </div>
      })}
      {p.type==='edit'&&from!==to&&<p>涉及金额{to>from?'增加':'减少'} {yuan(Math.abs(to-from))}</p>}
      {p.type==='note'&&<div className="warning"><LockKeyhole size={15}/> 仅允许模拟 Agent 一次性读取这 {p.targets.length} 笔的私人备注。许可到期后自动失效。</div>}
      {p.type==='delete'&&<p className="warning">确认后将 {p.targets.length} 笔移入回收站，合计 {yuan(from)}，30 天内可恢复。</p>}
      {stale?<p>原申请失效，需按最新记录重新发起。</p>:<p className="subtle">申请时间　{timeText(p.created)}<br/>有效期至　{timeText(p.expires)}</p>}
      <ErrorLine message={error}/>
    </div>
    {p.state==='pending'&&<footer className="modal-actions">
      <button className="button" onClick={()=>decide(false)} disabled={busy||!status.connected}>拒绝</button>
      <button className={'button '+(p.type==='delete'?'danger':'primary')} disabled={busy||!status.connected} onClick={()=>decide(true)}>
        {p.type==='note'?'仅允许本次读取':'确认'+actionName[p.type]}</button>
    </footer>}
  </Dialog>
}

type Simulation='summary'|'details'|'add-many'|'add'|'edit'|'delete'|'note'|'tags'|'read-once'
export function Simulator(){
  const {s,status,show,route,go,today,filtered}=useApp()
  const [type,setType]=useState<Simulation>('summary')
  const [ids,setIds]=useState<string[]>([])
  const [sentence,setSentence]=useState('午饭 28 元，打车 16 元')
  const [price,setPrice]=useState(''),[title,setTitle]=useState(''),[result,setResult]=useState('')
  const [kind,setKind]=useState<'income'|'expense'>('expense')
  const c=s.catalog
  const [cat,setCat]=useState('meal')
  const [tag,setTag]=useState(c.tags.find(t=>!t.disabled)?.id??'')
  const [op,setOp]=useState(()=>crypto.randomUUID())
  const {busy,error,run,setError}=useTask()
  const selections=['edit','delete','note','tags'].includes(type)
  const permitted=s.proposals.find(p=>p.type==='note'&&p.state==='accepted')
  const eligible=[...filtered]
    .sort((a,b)=>b.date.localeCompare(a.date)||b.created-a.created)
  const simulate=<T,>(action:string,input:unknown)=>client.mutate<T>('simulate',{action,input})
  const submit=()=>run(async()=>{
    setResult('')
    if(type==='summary'||type==='details'){
      const filter=route.filter
      const stats=await simulate<Totals&{revision:number;scope:string}>('summary',{filter})
      let msg='收入 '+yuan(stats.income)+'　支出 '+yuan(stats.expense)+'　结余 '+yuan(stats.balance)
      if(type==='details'){
        const {results,more}=await simulate<{results:EntrySummary[];more:boolean}>('details',{scope:stats.scope,revision:stats.revision,filter})
        msg+='\n'+results.map(e=>e.date+'　'+(e.title||lookup(c.categories,e.category))+'　'+yuan(e.cents)).join('\n')+(more?'\n已展示前 20 笔':'')
      }
      setResult(msg)
    }else if(type==='read-once'){
      check(permitted,'没有可用的单次读取许可')
      const notes=await simulate<{note:string}[]>('read-once',{id:permitted.id})
      setResult(notes.map(n=>n.note||'该记录无备注').join('\n'))
    }else if(type==='add-many'){
      const drafts=parseExample(sentence,c,today)
      const receipts=await simulate<AddResult[]>('add-many',{op,drafts})
      const total=receipts.reduce((a,r)=>a+(r.entry?.cents??0),0)
      setResult(receipts.map((r,i)=>drafts[i].title+'　'+yuan(drafts[i].cents)+'　'+(r.entry?(r.repeated?'已处理':'已记入'):r.retired?'已删除，未重记':'疑似重复，未入账')).join('\n')+'\n已入账金额合计 '+yuan(total))
      setOp(crypto.randomUUID())
    }else if(type==='add'){
      const draft:Draft={title,kind,category:cat,tags:[],date:today,account:c.defaultAccount,cents:parseMoney(price)}
      const r=await simulate<AddResult>('add',{op,draft})
      check(r.entry,'发现相似记录，未重复添加。请由本人到明细核对。')
      setResult('已直接记入 '+yuan(r.entry.cents))
      setOp(crypto.randomUUID());setPrice('');setTitle('')
    }else{
      const chosen=eligible.filter(e=>ids.includes(e.id))
      check(chosen.length&&chosen.length===ids.length,'请选择要处理的记录')
      const targets:Change[]=chosen.map(e=>({id:e.id,version:e.version,
        ...(type==='edit'?{patch:{cents:parseMoney(price)}}:type==='tags'?{patch:{tags:[...new Set([...e.tags,tag])]}}:{})}))
      await simulate('request',{type:type==='tags'?'edit':type,targets,reason:type==='tags'?'批量添加标签':'用户指定的测试操作'})
      go('requests',route.filter,route.interval)
      client.notice('已提交申请，等待本人确认')
    }
  })
  return <Dialog title="模拟 Agent 操作" onClose={()=>show()} busy={busy}>
    <div className="modal-body stack">
      <p className="subtle">仅供本机权限测试，未连接 Codex。沿用 {route.filter.start} 至 {route.filter.end} 的{route.filter.view==='cash'?'实际资金流水':'最终消费成本'}及筛选条件，共 {eligible.length} 笔。</p>
      <label>操作<select value={type} onChange={e=>{setType(e.target.value as Simulation);setIds([]);setResult('');setError('');setPrice('')}}>
        <option value="summary">查询汇总</option><option value="details">按需读取明细</option><option value="add">直接新增一笔</option><option value="add-many">一句话新增多笔</option>
        <option value="edit">申请修改金额</option><option value="tags">申请批量添加标签</option><option value="delete">申请删除</option>
        <option value="note">申请读取指定私人备注</option><option value="read-once">使用已批准的单次备注许可</option>
      </select></label>
      {type==='add-many'&&<label>模拟指令<textarea rows={2} value={sentence} onChange={e=>setSentence(e.target.value)} maxLength={500}/><small>按今天和当前默认账户录入。可使用午饭、打车、工资等明确分类。</small></label>}
      {type==='add'&&<>
        <Segments value={kind} options={[['expense','支出'],['income','收入']]} label="新增类型" onChange={v=>{setKind(v);setCat(c.categories.find(k=>k.flow===v&&!k.disabled)?.id||'')}}/>
        <label>项目<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={80}/></label>
        <label>分类<select value={cat} onChange={e=>setCat(e.target.value)}>{c.categories.filter(k=>!k.disabled&&k.flow===kind).map(k=><option key={k.id} value={k.id}>{hierarchy(c,k.id)}</option>)}</select></label>
      </>}
      {selections&&<div>
        <h3>选择记录 · {ids.length} 笔</h3>
        <div className="check-list">
          {eligible.length===0&&<p className="subtle">当前时段没有收支记录。</p>}
          {eligible.map(e=><label key={e.id}><input type={type==='edit'?'radio':'checkbox'} name="targets" checked={ids.includes(e.id)}
            onChange={ev=>setIds(type==='edit'?[e.id]:ev.target.checked?[...ids,e.id]:ids.filter(id=>id!==e.id))}/>
            <span>{e.date}　{titleOf(e,c)}</span><strong>{yuan(e.cents)}</strong></label>)}
        </div>
      </div>}
      {(type==='edit'||type==='add')&&<label>{type==='edit'?'新金额':'金额'}<input value={price} inputMode="decimal" onChange={e=>setPrice(e.target.value)}/></label>}
      {type==='tags'&&<label>标签<select value={tag} onChange={e=>setTag(e.target.value)}>{c.tags.filter(t=>!t.disabled).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
      {type==='read-once'&&<p>{permitted?'允许读取 '+permitted.targets.length+' 笔的私人备注，读取后即失效。':'暂无有效许可'}</p>}
      {result&&<div className="simulation-result" role="status">{result}</div>}
      <ErrorLine message={error}/>
    </div>
    <footer className="modal-actions">
      <button className="button" onClick={()=>show()}>关闭</button>
      <button className="button primary" onClick={submit} disabled={busy||!status.connected}>
        <CircleCheck size={16}/>{selections?'提交申请':(type==='add'||type==='add-many')?'直接新增':'模拟查询'}
      </button>
    </footer>
  </Dialog>
}
interface EntrySummary { title:string;category:string;cents:number;date:string }
