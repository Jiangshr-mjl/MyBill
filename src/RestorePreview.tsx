import { useMemo,useState } from 'react'
import { Check } from 'lucide-react'
import { allEntries } from '../local/ledger.ts'
import type { Replica } from '../local/ledger.ts'
import { lookup,hierarchy } from '../shared/model.ts'
import type { Catalog,Complete,Item } from '../shared/model.ts'
import { reconciliation,rowsFor } from '../shared/report.ts'
import { useApp } from './context.ts'
import { Dialog,ErrorLine,Price,EntryPrice,titleOf,useTask } from './ui.tsx'
import { applyRecovery,project,useVault } from './vault.ts'
import type { Preview } from './vault.ts'

function Subtotals({book}:{book:Replica}){
  const [show,expand]=useState(false)
  const details=useMemo(()=>{
    if(!show)return
    const active=allEntries(book),c=book.info.catalog
    return (['cash','cost'] as const).map(v=>{
      const tables=reconciliation(rowsFor(active,c,v),c)
      return <div key={v} className="backup-breakdown">
        <strong>{v==='cash'?'实际资金流水':'最终消费成本'}</strong>
        {([['month','月份'],['category','分类'],['account','账户'],['tag','标签']] as const).map(([field,label])=>
          <details key={field}>
            <summary>{label}小计 · {tables[field].length} 项</summary>
            {field==='tag'&&<p className="subtle">多标签记录会分别计入各标签。</p>}
            {tables[field].map(p=><p key={p.id}>
              <span>{p.label} · {p.count} 笔</span>
              <span>收入 <Price cents={p.income}/></span><span>支出 <Price cents={p.expense}/></span>
            </p>)}
          </details>)}
      </div>
    })
  },[book,show])
  return <details className="backup-rows" onToggle={e=>expand(e.currentTarget.open)}>
    <summary>核对副本小计</summary>{details}
  </details>
}
function SettingDifferences({base,copy}:{base:Catalog;copy:Catalog}){
  return <details className="backup-rows">
    <summary>核对账本设置</summary>
    <dl className="facts">
      <dt>本机时区</dt><dd>{base.timeZone}</dd>
      <dt>副本时区</dt><dd>{copy.timeZone}</dd>
      <dt>本机默认账户</dt><dd>{lookup(base.accounts,base.defaultAccount)}</dd>
      <dt>副本默认账户</dt><dd>{lookup(copy.accounts,copy.defaultAccount)}</dd>
    </dl>
    {([['categories','分类'],['accounts','账户'],['tags','标签']] as const).map(([field,title])=>{
      const describe=(c:Catalog,item?:Item)=>item?
        (field==='categories'?hierarchy(c,item.id):item.name)+(item.disabled?'（已停用）':''):'无'
      const existing=new Map(base[field].map(i=>[i.id,i]))
      const changes=copy[field].flatMap(i=>{
        const current=describe(base,existing.get(i.id)),incoming=describe(copy,i)
        return current===incoming?[]:[<p key={i.id}>{title}　{current} → {incoming}</p>]
      })
      return changes.length?<div key={field} className="backup-breakdown">{changes}</div>:null
    })}
  </details>
}
function EntryLine({label,e,book}:{label:string;e:Complete;book:Replica}){
  const c=book.info.catalog
  return <span className="restore-line">
    <span>{label}　{titleOf(e,c)}</span><EntryPrice e={e}/>
    <small>{e.date} · {hierarchy(c,e.category)} · {lookup(c.accounts,e.account)}
      {e.tags.map(id=>' · '+lookup(c.tags,id))}</small>
  </span>
}
export function RestorePreview({preview,cancel,complete}:{preview:Preview;cancel:()=>void;complete:()=>void}){
  const {s,hidden,toggleHidden}=useApp()
  const {base,image,plan}=preview
  const [ids,select]=useState(new Set<string>())
  const [settings,chooseSettings]=useState(false)
  const [limit,more]=useState(10)
  const [confirm,ask]=useState<{folderId?:string}>()
  const {config}=useVault()
  const {busy,run,error}=useTask()
  const {result,error:blocked}=useMemo(()=>project(base,image,ids,settings),[base,image,ids,settings])
  const outdated=s.revision!==base.info.revision
  const stamp=new Date(image.captured).toLocaleString('zh-CN',{hour12:false,timeZone:image.book.info.catalog.timeZone})
  const problem=outdated?'预览后本机已有变化，请重新预览':error||blocked
  const apply=()=>run(async()=>{
    if(!result?.changed||hidden||outdated)return
    try{await applyRecovery(preview,result.book,confirm?.folderId);complete()}
    finally{ask(undefined)}
  })
  const restored=result?.total
  const summary=restored&&<dl className="facts">
    <dt>有效账目</dt><dd>{plan.base.active} 笔 → {restored.active} 笔</dd>
    <dt>预计结余</dt><dd><Price cents={restored.income-restored.expense}/></dd>
    {result!.book.review.length>0&&<><dt>待核对</dt><dd>{result!.book.review.length} 笔</dd></>}
  </dl>
  return <div className="backup-flow restore-preview">
    <section className="stack">
      <div className="row split"><h2>恢复预览</h2><button className="text-btn" disabled={busy} onClick={cancel}>取消恢复</button></div>
      <div className="stack tight">
        <strong>{stamp} 的副本</strong>
        <dl className="facts">
          <dt>有效账目</dt><dd>{plan.backup.active} 笔</dd>
          <dt>收入</dt><dd><Price cents={plan.backup.income}/></dd>
          <dt>净支出</dt><dd><Price cents={plan.backup.expense}/></dd>
          <dt>回收站</dt><dd>{plan.backup.items-plan.backup.active} 笔</dd>
          <dt>修改历史</dt><dd>{plan.backup.versions} 条</dd>
        </dl>
        {!hidden&&<Subtotals book={image.book}/>}
      </div>
    </section>
    {hidden?<section><button onClick={toggleHidden} className="button">显示金额后核对</button></section>:<>
      <section className="stack tight">
        <h2>{plan.fresh?'恢复到本机':'核对差异'}</h2>
        <p>{plan.fresh?'恢复账目、分类和近期历史。保留本机身份和授权。':
          (plan.additions?'补入 '+plan.additions+' 笔缺失记录。':'')+'默认保留本机已有账目。副本里的删除不会删除本机记录。'}</p>
        {plan.pending>0&&<p>另有 {plan.pending} 笔待核对，不计入收支。</p>}
        {plan.settings&&<SettingDifferences base={base.info.catalog} copy={image.book.info.catalog}/>}
        {plan.settings&&<label className="restore-choice">
          <input type="checkbox" checked={settings} onChange={e=>chooseSettings(e.target.checked)}/>
          <span>采用副本的分类、账户、标签与时区<small>保留本机新增项。未勾选时优先保留本机设置。</small></span>
        </label>}
        {!!plan.choices.length&&<>
          <p className="subtle">有 {plan.choices.length} 笔需要选择。只勾选要从副本找回的记录。</p>
          {plan.choices.slice(0,limit).map(row=><label className="restore-choice" key={row.id}>
            <input type="checkbox" aria-label={{deleted:'找回',similar:'另加',different:'改回'}[row.reason]+titleOf(row.backup,image.book.info.catalog)}
              checked={ids.has(row.id)} onChange={e=>{
                const next=new Set(ids)
                if(e.target.checked)next.add(row.id);else next.delete(row.id)
                select(next)
              }}/>
            <span>
              <strong>{{deleted:'本机已删除，勾选找回',similar:'可能重复，勾选保留两笔',different:'记录不同，勾选改回副本版本'}[row.reason]}</strong>
              <EntryLine label="副本" e={row.backup} book={image.book}/>
              {row.current&&!row.current.deleted&&<EntryLine label="本机" e={row.current} book={base}/>}
              {row.current&&row.current.note!==row.backup.note&&<small>私人备注不同</small>}
            </span>
          </label>)}
          {limit<plan.choices.length&&<button className="text-btn" onClick={()=>more(limit+20)}>显示更多</button>}
        </>}
      </section>
      <section className="stack tight">
        {summary}
        {!result?.changed&&!problem&&<p role="status">{plan.choices.length||plan.settings?'未选择变更，当前账本保持不变。':'没有需要恢复的记录。'}</p>}
        <ErrorLine message={problem}/>
        <div className="row backup-actions">
          <button className="button primary" disabled={busy||!result?.changed||outdated}
            onClick={()=>ask({folderId:config?.folder&&!config.paused&&!plan.fresh?config.folderId:undefined})}>核对恢复结果</button>
          <button className="button" disabled={busy} onClick={cancel}>返回</button>
        </div>
      </section>
      {confirm&&result&&<Dialog title="确认恢复到本机？" busy={busy} onClose={()=>ask(undefined)}>
        <div className="modal-body stack">
          {summary}
          {settings&&<p>将采用副本设置，默认账户为{lookup(image.book.info.catalog.accounts,image.book.info.catalog.defaultAccount)}，时区为 {image.book.info.catalog.timeZone}。</p>}
          {confirm.folderId&&<p>会先保存一份恢复前副本，供你核对。仅保留最近一次。</p>}
          {!confirm.folderId&&!plan.fresh&&<p>自动备份未开启，本次不会保存恢复前副本。可先返回手动加密导出。</p>}
          <p>本次操作只写入这台设备。下次同步时，恢复的变更会传给已配对设备。</p>
          <ErrorLine message={problem}/>
        </div>
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={()=>ask(undefined)}>返回核对</button>
          <button className="button primary" disabled={busy||outdated} onClick={apply}><Check size={16}/>确认恢复</button>
        </div>
      </Dialog>}
    </>}
  </div>
}
