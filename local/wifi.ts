import { check } from '../shared/model.ts'
import { privateIP } from './protocol.ts'
import { android } from './transport.ts'
import type { Exchange } from './transport.ts'
import { validRadio } from './direct.ts'
import type { Radio } from './direct.ts'

export interface Connection {
  ready:Promise<string>
  exchange:Exchange
  close:()=>void
  connected:()=>boolean
}
const errors:Record<string,string>={
  'wifi-off':'请先开启手机 Wi-Fi，再试一次。',
  denied:'没有获得附近设备权限，可手动连接。',
  timeout:'直连等待超时。请在电脑重新开启无线直连。',
  unavailable:'未连上指定电脑。请确认电脑已开启直连，或改为手动连接。',
  busy:'上次连接尚未结束，请稍后再试。',
  background:'已在后台断开直连，请重新同步。',
  manual:'这台手机请使用手动连接。',
  cancelled:'已取消连接。',
  lost:'无线直连已断开，请重新同步。'
}
export function connectionType(){
  try{return window.MyBillLan?.directCapability?.()??'manual'}
  catch{return 'manual'}
}

// Only one direct request can own the native callback. A late permission or
// packet callback cannot open a new route, change its destination or use LAN.
export function connectRadio(radio:Radio,hint:string,lost:(reason:string)=>void):Connection{
  const bridge=window.MyBillLan
  check(bridge?.beginDirect&&bridge.endDirect&&bridge.postDirect,'请更新 MyBill 或改用手动连接')
  check(validRadio(radio)&&(!hint||privateIP(hint)),'电脑直连信息有误，请重新扫码')
  check(!window.myBillDirectAnswer,'正在连接另一台设备')
  const id=crypto.randomUUID()
  let host='',closed=false
  let accept!:(host:string)=>void,fail!:(e:Error)=>void
  const ready=new Promise<string>((resolve,reject)=>{accept=resolve;fail=reject})
  const timer=setTimeout(()=>end('timeout'),65000)
  const onExit=()=>end('background')
  function end(code:string){
    if(closed)return
    closed=true
    clearTimeout(timer)
    window.removeEventListener('pagehide',onExit)
    delete window.myBillDirectAnswer
    try{bridge?.endDirect?.(id)}catch{ /* native session has its own deadline */ }
    const why=errors[code]??errors.lost
    if(!host)fail(Error(why))
    else if(code!=='cancelled')lost(why)
  }
  window.myBillDirectAnswer=(token,status,address)=>{
    if(closed||id!==token)return
    if(status==='ready'&&privateIP(address)&&!host){
      clearTimeout(timer)
      host=address
      accept(host)
    }else end(status)
  }
  window.addEventListener('pagehide',onExit)
  try{bridge.beginDirect(id,radio.ssid,radio.password,hint)}
  catch{end('unavailable')}
  return {ready,connected:()=>!!host&&!closed,close:()=>end('cancelled'),
    exchange:async(address,step,data)=>{
      check(!closed&&host&&address===host,errors.lost)
      const response=await android(host,step,data,id)
      check(!closed,errors.lost)
      return response
    }}
}
