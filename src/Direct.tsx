import { useEffect,useState } from 'react'
import { ArrowLeftRight, QrCode, ScanLine, Wifi } from 'lucide-react'
import type { Invite } from '../local/invite.ts'
import { directLifetimeText } from '../local/direct.ts'
import { connectionType } from '../local/wifi.ts'
import { link,useLink } from './link.ts'
import { DirectInstall,PairInvite,WifiDetails } from './Qr.tsx'

export function DirectReceive(){
  const s=useLink()
  const [install,setInstall]=useState(false)
  useEffect(()=>{if(!s.active)setInstall(false)},[s.active])
  if(!s.active||!s.radio)return <div className="stack">
    <p>{s.paired?'开启后，在手机 MyBill 点「直连同步」。':'电脑会临时建立独立 Wi-Fi，供手机安装和配对。'}</p>
    <div className="row qr-buttons">
      <button className="button primary" disabled={s.working} onClick={()=>link.open('',false,true)}>
        <Wifi size={17}/>{s.working?'正在创建网络…':'开启无线直连'}</button>
      {s.starting?<button className="button" onClick={()=>link.cancelOpening()}>取消开启</button>:
        <span className="qr-expiry">完成后自动关闭，{directLifetimeText}</span>}
    </div>
  </div>
  return <div className="stack">
    <div className="row split">
      <strong className="row" role="status"><Wifi size={18}/>直连已开启</strong>
      <span className="subtle">电脑地址　<strong className="local-address">{s.directHost}</strong></span>
    </div>
    {s.code&&s.invite?<PairInvite invite={s.invite} code={s.code}/>:!s.message&&
      <p>在手机 MyBill 里点「无线直连」→「直连同步」。</p>}
    <div className="row split network-name">
      <span className="local-address">{s.radio.ssid}</span>
      <WifiDetails radio={s.radio}/>
    </div>
    <div className="row qr-buttons">
      <button className="button" onClick={()=>link.stop()}>停止直连</button>
      <button className="button" onClick={()=>setInstall(true)}><QrCode size={17}/>{s.paired?'更新安卓版':'扫码安装安卓版'}</button>
    </div>
    {install&&<DirectInstall host={s.directHost} radio={s.radio} paired={s.paired} onClose={()=>setInstall(false)}/>}
  </div>
}

export function DirectSend({ticket,scan,reset,manual,changeManual}:{
  ticket?:Invite;scan:()=>void;reset:()=>void;manual:boolean;changeManual:(value:boolean)=>void
}){
  const s=useLink()
  const [address,setAddress]=useState<string>()
  const [code,setCode]=useState('')
  const [capability]=useState(connectionType)
  const canConnect=capability!=='manual'
  const ready=s.paired||!!ticket
  const host=(ticket?.host??address??s.directHost).trim()
  const showManual=manual||ready&&!canConnect
  const recover=s.paired&&s.pendingPair&&!ticket
  const useManual=()=>link.sync(host,code,ticket,'manual')
  if(s.working)return <div className="stack">
    <p role="status">{s.connecting?'正在连接电脑，请留意系统提示…':'正在核对两端账目…'}</p>
    {s.connecting&&<button className="button" onClick={()=>link.cancelConnect()}>取消连接</button>}
  </div>
  return <div className="stack">
    {ticket?<div className="stack tight">
      <dl className="facts"><dt>电脑地址</dt><dd className="local-address">{ticket.host}</dd></dl>
      <p>请核对地址。两端会合并账目、私人备注和近期历史。</p>
    </div>:!s.message&&!recover&&!showManual&&<p>在电脑「手机安装与配对」中选择「无线直连」，再点「开启无线直连」。</p>}
    {recover&&<button className="text-btn" onClick={scan}>电脑仍显示配对码？重新扫码</button>}
    {showManual&&<form className="stack direct-manual" onSubmit={e=>{e.preventDefault();void useManual()}} autoComplete="off">
      <p>在手机 WLAN 中加入电脑显示的 Wi-Fi，提示无法上网时选择保持连接。</p>
      {!ticket&&<label>电脑直连地址<input required value={address??s.directHost} onChange={e=>setAddress(e.target.value)}
        maxLength={15} inputMode="url" placeholder="填写电脑显示的地址" autoComplete="off" spellCheck={false}/></label>}
      {!ready&&<>
        <label>配对码<input required value={code} onChange={e=>setCode(e.target.value)} maxLength={56}
          placeholder="查看电脑上的手动配对码" autoComplete="off" spellCheck={false}/></label>
        <p>配对会合并两端账目，包括私人备注和近期历史。</p>
      </>}
      <button className="button primary" type="submit" disabled={!host||!ready&&!code.trim()}>{s.paired&&!ticket?'已连接，立即同步':'已连接，配对并同步'}</button>
    </form>}
    {ready&&canConnect&&<>
      {!showManual&&(!s.message||capability!=='parallel')&&<p className="subtle">{capability==='parallel'?'手机支持双 Wi-Fi，连接时请核对网络名称。':
        '手机可能暂时离开当前 Wi-Fi，结束后请确认已恢复。'}</p>}
      <button className={'button'+(showManual?'':' primary')} onClick={()=>{changeManual(false);void link.sync('','',ticket,'auto')}}>
        <ArrowLeftRight size={18}/>{showManual?'改用自动直连':s.paired&&!ticket?'直连同步':'直连并配对'}</button>
    </>}
    {!ready&&<button className="button primary" onClick={scan}><ScanLine size={19}/>扫码配对</button>}
    {(!ready||canConnect)&&<button className="text-btn" aria-expanded={showManual} onClick={()=>changeManual(!showManual)}>
      {showManual?'收起手动连接':ready?'手动连接':'手动配对'}</button>}
    {ticket&&<div className="row split">
      <button className="text-btn" onClick={reset}>取消配对</button>
      <button className="text-btn" onClick={()=>{reset();scan()}}>重新扫码</button>
    </div>}
  </div>
}
