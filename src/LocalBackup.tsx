import { useState } from 'react'
import { Check,ChevronRight,Download,FolderOpen,KeyRound,RotateCcw,Save } from 'lucide-react'
import { Issue,today } from '../shared/model.ts'
import type { Saved } from '../local/backup-files.ts'
import { useApp } from './context.ts'
import { Dialog,ErrorLine,timeText,useTask } from './ui.tsx'
import { useVault,makeKey,writeKey,activate,exportCopy,startDaily,disconnect,openCopy,inspectCopy,retry,setPaused } from './vault.ts'
import type { Preview } from './vault.ts'
import { RestorePreview } from './RestorePreview.tsx'
import { client } from './client.ts'

export function backupLabel(view:ReturnType<typeof useVault>,revision:number,zone:string){
  const c=view.config
  if(view.warning||c?.error)return '需处理'
  if(view.busy)return '处理中'
  if(!view.ready)return '读取中'
  if(!c)return '未设置'
  if(!c.folder)return '手动导出'
  if(c.paused)return '已暂停'
  if(c.copies[0]?.revision!==revision||c.copies[0].day!==today(zone))return '待备份'
  return '自动备份已开启'
}
const size=(bytes:number)=>bytes<1048576?Math.ceil(bytes/1024)+' KB':(bytes/1048576).toFixed(1)+' MB'
const suffix=(id:string)=>id.slice(-8).toUpperCase()
type Key=Awaited<ReturnType<typeof makeKey>>
type Pending={data:string;source:string}
export function LocalBackup(){
  const {s}=useApp()
  const view=useVault()
  const c=view.config
  const {run,busy,error,setError}=useTask()
  const [announcement,say]=useState('')
  const [working,setWorking]=useState('')
  const [fresh,setFresh]=useState<Key>()
  const [expected,expect]=useState('')
  const [copy,setCopy]=useState<Pending>()
  const [preview,setPreview]=useState<Preview>()
  const [stop,askStop]=useState<'folder'|'key'>()
  const off=busy||view.busy
  function perform(label:string,task:()=>Promise<unknown>,success=''){
    void run(async()=>{
      say('');setWorking(label)
      try{await task();say(success)}
      catch(e){if(!(e instanceof Issue&&e.code==='cancel'))throw e}
      finally{setWorking('')}
    })
  }
  const read=(entry?:Saved)=>perform('读取副本',async()=>{
    const data=await openCopy(entry)
    setFresh(undefined);expect('')
    setCopy({data,source:entry?entry.day+(entry.name===view.config?.beforeRestore?.name?' 的恢复前副本':' 的自动备份'):'已选择加密副本'})
    window.scrollTo(0,0)
  })
  const clear=()=>{setError('');setPreview(undefined);setCopy(undefined);say('');window.scrollTo(0,0)}
  const last=c?.copies[0]
  const current=last?.revision===s.revision&&last.day===today(s.catalog.timeZone)
  const feedback=<>
    {(error||view.warning||c?.error)&&<ErrorLine message={error||view.warning||c?.error}/>}
    {working?<p role="status" className="subtle">{working}…</p>:announcement&&<p role="status" className="link-success row"><Check size={16}/>{announcement}</p>}
  </>
  if(preview)return <RestorePreview preview={preview} cancel={clear} complete={()=>{clear();say('恢复完成，本机账本已更新');client.notice('恢复完成')}}/>
  if(copy)return <section className="panel stack backup-flow">
    <h2>从备份恢复</h2>
    <p>{copy.source}。请打开与它配套的恢复密钥文件。</p>
    <p className="subtle">先在本机解密并预览。确认前不会改动账本。</p>
    <div className="row backup-actions">
      <button className="button primary" disabled={off} onClick={()=>perform('解密并核对',async()=>{
        const result=await inspectCopy(copy.data)
        setPreview(result);setCopy(undefined)
      })}><KeyRound size={17}/>选择密钥并预览</button>
      <button className="button" disabled={off} onClick={clear}>取消</button>
    </div>
    {feedback}
  </section>
  return <div className="backup-flow">
    <section className="stack">
      <div className="row split">
        <h2>{c?'本机备份':'备份与恢复'}</h2>
        {c&&<span className="subtle">{view.busy?'处理中…':c.folder?c.paused?'自动备份已暂停':c.error?'备份未完成':current?'已备份':'待备份':'已验证密钥'}</span>}
      </div>
      {!view.ready?<p className="subtle">{!view.warning&&'正在读取备份设置…'}</p>:!c?<div className="stack tight">
        {expected?<>
          <strong>验证刚保存的密钥</strong>
          <p>重新打开末尾为 {suffix(expected)} 的 .key 文件，确认它可以解密。</p>
          <div className="row backup-actions">
            <button className="button primary" disabled={off} onClick={()=>perform('验证密钥',async()=>{await activate(expected);expect('')})}>选择已保存的密钥</button>
            <button className="text-btn" disabled={off} onClick={()=>{expect('');setError('')}}>返回</button>
          </div>
        </>:fresh?<>
          <strong>请将密钥单独保存</strong>
          <p>密钥没有密码。请放在安全的本地位置，与备份分开保管。</p>
          <div className="row backup-actions">
            <button className="button primary" disabled={off} onClick={()=>perform('保存密钥',async()=>{
              await writeKey(fresh);expect(fresh.keyId);setFresh(undefined)
            })}><Save size={17}/>保存密钥文件</button>
            <button className="text-btn" disabled={off} onClick={()=>{setFresh(undefined);setError('')}}>取消</button>
          </div>
        </>:<>
          <p>先保存一份恢复密钥。密钥丢失后，已有副本将无法解密。</p>
          <div className="row backup-actions">
            <button className="button primary" disabled={off} onClick={()=>perform('生成密钥',async()=>setFresh(await makeKey()))}>
              <KeyRound size={17}/>生成恢复密钥</button>
            <button className="button" disabled={off} onClick={()=>perform('验证密钥',()=>activate())}>使用已有密钥</button>
          </div>
        </>}
      </div>:<>
        {c.folder?<div className="stack tight">
          <dl className="facts">
            <dt>最近成功</dt><dd>{last?timeText(last.at):'暂无'}</dd>
            <dt>备份文件夹</dt><dd>{c.folder.label}</dd>
          </dl>
          <div className="row backup-actions">
            {c.paused?<button className="button primary" disabled={off} onClick={()=>perform('恢复自动备份',()=>setPaused(false),'自动备份已恢复')}>继续自动备份</button>:
              <button className="button primary" disabled={off} onClick={()=>perform('保存并校验',retry,'当天副本已更新并校验')}>
                <Save size={16}/>{c.error?'重试备份':'立即备份'}</button>}
            <button className="button" disabled={off} onClick={()=>perform('加密并导出',exportCopy,'文件已导出并校验')}><Download size={16}/>手动加密导出</button>
          </div>
        </div>:<div className="stack tight">
          <p>选择本地专用文件夹。使用 MyBill 时每天自动备份，有变更时更新当天的副本。</p>
          <p className="subtle">保留最近 30 个备份日。请避开云同步目录和存放密钥的文件夹。</p>
          <div className="row backup-actions">
            <button className="button primary" disabled={off} onClick={()=>perform('保存并校验',startDaily,'自动备份已开启，首份副本已校验')}>
              <FolderOpen size={17}/>选择文件夹并开启</button>
            <button className="button" disabled={off} onClick={()=>perform('加密并导出',exportCopy,'文件已导出并校验')}><Download size={16}/>手动加密导出</button>
          </div>
        </div>}
      </>}
      {feedback}
    </section>
    <section className="settings-list">
      <h2>恢复账本</h2>
      <button className="setting-row" disabled={off} onClick={()=>read()}><RotateCcw size={18}/><span>从文件恢复</span>
        <small>先预览</small><ChevronRight size={16}/></button>
      {c?.beforeRestore&&<button className="setting-row" disabled={off} onClick={()=>read(c.beforeRestore)}>
        <span>上次恢复前的副本</span><small>{timeText(c.beforeRestore.at)}</small><ChevronRight size={16}/></button>}
      {c&&c.copies.length>0&&<details className="backup-rows">
        <summary>自动备份记录<span>{c.copies.length} 份</span></summary>
        {c.copies.map(entry=><button className="setting-row" key={entry.name} disabled={off} onClick={()=>read(entry)}>
          <span>{entry.day}　{new Date(entry.at).toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit',timeZone:s.catalog.timeZone})}</span>
          <small>{size(entry.size)}</small><ChevronRight size={16}/></button>)}
      </details>}
    </section>
    {c&&<section className="settings-list">
      <details className="backup-rows">
        <summary>管理备份<span>密钥尾号 {suffix(c.keyId)}</span></summary>
        {c.folder&&<>
          {!c.paused&&<button className="setting-row" disabled={off} onClick={()=>perform('暂停备份',()=>setPaused(true),'已暂停，文件保持不变')}>暂停自动备份</button>}
          <button className="setting-row" disabled={off} onClick={()=>askStop('folder')}>停用此文件夹</button>
          {c.cleanup&&<p className="subtle">有旧文件未清理。已保留新副本，可在所选文件夹核对。</p>}
        </>}
        <button className="setting-row red" disabled={off} onClick={()=>askStop('key')}>停用本机密钥</button>
      </details>
    </section>}
    {stop&&<Dialog title={stop==='key'?'停用本机密钥？':'停用此文件夹？'} onClose={()=>askStop(undefined)} busy={off}>
      <div className="modal-body stack">
        <p>自动备份将停止，本机不再显示这份备份列表。已保存的文件会保留，仍可从文件恢复。</p>
        {stop==='key'&&<p>请保留原密钥，它仍是解密旧副本所必需的。</p>}
      </div>
      <div className="modal-actions">
        <button className="button" disabled={off} onClick={()=>askStop(undefined)}>取消</button>
        <button className="button danger" disabled={off} onClick={()=>{askStop(undefined);perform('停用',()=>disconnect(stop==='key'),'已停用，原文件保留')}}>确认停用</button>
      </div>
    </Dialog>}
  </div>
}
