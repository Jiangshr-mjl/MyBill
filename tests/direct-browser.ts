// Radio and permission simulation only. HTTP, QR pixels, APK assets, local
// storage, encryption, transactional merges and acknowledgements are real.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from 'playwright'
import { Issue } from '../shared/model.ts'
import { decodeInvite } from '../local/invite.ts'
import { radioFor } from '../local/direct.ts'
import type { Radio } from '../local/direct.ts'
import { runHost,simulatedHost } from '../server/direct-host.ts'
import type { HostFactory } from '../server/direct-host.ts'
import type { startDevice } from '../server/local-device.ts'
import { button,click,dialog,fit } from './support.ts'

const ip='192.168.137.1',lan='192.168.50.20'
const mock=resolve('.local/radio-probe/MyBill.exe')
const useMock=process.argv.includes('--native')
let active:Radio|undefined,failNext=false,blockOpen=false,waiting=false
let cut=()=>{}
let opened=0,released=0
export const radioProbe:HostFactory=(radio,lost)=>{
  if(blockOpen){
    waiting=true
    let fail!:(reason:Error)=>void
    const ready=new Promise<string>((_,reject)=>{fail=reject})
    return {ready,close:async()=>{waiting=false;fail(Error('cancelled'))}}
  }
  if(failNext){
    failNext=false
    return {ready:Promise.reject(new Issue('模拟网卡暂不可用')),close:async()=>{}}
  }
  if(useMock){
    // Test binary must contain the fixed simulated response and no publisher.
    const bytes=readFileSync(mock)
    assert.ok(bytes.includes(Buffer.from('READY '+ip,'utf16le'))&&!bytes.includes('WiFiDirectAdvertisementPublisher'))
  }
  const proc=useMock?runHost(radio,lost,mock):simulatedHost(radio,lost)
  active=radio
  cut=lost
  opened++
  return {ready:proc.ready,close:async()=>{released++;active=undefined;await proc.close()}}
}

type Transfer=(host:string,step:string,data:string)=>Promise<{status:number;content:string}>
type Tools={
  service:Awaited<ReturnType<typeof startDevice>>
  desk:Page
  openPhone:(film:string)=>Promise<Page>
  virtualCamera:(wrong:Buffer,right:Buffer)=>string
  codeImage:(page:Page,name:string)=>Promise<{data:string;frame:Buffer}>
  picture:(page:Page,name:string)=>Promise<void>
  save:(page:Page,value:string,title:string)=>Promise<void>
  transfer:Transfer
  apk:Buffer
}
type Virtual=typeof window&{
  requestWifi:(ssid:string,pass:string,hint:string)=>Promise<string>
  exchangeWifi:Transfer
  directSession?:string
  requests?:number;releases?:number
  mode?:string
}
function attach(){
  const w=window as Virtual
  const bridge=w.MyBillLan!
  bridge.directCapability=()=>w.mode==='old'?'manual':w.mode==='single'?'single':'parallel'
  bridge.beginDirect=(id,ssid,pass,hint)=>{
    w.requests=(w.requests??0)+1
    if(w.directSession)throw Error('Overlapping network requests')
    w.directSession=id
    if(w.mode==='wait')return
    void w.requestWifi(ssid,pass,hint).then(code=>{
      if(id===w.directSession)w.myBillDirectAnswer?.(id,w.mode==='deny'?'denied':code,'192.168.137.1')
    })
  }
  bridge.postDirect=(id,seq,host,step,body)=>{
    if(id!==w.directSession)throw Error('Wrong session')
    void w.exchangeWifi(host,step,body).then(r=>w.myBillAnswer!(seq,r.status,r.content))
  }
  bridge.endDirect=id=>{
    if(id!==w.directSession)throw Error('Unexpected release')
    delete w.directSession
    w.releases=(w.releases??0)+1
  }
}
const edit=async(p:Page,title:string,amount:string)=>{
  await p.locator('.ledger-line').getByText(title,{exact:true}).first().click()
  await click(p,'编辑')
  await dialog(p).getByLabel('金额',{exact:true}).fill(amount)
  await click(p,'保存修改')
  await dialog(p).waitFor({state:'hidden'})
}
const total=async(p:Page,value:string,count:number)=>{
  await p.locator('.balance-num').filter({hasText:value}).waitFor()
  assert.equal(await p.locator('.recent .ledger-line').count(),count)
}
export async function exerciseDirect({service,desk,openPhone,codeImage,picture,virtualCamera,save,transfer,apk}:Tools){
  await save(desk,'10.00','虚构早餐')
  await click(desk,'手机安装与配对')
  const start=async()=>{
    await click(desk,'开启无线直连')
    await button(desk,'停止直连').waitFor()
    assert.ok(active&&service.mailbox.port>0)
  }
  const stopped=async()=>{
    await button(desk,'开启无线直连').waitFor()
    assert.equal(service.mailbox.port,0)
    assert.equal(active,undefined)
    assert.equal(opened,released)
  }
  await click(desk,'无线直连')
  await stopped()
  assert.equal(opened,0)
  await picture(desk,'11-direct-start')
  failNext=true
  await click(desk,'开启无线直连')
  await desk.getByText(/模拟网卡暂不可用/).waitFor()
  await stopped()

  await start()
  await picture(desk,'12-direct-pair')
  const invitation=await codeImage(desk,'手机配对二维码')
  const ticket=decodeInvite(invitation.data)
  assert.equal(ticket.direct,true)
  assert.equal(ticket.host,ip)
  assert.ok(active)
  assert.ok((await radioFor(ticket.token,true)).password===active.password)
  const firstName=active.ssid
  await click(desk,'扫码安装安卓版')
  const wifi=await codeImage(desk,'直连 Wi-Fi 二维码')
  assert.ok(wifi.data==='WIFI:T:WPA;S:'+active.ssid+';P:'+active.password+';;')
  assert.ok(!wifi.data.includes(ticket.token))
  assert.equal(service.installer.port,0)
  await picture(desk,'13-direct-join')
  await click(desk,'已连接，显示下载码')
  const install=await codeImage(desk,'安卓安装二维码')
  const page=new URL(install.data)
  assert.equal(page.hostname,ip)
  page.hostname='127.0.0.1'
  const html=await (await fetch(page)).text()
  const link=html.match(/href="(\/install\/[^"]+\.apk)"/)
  assert.ok(link)
  assert.ok(Buffer.from(await (await fetch(page.origin+link[1])).arrayBuffer()).equals(apk))
  await picture(desk,'14-direct-download')
  await click(desk,'已安装，显示配对码')
  await dialog(desk).waitFor({state:'hidden'})
  assert.equal(service.installer.port,0)
  await desk.setViewportSize({width:320,height:568})
  await desk.getByText('查看 Wi-Fi 名称与密码',{exact:true}).click()
  await fit(desk,'320 电脑直连凭据')
  await desk.getByText('查看 Wi-Fi 名称与密码',{exact:true}).click()
  await desk.setViewportSize({width:1320,height:940})
  console.log('PASS D1 显式开启、网卡失败恢复、Wi-Fi 与下载及配对码独立、APK 下载一致、窄窗')
  const phone=await openPhone(virtualCamera(invitation.frame,invitation.frame))
  let frames=0,lose=0,dropBefore=0
  await phone.exposeFunction('requestWifi',(ssid:string,password:string,hint:string)=>{
    if(hint&&hint!==ip)throw Error('Wrong computer hint')
    return ssid===active?.ssid&&password===active.password?'ready':'unavailable'
  })
  await phone.exposeFunction('exchangeWifi',async(h:string,step:string,body:string)=>{
    assert.equal(h,ip)
    assert.ok(active)
    if(step==='frame'&&frames+1===dropBefore){frames++;return {status:0,content:''}}
    const result=await transfer(h,step,body)
    if(step==='frame'&&++frames===lose)return {status:0,content:''}
    return result
  })
  await phone.evaluate(attach)
  phone.setDefaultTimeout(35000)
  const mode=(kind:string)=>phone.evaluate(k=>{(window as Virtual).mode=k},kind)
  const center=async()=>{await phone.locator('.mobile-brand:visible').click()}
  const synced=async()=>{
    try{await phone.locator('.link-success').filter({hasText:'同步完成'}).waitFor()}
    catch(e){
      console.error('Direct state',frames,await phone.locator('.error-line,[role=status]').allInnerTexts(),await desk.locator('.error-line').allInnerTexts())
      throw e
    }
    const [op,done]=await phone.evaluate(()=>[(window as Virtual).requests,(window as Virtual).releases])
    assert.equal(op,done)
    await stopped()
  }
  const home=async()=>{await click(desk,'账本概览');await click(phone,'概览')}
  await save(phone,'20.01','虚构午餐')
  await center()
  await click(phone,'无线直连')
  await click(phone,'扫码配对')
  await button(phone,'直连并配对').waitFor()
  assert.equal(await phone.evaluate(()=>(window as Virtual).requests),undefined)
  assert.equal(frames,0)
  await picture(phone,'15-direct-confirm')
  await mode('deny')
  await click(phone,'直连并配对')
  await phone.getByText(/没有获得附近设备/).waitFor()
  await phone.setViewportSize({width:320,height:568})
  await fit(phone,'320 直连拒绝')
  await button(phone,'已连接，配对并同步').waitFor()
  const bottom=await button(phone,'已连接，配对并同步').evaluate(el=>el.getBoundingClientRect().bottom)
  const dockTop=await phone.locator('.dock').evaluate(el=>el.getBoundingClientRect().top)
  assert.ok(bottom<=dockTop-4,'The manual fallback must be above the bottom navigation at 320 × 568')
  await picture(phone,'16-manual')
  assert.equal(frames,0)
  await mode('wait')
  await click(phone,'改用自动直连')
  await click(phone,'取消连接')
  await phone.getByText('已取消连接。',{exact:true}).waitFor()
  assert.equal(frames,0)
  await phone.setViewportSize({width:390,height:844})
  await mode('ok')
  await click(phone,'直连并配对')
  await synced()
  assert.equal(frames,3)
  await picture(phone,'17-direct-success')
  await home()
  for(const p of [desk,phone])await total(p,'−¥30.01',2)
  console.log('PASS D2 虚拟取景器扫实际直连二维码，拒绝及取消零传输，确认后双向同步 30.01，双方关闭')
  await click(desk,/^同步中心，/)
  await start()
  assert.ok(active&&active.ssid!==firstName)
  const pairedName=active.ssid
  await click(phone,'一键同步')
  await synced()
  await phone.locator('.link-success').filter({hasText:'收到 0 笔，发送 0 笔'}).waitFor()
  assert.equal(frames,5)
  await click(desk,'局域网同步')
  await click(desk,'开启接收')
  await click(phone,'局域网同步')
  await phone.getByLabel('电脑地址').fill(lan)
  await click(phone,'立即同步')
  await phone.locator('.link-success').filter({hasText:'收到 0 笔，发送 0 笔'}).waitFor()
  await click(desk,'无线直连')
  await stopped()
  await start()
  assert.ok(active?.ssid===pairedName)
  await click(phone,'无线直连')
  await picture(phone,'18-direct-daily')
  await click(phone,'直连同步')
  await synced()
  await click(phone,'局域网同步')
  assert.equal(await phone.getByLabel('电脑地址').inputValue(),lan)
  await click(phone,'无线直连')
  console.log('PASS D3 日常一键连接不重扫，首次与日常网络分离，已配对局域网与直连来回切换，地址独立')
  await home()
  await save(phone,'0.01','虚构地铁')
  await save(desk,'4.25','虚构晚餐')
  await click(desk,/^同步中心，/)
  await start()
  lose=frames+2
  await click(phone,'一键同步')
  await phone.getByText(/本机已保存，电脑尚未确认/).waitFor()
  await stopped()
  await start()
  await click(phone,'直连同步')
  await synced()
  await home()
  for(const p of [desk,phone])await total(p,'−¥34.27',4)
  console.log('PASS D4 注入直连回执丢失，重试后 4 笔合计 34.27，无重复')
  await edit(phone,'虚构早餐','12.00')
  await edit(desk,'虚构早餐','11.00')
  await click(desk,/^同步中心，/)
  await start()
  await click(phone,'一键同步')
  await phone.getByText('保留手机版本').waitFor()
  await phone.evaluate(()=>{
    const session=(window as Virtual).directSession!
    window.myBillDirectAnswer!(session,'lost','')
  })
  await phone.getByText(/无线直连已断开/).waitFor()
  assert.equal(await phone.getByText('保留手机版本').count(),0)
  await click(phone,'直连同步')
  await phone.getByText('保留手机版本').click()
  await click(phone,'确认并同步')
  await synced()
  await home()
  for(const p of [desk,phone])await total(p,'−¥36.27',4)
  console.log('PASS D5 并发修改需核对，连接丢失清除旧选择，重新选择后两端合计 36.27')
  await click(desk,/^同步中心，/)
  await start()
  await click(desk,'更新安卓版')
  await click(desk,'已连接，显示下载码')
  await desk.getByRole('img',{name:'安卓安装二维码'}).waitFor()
  assert.ok(service.installer.port>0)
  cut()
  await stopped()
  assert.equal(service.installer.port,0)
  await desk.getByText(/直连网络已断开/).waitFor()
  await start()
  assert.equal(await dialog(desk).count(),0,'A failed network must close the installation dialog')
  await picture(desk,'19-direct-daily')
  await mode('old')
  await center()
  await button(phone,'已连接，立即同步').waitFor()
  assert.equal(await button(phone,'直连同步').count(),0)
  assert.equal(await phone.getByLabel('电脑直连地址').inputValue(),ip)
  const before=await phone.evaluate(()=>(window as Virtual).requests)
  await click(phone,'已连接，立即同步')
  await synced()
  assert.equal(await phone.evaluate(()=>(window as Virtual).requests),before)
  console.log('PASS D6 模拟网卡掉线关闭安装与接收，旧系统手动连接不调用自动连接接口')
  await mode('single')
  await click(phone,'概览')
  await center()
  await phone.getByText(/可能暂时离开/).waitFor()
  await phone.setViewportSize({width:320,height:568})
  await fit(phone,'旧配对与单 Wi-Fi')
  await start()
  await click(phone,'直连同步')
  await synced()
  await home()
  await phone.reload()
  await phone.locator('.overview-grid').waitFor()
  await phone.evaluate(attach)
  await desk.reload()
  await desk.locator('.overview-grid').waitFor()
  for(const p of [desk,phone])await total(p,'−¥36.27',4)
  await click(desk,/^同步中心，/)
  await stopped()
  await start()
  await fit(phone,'320 直连快捷入口')
  await click(phone,'一键同步')
  await synced()
  assert.equal(await phone.evaluate(()=>(window as Virtual).requests),1)
  await click(phone,'解除本机配对')
  await click(phone,'确认解除')
  await phone.getByText('未配对',{exact:true}).waitFor()
  await click(phone,'概览')
  await total(phone,'−¥36.27',4)
  assert.equal(await button(phone,'一键同步').count(),0)
  console.log('PASS D7 单 Wi-Fi 提示、重开不广播、手机保留上次方式、解除配对保留独立账本')
  // Simulate interruption after the phone has committed the first pull but
  // before the computer even receives the push. Rescanning should recover only
  // with the original computer. These two desktops do not share any storage.
  const captureAgain=async(source:Page)=>{
    const pixels=await source.getByRole('img',{name:'手机配对二维码'}).screenshot({animations:'disabled'})
    await phone.evaluate(async data=>{
      const bit=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}))
      navigator.mediaDevices.getUserMedia=async options=>{
        if(document.documentElement.dataset.armed!=='yes'||options?.audio!==false)throw Error('unexpected camera')
        const canvas=document.createElement('canvas')
        canvas.width=canvas.height=540
        const ctx=canvas.getContext('2d')!
        const stream=canvas.captureStream(12)
        const paint=()=>{
          ctx.fillStyle='white';ctx.fillRect(0,0,540,540)
          ctx.drawImage(bit,90,90,360,360)
          if(stream.getTracks().some(t=>t.readyState==='live'))setTimeout(paint,80)
        }
        paint()
        return stream
      }
    },pixels.toString('base64'))
    await click(phone,/电脑仍显示配对码|^扫码配对$/)
    await button(phone,'直连并配对').waitFor()
  }
  await save(phone,'1.00','虚构游园')
  await center()
  await click(desk,'解除本机配对')
  await click(desk,'确认解除')
  await desk.getByText('未配对',{exact:true}).waitFor()
  await start()
  await captureAgain(desk)
  dropBefore=frames+3
  await click(phone,'直连并配对')
  await phone.getByText(/本机已保存，电脑尚未确认/).waitFor()
  await button(phone,'电脑仍显示配对码？重新扫码').waitFor()
  await click(desk,'停止直连')
  await stopped()
  const other=await desk.context().browser()!.newPage({viewport:{width:1320,height:940}})
  other.setDefaultTimeout(10000)
  await other.goto(service.url+'/?desktop')
  await click(other,'手机安装与配对')
  await click(other,'无线直连')
  await click(other,'开启无线直连')
  const beforeNew=frames
  await captureAgain(other)
  await click(phone,'直连并配对')
  await phone.getByText('请扫描原电脑的直连配对码',{exact:true}).waitFor()
  assert.equal(frames,beforeNew+1,'No ledger pull or push to replacement peer')
  await click(other,'停止直连')
  await button(other,'开启无线直连').waitFor()
  await other.context().close()
  await click(phone,'取消配对')
  await start()
  await captureAgain(desk)
  await click(phone,'直连并配对')
  await synced()
  await home()
  for(const p of [desk,phone])await total(p,'−¥37.27',5)
  console.log('PASS D8 首次推送前中断，拒绝另一电脑且未向其传账，原电脑重开重扫恢复，5 笔合计 37.27')
  await click(desk,/^同步中心，/)
  blockOpen=true
  await click(desk,'开启无线直连')
  await button(desk,'取消开启').waitFor()
  for(let i=0;!waiting&&i<100;i++)await desk.waitForTimeout(30)
  assert.ok(waiting)
  await click(desk,'取消开启')
  await desk.getByText('已取消开启直连',{exact:true}).waitFor()
  for(let i=0;waiting&&i<100;i++)await desk.waitForTimeout(30)
  assert.equal(waiting,false)
  await stopped()
  blockOpen=false
  await start()
  await click(desk,'停止直连')
  await stopped()
  console.log('PASS D9 电脑取消准备中的直连，请求释放并能再次开启')
}
