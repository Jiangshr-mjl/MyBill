import { check } from '../shared/model.ts'
import { seal,unseal } from './boxes.ts'
import { isDevice } from './merge.ts'
import { privateIP } from './protocol.ts'
import type { Seen } from './ledger.ts'
import type { Delta } from './merge.ts'

export type Join={action:'pair';from:string;to?:never}
export type Pull={action:'pull';from:string;to?:string;seen:Seen}
export type Push={action:'push';from:string;to:string;expected:Seen;delta:Delta}
export type Result={from:string;to:string;credential?:string;delta?:Delta;confirmed?:Seen;error?:string}
export type Exchange=(host:string,action:'hello'|'frame',body:string)=>Promise<string>
declare global {
  interface Window {
    MyBillLan?:{
      post(id:string,host:string,path:string,body:string):void
      beginScan?():void
      endScan?():void
      directCapability?():string
      beginDirect?(id:string,ssid:string,password:string,hint:string):void
      endDirect?(id:string):void
      postDirect?(session:string,id:string,host:string,path:string,body:string):void
    }
    myBillDirectAnswer?:(id:string,status:string,host:string)=>void
    myBillAnswer?:(id:string,status:number,content:string)=>void
  }
}

const callbacks=new Map<string,(status:number,data:string)=>void>()
export function android(host:string,step:'hello'|'frame',data:string,direct?:string){
  return new Promise<string>((resolve,reject)=>{
    const id=crypto.randomUUID()
    window.myBillAnswer??=((id,status,body)=>callbacks.get(id)?.(status,body))
    const expiry=setTimeout(()=>{callbacks.delete(id);reject(Error(direct?'电脑未响应，请重新开启直连':'等待电脑超时，请确认两端在同一网络并开启接收'))},30000)
    callbacks.set(id,(status,content)=>{
      clearTimeout(expiry)
      callbacks.delete(id)
      if(status===200)resolve(content)
      else reject(Error(status===403?'配对未通过，请核对地址和配对码':
        status===409?'另一笔同步正在进行，请稍后重试':direct?'未能通过直连访问电脑。请检查电脑接收状态或改用手动连接。':'无法连接电脑，请检查同一 WiFi 或热点、电脑地址及接收状态'))
    })
    try{
      check(window.MyBillLan,'需要使用安卓本地安装包')
      if(direct){
        check(window.MyBillLan.postDirect,'安卓端暂不支持自动直连')
        window.MyBillLan.postDirect(direct,id,host,step,data)
      }else window.MyBillLan.post(id,host,step,data)
    }catch(e){clearTimeout(expiry);callbacks.delete(id);reject(e)}
  })
}
export async function contact(host:string,secret:string,request:Join|Pull|Push,exchange:Exchange=android){
  check(privateIP(host),'请输入电脑显示的局域网 IPv4 地址')
  const {challenge}=JSON.parse(await exchange(host,'hello','{}'))
  check(isDevice(challenge),'无法验证电脑响应')
  const box=await seal(secret,challenge,'phone',request)
  const result=JSON.parse(await exchange(host,'frame',JSON.stringify({challenge,box})))
  const answer=await unseal<Result>(secret,challenge,'computer',result.box)
  check(isDevice(answer.from)&&answer.to===request.from&&(!request.to||answer.from===request.to),'设备已经更换，请重新配对')
  check(!answer.error,answer.error??'同步未完成')
  return answer
}
