import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, ChevronRight, History as HistoryIcon, RotateCcw, Pencil, Trash2, CornerDownLeft, LockKeyhole } from 'lucide-react'
import { client,problem } from './client.ts'
import { personal } from './mode.ts'
import { useApp } from './context.ts'
import type { EditMode } from './context.ts'
import { check,flowLabel,hierarchy,lookup,parseMoney,rootId,yuan } from '../shared/model.ts'
import type { Draft,Complete,History } from '../shared/model.ts'
import { allowedCategory, cleanDraft } from '../shared/catalog.ts'
import { Dialog, IconTile, EntryPrice, Price, ErrorLine, Segments, titleOf, timeText, ChoiceGroup, useTask } from './ui.tsx'

export function EntryForm({mode}:{mode:EditMode}){
  const {s,show,today,status,go}=useApp()
  const {edit,refund,pending,initial}=mode
  const c=s.catalog
  const start=initial??pending?.draft
  const sumRefunded=refund?s.entries.filter(e=>!e.deleted&&e.original===refund.id).reduce((v,e)=>v+e.cents,0):0
  const fresh=!edit&&!pending&&!refund&&!initial
  const input=useRef<HTMLInputElement>(null)
  const [receipt,setReceipt]=useState('')
  const [op,setOp]=useState(()=>pending?.id??crypto.randomUUID())
  const [price,setPrice]=useState(start?(start.cents/100).toFixed(2):'')
  const [data,setData]=useState<Draft>(()=>start??{
    date:today,title:refund?('退款 · '+titleOf(refund,c)).slice(0,80):'',cents:0,
    category:refund?.category??'',kind:refund?'refund':'expense',tags:refund?.tags??[],note:'',
    account:refund?refund.account:c.defaultAccount,...(refund?{original:refund.id}:{})
  })
  const {error,busy,run}=useTask()
  const latest=edit?s.entries.find(e=>e.id===edit.id):undefined
  const stale=edit&&latest?.version!==edit.version
  const set=(patch:Partial<Draft>)=>setData(prev=>({...prev,...patch}))
  const category=edit&&data.kind==='refund'?s.entries.find(e=>e.id===edit.original)?.category??data.category:data.category
  const group=rootId(c,category)
  const sub=c.categories.filter(k=>k.parent===group&&(allowedCategory(c,k.id)||data.category===k.id))
  const close=()=>show()
  const submit=(again=false)=>run(async()=>{
    setReceipt('')
    const cents=parseMoney(price)
    if(refund)check(cents<=refund.cents-sumRefunded,'超过剩余可退金额')
    if(data.kind==='expense'||data.kind==='income')check(data.category,'请选择一级分类')
    const payload=cleanDraft({...data,cents},c,edit,data.kind==='refund')
    if(edit) {
      try{await client.mutate('edit',{target:{id:edit.id,version:edit.version},draft:payload})}
      catch(e){await client.refresh(true);throw e}
      client.notice('已保存修改')
      close()
      return
    }
    const queued=await client.enqueue(payload,op,pending)
    if(queued&&queued.status!=='queued'){go('sync');return}
    if(!again||!fresh){close();return}
    setOp(crypto.randomUUID())
    setPrice('')
    setData({date:data.date,kind:data.kind,account:data.account,title:'',category:'',cents:0,tags:[],note:''})
    setReceipt(queued?'上一笔已存本机，待同步':'上一笔已记入账本')
    requestAnimationFrame(()=>{
      input.current?.focus({preventScroll:true})
      input.current?.closest('.modal-body')?.scrollTo(0,0)
    })
  })
  const title=edit?'修改账目':refund?'登记退款':pending?'核对待传记录':'记一笔'
  return <Dialog title={title} onClose={close} busy={busy} back={edit?()=>show({type:'detail',id:edit.id}):undefined}>
    <form className="entry-form" onSubmit={e=>{e.preventDefault();void submit()}}>
      <div className="modal-body stack">
        {!edit&&!refund?<Segments label="收支类型" value={data.kind} options={[['expense','支出'],['income','收入'],['transfer','不计收支']]}
          onChange={kind=>{if(kind!==data.kind)set({kind,category:''})}}/>:
          refund?<div className="refund-context">
            <strong>{titleOf(refund,c)}</strong>
            <dl className="amount-strip">
              <div><dt>原价</dt><dd><Price cents={refund.cents}/></dd></div>
              <div><dt>已退</dt><dd><Price cents={sumRefunded}/></dd></div>
              <div><dt>可退</dt><dd><Price cents={refund.cents-sumRefunded}/></dd></div>
            </dl>
          </div>:<p className="subtle">{flowLabel[data.kind]}</p>}
        {receipt&&<div className="receipt" role="status">{receipt}，可继续记账</div>}
        <label className="amount-field"><span>金额</span><div><span>¥</span><input ref={input} aria-label="金额" required inputMode="decimal" data-first
          autoComplete="off" maxLength={13} value={price} onFocus={e=>e.target.select()} placeholder="0.00" onChange={e=>{setPrice(e.target.value);setReceipt('')}}/></div></label>
        {(data.kind==='expense'||data.kind==='income')&&<div className="category-block">
          <h3>分类</h3>
          <div className="category-picker" role="group" aria-label="一级分类">
            {c.categories.filter(k=>!k.parent&&k.flow===data.kind&&(!k.disabled||group===k.id)).map(k=>
              <button type="button" key={k.id} aria-pressed={group===k.id} onClick={()=>set({category:k.id})}>
                <IconTile category={k.id}/><span>{k.name}</span></button>)}
          </div>
          {sub.length>0&&<div className="choices subchoices" role="group" aria-label="二级分类">
            <button type="button" aria-pressed={data.category===group} onClick={()=>set({category:group})}>不细分</button>
            {sub.map(k=><button type="button" key={k.id} aria-pressed={data.category===k.id} onClick={()=>set({category:k.id})}>{k.name}</button>)}
          </div>}
        </div>}
        {!personal&&data.kind==='transfer'&&<p className="subtle">本人账户调拨或已记消费的信用卡还款，仅保留明细。</p>}
        {data.kind==='refund'&&<div className="info-pair"><span>原消费分类</span><strong>{hierarchy(c,category)}</strong></div>}
        <label>项目名称<input aria-label="项目名称" placeholder="留空时显示分类名称" value={data.title} maxLength={80} onChange={e=>set({title:e.target.value})}/></label>
        <div className="pair-fields">
          <label>{data.kind==='refund'?'到账日期':'交易日期'}<input type="date" required min={refund?.date??'1900-01-01'} max="2199-12-31" value={data.date} onChange={e=>set({date:e.target.value})}/></label>
          <label>账户<select aria-label="账户" value={data.account??''} onChange={e=>set({account:e.target.value||null})}>
            <option value="">未指定</option>{c.accounts.filter(i=>!i.disabled||i.id===data.account).map(i=>
              <option key={i.id} value={i.id}>{i.name}{i.id===c.defaultAccount?'（默认）':''}{i.disabled?'（停用）':''}</option>)}
          </select></label>
        </div>
        {data.kind!=='refund'&&<div><h3>标签</h3><ChoiceGroup label="标签" items={c.tags.filter(t=>!t.disabled||data.tags.includes(t.id))}
          value={data.tags} onChange={tags=>set({tags})}/></div>}
        <label><LockKeyhole size={14}/> 私人备注{!personal&&<small>默认对 Agent 隐藏</small>}<textarea rows={2} maxLength={1500} aria-label="私人备注" placeholder={personal?'选填':'仅供自己查看'} value={data.note??''} onChange={e=>set({note:e.target.value})}/></label>
      </div>
      <footer className="form-foot">
        {stale?<div className="warning" role="alert">
          {latest&&!latest.deleted?<><p>其他设备已修改这笔账，最新金额 {yuan(latest.cents)}，{hierarchy(c,latest.category)}。当前输入尚未覆盖原账。</p>
            <button className="text-btn" type="button" onClick={()=>show({type:'detail',id:latest.id})}>核对最新记录</button></>:'这笔账已删除，不能继续修改。'}
        </div>:<ErrorLine message={error}/>}
        {!status.connected&&<p className="subtle">{edit||refund?'当前离线。请恢复连接后再提交修改或退款。':'当前离线。保存后，联网打开时自动同步。'}</p>}
        <div className="modal-actions">
          <button className="text-btn" type="button" disabled={busy} onClick={close}>取消</button>
          {fresh&&<button className="button again" type="button" disabled={busy} onClick={e=>{
            if(e.currentTarget.form?.reportValidity())void submit(true)
          }}>保存并继续</button>}
          <button className="button primary" type="submit" disabled={busy||stale||(!status.connected&&!!(edit||refund))}>{busy?'正在保存…':edit?'保存修改':refund?'保存退款':status.connected?'保存':'保存到本机'}</button>
        </div>
      </footer>
    </form>
  </Dialog>
}
export function Detail({id}:{id:string}){
  const {s,show,status,hidden,toggleHidden}=useApp(),c=s.catalog
  const item=s.entries.find(e=>e.id===id)
  const [full,setFull]=useState<Complete>()
  const [history,setHistory]=useState<History[]>()
  const [attempt,retry]=useState(0)
  const [action,setAction]=useState<'delete'|'restore'|History>()
  const {error,setError,run,busy}=useTask()
  useEffect(()=>{
    let current=true
    setAction(undefined);setHistory(undefined);setFull(undefined);setError('')
    if(item&&status.connected)Promise.all([client.api<Complete>('entry',{id}),client.api<History[]>('history',{id})])
      .then(([loaded,history])=>{if(current){setFull(loaded);setHistory(history)}}).catch(e=>{if(current)setError(problem(e))})
    return ()=>{current=false}
  },[id,item?.version,status.connected,attempt])
  const close=()=>show()
  if(!item)return <Dialog title="收支详情" onClose={close}><p className="modal-body">记录不存在或已过保留期。</p></Dialog>
  const refunds=s.entries.filter(r=>!r.deleted&&r.original===id)
  const original=s.entries.find(r=>r.id===item.original)
  const total=refunds.reduce((a,e)=>a+e.cents,0)
  const apply=()=>run(async()=>{
    const remove=action==='delete'
    await client.mutate(remove?'delete':'undo',{target:{id,version:item.version},historyId:typeof action==='object'?action.id:undefined})
    close()
    client.notice(remove?'已移入回收站，30 天内可以恢复':'此笔已恢复')
  })
  const canEdit=status.connected&&full&&full.version===item.version&&!hidden
  const historyState=!status.connected?'联网后查看':history===undefined?(error?'读取失败':'正在读取'):null
  return <Dialog title={item.deleted?'已删除的记录':'收支详情'} onClose={close} detail busy={busy}>
    <div className="modal-body stack">
      <div className="entry-detail-head">
        <IconTile category={item.category} kind={item.kind}/>
        <strong>{titleOf(item,c)}</strong>
        <EntryPrice e={item}/>
        {hidden&&<button type="button" className="text-btn" onClick={toggleHidden}>显示金额</button>}
      </div>
      <dl className="facts">
        <dt>类型</dt><dd>{flowLabel[item.kind]}</dd>
        <dt>{item.kind==='refund'?'到账日期':'交易日期'}</dt><dd>{item.date}</dd>
        {item.kind!=='transfer'&&<><dt>分类</dt><dd>{hierarchy(c,original?.category??item.category)}</dd></>}
        <dt>账户</dt><dd>{lookup(c.accounts,item.account)}</dd>
        <dt>标签</dt><dd>{(original?.tags??item.tags).map(tag=>lookup(c.tags,tag)).join('、')||'无'}</dd>
        <dt>来源</dt><dd>{{agent:'模拟 Agent',manual:'手动录入',sample:'虚构示例'}[item.source]}</dd>
        <dt>私人备注</dt><dd className="private">{full?full.note||'无':historyState??'读取中…'}</dd>
      </dl>
      {original&&<button className="subrow" onClick={()=>show({type:'detail',id:original.id})}><span>原消费　{original.date}</span><EntryPrice e={original}/><ChevronRight size={16}/></button>}
      {item.kind==='expense'&&!item.deleted&&<div className="stack tight">
        <div className="info-pair"><strong>退款</strong><span>已退 <Price cents={total}/>　还可退 <Price cents={item.cents-total}/></span></div>
        {refunds.map(e=><button key={e.id} className="subrow" onClick={()=>show({type:'detail',id:e.id})}><span>{e.date}</span><EntryPrice e={e}/><ChevronRight size={16}/></button>)}
        {item.cents>total&&<button className="button" disabled={!canEdit} onClick={()=>show({type:'form',refund:item})}><CornerDownLeft size={16}/>登记退款</button>}
      </div>}
      <details className="subfold">
        <summary><HistoryIcon size={16}/> 修改历史　{historyState??history?.length}</summary>
        {historyState?<p className="subtle">{!status.connected?'当前离线，联网后查看修改历史。':error?'历史读取失败，请重试。':'正在读取修改历史…'}</p>:history?.length?history.map(h=><HistoryRow key={h.id} h={h} disabled={!canEdit} select={()=>setAction(h)}/>):<p className="subtle">近 30 天没有可查看的变更。</p>}
      </details>
    </div>
    <div className="form-foot">
      <ErrorLine message={error}/>
      {status.connected&&error&&!history&&<button className="button" onClick={()=>retry(attempt+1)}>重新读取详情</button>}
      {action?<><p className="confirm-copy">{action==='delete'?'确认移入回收站？30 天内可以恢复。':action==='restore'?'恢复这一笔，其他账目保持原样。':'将此笔恢复至 '+timeText(action.at)+' 修改前的版本，金额为 '+yuan(action.before.cents)+'。'}</p>
        <div className="modal-actions">
          <button className="button" onClick={()=>setAction(undefined)}>取消</button>
          <button className={'button '+(action==='delete'?'danger':'primary')} onClick={apply} disabled={busy||!canEdit}>{action==='delete'?'确认删除':'确认恢复'}</button>
        </div></>:<div className="modal-actions">
        {item.deleted?<button className="button primary" disabled={!canEdit} onClick={()=>setAction('restore')}><RotateCcw size={16}/>恢复</button>:<>
          <button className="text-btn red" disabled={!canEdit} onClick={()=>setAction('delete')}><Trash2 size={16}/>删除</button>
          <button className="button primary" disabled={!canEdit} onClick={()=>show({type:'form',edit:item,initial:full})}><Pencil size={16}/>编辑</button></>}
      </div>}
    </div>
  </Dialog>
}
function HistoryRow({h,select,disabled}:{h:History;select:()=>void;disabled:boolean}){
  const {s}=useApp()
  return <div className="history-version"><div className="subtle">{timeText(h.at)}　{h.actor==='agent'?'本人批准的 Agent':'手动'}{{edit:'修改',delete:'删除',restore:'恢复'}[h.action]}前</div>
    <div className="row"><ArrowLeftRight size={15}/>{titleOf(h.before,s.catalog)} <EntryPrice e={h.before}/></div>
    <p>{h.before.date} · {hierarchy(s.catalog,h.before.category)} · {lookup(s.catalog.accounts,h.before.account)} · {h.before.tags.map(id=>lookup(s.catalog.tags,id)).join('、')||'无标签'}</p>
    {h.before.note&&<p className="private">私人备注　{h.before.note}</p>}
    {!h.before.deleted&&<button className="text-btn" disabled={disabled} onClick={select}>恢复此版本</button>}
  </div>
}
