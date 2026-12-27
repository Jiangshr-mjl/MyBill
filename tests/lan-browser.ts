import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import type { BrowserContext, Page } from 'playwright'
import { browserPath, button, click, close, dialog, fit, sampleNow } from './support.ts'
import { assets, startDevice } from '../server/local-device.ts'
import { readApk,verifyApk } from './android.ts'
import { makeRecoveryKey } from '../local/backup-crypto.ts'
import { validBox } from '../local/protocol.ts'

const useJava=process.argv.includes('--java')
const tools=process.env.MYBILL_TEST_SDK??resolve('.local/android-build')
const compiled=useJava?readFileSync(join(tools,'latest'),'utf8').trim():''
const apk=useJava?verifyApk(join(compiled,'verified.apk')):null
// Optional regression fixture: the unmodified 0.4.1 or 0.4.2 distribution. Device
// storage is still created in scratch profiles and never loaded from a user.
const oldVersion=process.argv.includes('--from-050')?'0.5.0':process.argv.includes('--from-042')?'0.4.2':'0.4.1'
const prior=process.argv.indexOf('--from-'+oldVersion.replaceAll('.',''))
const previous=prior<0?'':resolve(process.argv[prior+1])
if(previous){
  assert.equal(JSON.parse(readFileSync(join(previous,'package.json'),'utf8')).version,oldVersion)
  assert.ok(!process.argv.includes('--proof'),'Do not publish old UI as current proof')
}
let web=previous?join(previous,'dist'):'dist'
let embedded=previous&&useJava?readApk(join(previous,'release/MyBill-'+oldVersion+'-android-test.apk')):apk
const java=useJava?join(process.env.MYBILL_JAVA_HOME??join(tools,'java',readdirSync(join(tools,'java'))[0]),'bin/java.exe'):''
mkdirSync('.local',{recursive:true})
const base=mkdtempSync(resolve('.local','mybill-lan-'))
const proof=resolve(process.argv.includes('--proof')?'docs/lan-0.4':'.local/proof-'+(useJava?'java':'node'))
mkdirSync(proof,{recursive:true})
const issues:string[]=[]
const all=new Set<BrowserContext>()
let service=await startDevice(0,{test:true,root:web})
let running=true
const origin=service.url,app='https://mybill.invalid'
const port=Number(new URL(origin).port)
let submits=0,drop=0,unplugged=false

// The Android network implementation is also compiled for a test JVM. The
// test-only wrapper can reach only this process's temporary loopback socket.
function native(port:number,step:string,body:string){
  return new Promise<{status:number;content:string}>((resolve,reject)=>{
    const proc=spawn(java,['-cp',join(compiled,'probe'),'personal.mybill.localtest.TransportProbe',String(port),step],
      {stdio:['pipe','pipe','pipe'],windowsHide:true})
    let answer=''
    proc.stdout.on('data',chunk=>answer+=chunk)
    proc.on('error',reject)
    proc.on('close',code=>{
      if(code!==0){reject(Error('Android transport failed'));return}
      const pos=answer.indexOf('\n')
      resolve({status:Number(answer.slice(0,pos)),content:answer.slice(pos+1)})
    })
    proc.stdin.end(body)
  })
}
async function phoneNetwork(host:string,step:string,data:string){
  try{
    assert.equal(host,'192.168.50.20')
    assert.ok(step==='hello'||step==='frame')
    if(step==='frame'){
      submits++
      assert.deepEqual(Object.keys(JSON.parse(data)).sort(),['box','challenge'])
      assert.ok(validBox(JSON.parse(data).box))
      assert.doesNotMatch(data,/虚构|地铁|午餐|私人|"entries"|"note"|"cents"|"secret"/i)
    }
    const endpoint=service.mailbox.port
    if(!running||!endpoint||unplugged)return {status:0,content:''}
    const result=useJava?await native(endpoint,step,data):await (async()=>{
      const r=await fetch('http://127.0.0.1:'+endpoint+'/mybill/'+step,{method:'POST',headers:{'X-MyBill-Lan':'1','Content-Type':'application/json'},body:data})
      return {status:r.status,content:await r.text()}
    })()
    if(step==='frame'&&result.status===200){
      assert.ok(validBox(JSON.parse(result.content).box))
      if(drop>0&&--drop===0)return {status:0,content:''}
    }
    return result
  }catch(e){issues.push(String(e).slice(0,150));return {status:0,content:''}}
}
async function open(phone:boolean,offline=false){
  const ctx=await chromium.launchPersistentContext(join(base,phone?'phone':'desktop'),{
    executablePath:browserPath(),viewport:phone?{width:390,height:844}:{width:1440,height:960},
    isMobile:phone,hasTouch:phone,locale:'zh-CN',timezoneId:'Asia/Shanghai',headless:true,reducedMotion:'reduce',
    serviceWorkers:phone?'block':'allow',args:['--disable-background-networking','--no-first-run','--disable-extensions']
  })
  all.add(ctx)
  ctx.on('close',()=>all.delete(ctx))
  ctx.setDefaultTimeout(11000)
  const p=ctx.pages()[0]??await ctx.newPage()
  p.on('pageerror',e=>issues.push(e.message))
  ctx.on('request',r=>{
    const url=new URL(r.url())
    if(url.origin!==(phone?app:origin)||url.pathname.startsWith('/api/'))issues.push('意外请求 '+url.origin+url.pathname)
  })
  if(phone){
    await ctx.exposeFunction('testTransport',phoneNetwork)
    await ctx.addInitScript(()=>{
      const w=window as typeof window & {testTransport:(host:string,step:string,body:string)=>Promise<{status:number;content:string}>}
      w.MyBillLan={post:(id,host,step,body)=>{
        void w.testTransport(host,step,body).then(r=>w.myBillAnswer!(id,r.status,r.content))
      }}
    })
    await ctx.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!==app){await route.abort();return}
      const path=url.pathname
      if(useJava){
        const file=path==='/'?'index.html':path.slice(1)
        if(!/^(?:index\.html|manifest\.webmanifest|icon\.svg|icon-(?:192|512)\.png|apple-touch-icon\.png|assets\/index-[\w-]+\.(?:js|css))$/.test(file)){
          await route.fulfill({status:403});return
        }
        const body=embedded!.get('assets/web/'+file)
        assert.ok(body)
        const mime=assets(web,path,false,true).headers.get('Content-Type')!
        await route.fulfill({body,contentType:mime,headers:{
          'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
        }})
      }else{
        const file=assets(web,path,false,true)
        await route.fulfill({status:file.status,headers:Object.fromEntries(file.headers),body:Buffer.from(await file.arrayBuffer())})
      }
    })
  }
  await p.clock.setFixedTime(new Date(sampleNow))
  if(offline)await ctx.setOffline(true)
  await p.goto(phone?app:origin,{waitUntil:'domcontentloaded'})
  assert.equal(await p.title(),'MyBill')
  await p.locator('.overview-grid').waitFor()
  return p
}
async function shot(p:Page,key:string){
  await p.locator('.toast').waitFor({state:'hidden'})
  await p.evaluate(()=>document.fonts.ready)
  await fit(p,key)
  assert.equal(await p.locator('.pair-code,input[placeholder*="配对码"]').count(),0)
  await p.screenshot({path:join(proof,key+'.png'),animations:'disabled'})
}
async function add(p:Page,title:string,amount:string,category:string,note=''){
  await click(p,'记一笔')
  const d=dialog(p)
  if(category==='工资')await d.getByRole('button',{name:'收入',exact:true}).click()
  await d.getByLabel('金额',{exact:true}).fill(amount)
  await d.getByRole('button',{name:category,exact:true}).click()
  await d.getByLabel('项目名称',{exact:true}).fill(title)
  if(note)await d.getByLabel('私人备注',{exact:true}).fill(note)
  await click(p,'保存')
  await d.waitFor({state:'hidden'})
}
async function total(p:Page,value:string,count:number){
  await p.locator('.balance-num').filter({hasText:value}).waitFor()
  assert.equal(await p.locator('.balance-num').textContent(),value)
  assert.equal(await p.locator('.recent .ledger-line').count(),Math.min(7,count))
}
async function details(p:Page,title:string){
  await p.locator('.ledger-line').getByText(title,{exact:true}).first().click()
  await dialog(p).locator('.entry-detail-head').waitFor()
}
async function edit(p:Page,title:string,amount:string){
  await details(p,title)
  await click(p,'编辑')
  await dialog(p).getByLabel('金额',{exact:true}).fill(amount)
  await click(p,'保存修改')
  await dialog(p).waitFor({state:'hidden'})
}
async function center(p:Page){
  if(p.url().startsWith(app))await p.locator('.mobile-brand').click()
  else await click(p,/^同步中心，/)
  await p.getByRole('heading',{name:'局域网同步',exact:true}).waitFor()
}
async function synced(p:Page){
  await p.locator('.link-success').filter({hasText:'同步完成'}).waitFor()
}
async function powerOff(){
  if(running){await service.close();running=false}
}
async function powerOn(){
  service=await startDevice(port,{test:true,root:web})
  assert.equal(service.url,origin)
  running=true
}

try{
  let desk=await open(false)
  assert.equal(service.mailbox.port,0)
  await desk.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{polling:100})
  await desk.context().setOffline(true)
  await add(desk,'虚构工资','1000.10','工资')
  await total(desk,'¥1,000.10',1)
  await desk.context().close()
  await powerOff()
  assert.equal(all.size,0)
  let phone=await open(true,true)
  await phone.locator('.starter').waitFor()
  await add(phone,'工作午餐','28.10','餐饮','虚构私人备注')
  await total(phone,'−¥28.10',1)
  await phone.context().close()
  phone=await open(true,true)
  await total(phone,'−¥28.10',1)
  await details(phone,'工作午餐')
  await dialog(phone).locator('dd.private').filter({hasText:'虚构私人备注'}).waitFor()
  await close(phone)
  await edit(phone,'工作午餐','32.10')
  await add(phone,'地铁','18.00','交通')
  await details(phone,'工作午餐')
  await click(phone,'登记退款')
  await dialog(phone).getByLabel('金额',{exact:true}).fill('2.00')
  await click(phone,'保存退款')
  await dialog(phone).waitFor({state:'hidden'})
  await total(phone,'−¥48.10',3)
  await shot(phone,'phone-alone')
  await click(phone,'分析')
  await phone.locator('.insights-summary').filter({hasText:'48.10'}).waitFor()
  await shot(phone,'phone-analysis')
  await click(phone,'明细')
  await phone.locator('.tools input').first().fill('地铁')
  await phone.locator('.ledger-count').filter({hasText:'18.00'}).waitFor()
  await phone.context().close()
  assert.equal(submits,0)
  console.log('PASS 1 电脑和本地服务均已关闭，手机全程断网，首次启动、重开后查账、备注、修改、退款、搜索及分析')
  desk=await open(false)
  await total(desk,'¥1,000.10',1)
  await desk.context().setOffline(true)
  await add(desk,'电脑记账','0.29','购物')
  await total(desk,'¥999.81',2)
  await click(desk,'消费分析')
  await desk.locator('.insights-summary').filter({hasText:'0.29'}).waitFor()
  await click(desk,'收支明细')
  await desk.locator('.ledger-count').filter({hasText:/2 笔/}).waitFor()
  await desk.context().close()
  assert.equal(submits,0)
  console.log('PASS 2 手机退出、启动服务已停，电脑 PWA 离线冷启动独立读写、查明细和分析')
  await powerOn()
  desk=await open(false)
  phone=await open(true)
  await total(desk,'¥999.81',2)
  await total(phone,'−¥48.10',3)
  assert.equal(service.mailbox.port,0)
  await center(desk)
  await desk.getByRole('checkbox').check()
  await click(desk,'开启接收')
  await desk.getByText('查看手动配对码',{exact:true}).click()
  const code=await desk.locator('.pair-code').textContent()
  assert.ok(code)
  const host=await desk.locator('.local-address').innerText()
  await center(phone)
  await click(phone,'手动配对')
  await phone.getByLabel('电脑地址').fill(host)
  await phone.getByLabel('配对码').fill('0000'.repeat(8))
  await click(phone,'配对并同步')
  await phone.locator('.error-line').filter({hasText:'配对未通过'}).waitFor()
  await phone.getByLabel('配对码').fill(code)
  await click(phone,'配对并同步')
  await synced(phone)
  await desk.locator('.link-success').waitFor()
  await shot(desk,'desktop-connected')
  await shot(phone,'phone-connected')
  await click(phone,'概览')
  await click(desk,'账本概览')
  for(const p of [phone,desk])await total(p,'¥951.71',5)
  await details(desk,'工作午餐')
  await dialog(desk).locator('dd.private').filter({hasText:'虚构私人备注'}).waitFor()
  await close(desk)
  console.log('PASS 3 同网不会自动合并，错误配对码被拒绝，首次手动双向同步 5 笔、结余 951.71')
  if(previous){
    const before=service.mailbox.port
    assert.ok(before>0)
    for(const p of [desk,phone]){
      assert.equal(await p.locator('.environment,.mobile-foot').count(),oldVersion==='0.4.1'?2:0)
      await p.context().close()
    }
    await powerOff()
    web='dist'
    embedded=apk
    await powerOn()
    desk=await open(false)
    phone=await open(true)
    for(const p of [desk,phone]){
      await total(p,'¥951.71',5)
      assert.equal(await p.locator('.environment,.mobile-foot').count(),0)
      await click(p,'设置')
      await button(p,'关于 MyBill').waitFor()
      await p.getByText('已配对',{exact:true}).waitFor()
      await click(p,p===desk?'账本概览':'概览')
    }
    await button(phone,'一键同步').waitFor()
    await center(desk)
    await button(desk,'停止接收').waitFor()
    await click(desk,'账本概览')
    console.log('PASS '+oldVersion+' 双端更新后保留 5 笔、结余 951.71、已配对和原来的自动接收设置')
  }
  const first=submits
  await add(phone,'离线公交','0.01','交通')
  await add(desk,'虚构图书','12.34','学习')
  await total(phone,'¥951.70',6)
  await shot(phone,'phone-quick')
  await total(desk,'¥939.37',6)
  assert.equal(submits,first)
  drop=2
  await click(phone,'一键同步')
  await phone.locator('.error-line').filter({hasText:'尚未确认'}).waitFor()
  await total(desk,'¥939.36',7)
  await click(phone,'立即同步')
  await synced(phone)
  await click(phone,'概览')
  for(const p of [phone,desk])await total(p,'¥939.36',7)
  console.log('PASS 4 配对后一键同步，注入电脑写入后回执丢失，重试仅保留 7 笔、结余 939.36')
  await edit(desk,'地铁','18.30')
  await edit(phone,'地铁','19.80')
  await center(phone)
  await click(phone,'立即同步')
  await phone.locator('fieldset').filter({hasText:'两端改了同一笔'}).waitFor()
  assert.ok(await button(phone,'确认并同步').isDisabled())
  await shot(phone,'phone-conflict')
  await click(phone,'取消')
  await total(desk,'¥939.06',7)
  await click(phone,'概览')
  await total(phone,'¥937.56',7)
  await center(phone)
  await click(phone,'立即同步')
  await phone.getByText('保留电脑版本',{exact:true}).click()
  await click(phone,'确认并同步')
  await synced(phone)
  await click(phone,'概览')
  for(const p of [phone,desk])await total(p,'¥939.06',7)
  console.log('PASS 5 同笔并发编辑不覆盖，取消保持两端原样，选定版本后金额一致')
  await add(phone,'同额车费','1.00','交通')
  await add(desk,'电脑端车费','1.00','交通')
  await center(phone)
  await click(phone,'立即同步')
  await phone.getByText('保留手机版本',{exact:true}).click()
  await click(phone,'确认并同步')
  await synced(phone)
  await click(phone,'概览')
  await click(phone,'明细')
  await click(desk,'收支明细')
  for(const p of [phone,desk]){
    await p.locator('.ledger-count').filter({hasText:'938.06'}).filter({hasText:'8 笔'}).waitFor()
    assert.equal(await p.locator('.ledger-line').count(),8)
  }
  const rows=(p:Page)=>p.locator('.ledger-line').evaluateAll(lines=>lines.map(el=>[el.querySelector('.line-name strong')?.textContent,el.querySelector('.line-amount')?.textContent]).sort())
  assert.deepEqual(await rows(phone),await rows(desk))
  await shot(desk,'desktop-synced')
  await shot(phone,'phone-synced')
  console.log('PASS 6 两端同日同额相似消费由本人选择，逐笔一致，共 8 笔，收入 1000.10、支出 62.04、结余 938.06')
  await center(desk)
  await click(desk,'停止接收')
  await button(desk,'开启接收').waitFor()
  await desk.context().close()
  await powerOff()
  await phone.context().close()
  phone=await open(true,true)
  await total(phone,'¥938.06',8)
  await click(phone,'明细')
  await details(phone,'地铁')
  await click(phone,'删除')
  await click(phone,'确认删除')
  await dialog(phone).waitFor({state:'hidden'})
  await click(phone,'概览')
  await total(phone,'¥956.36',7)
  unplugged=true
  await center(phone)
  await click(phone,'立即同步')
  await phone.locator('.error-line').filter({hasText:'无法连接电脑'}).waitFor()
  await phone.context().close()
  await powerOn()
  desk=await open(false)
  await total(desk,'¥938.06',8)
  await center(desk)
  await button(desk,'停止接收').waitFor()
  phone=await open(true)
  await total(phone,'¥956.36',7)
  unplugged=false
  await center(phone)
  await click(phone,'立即同步')
  await synced(phone)
  await click(phone,'概览')
  await click(desk,'账本概览')
  for(const p of [phone,desk])await total(p,'¥956.36',7)
  console.log('PASS 7 两端冷重启保留配对，离线删除、断链失败不丢账，重新连接删除传播')
  await center(desk)
  await click(desk,'解除本机配对')
  await click(desk,'确认解除')
  await desk.getByText(/已解除此设备/).waitFor()
  await click(desk,'开启接收')
  await desk.getByText('查看手动配对码',{exact:true}).click()
  await desk.locator('.pair-code').waitFor()
  await center(phone)
  await click(phone,'立即同步')
  await phone.locator('.error-line').filter({hasText:'配对未通过'}).waitFor()
  await click(phone,'概览')
  await click(desk,'账本概览')
  for(const p of [phone,desk])await total(p,'¥956.36',7)
  console.log('PASS 8 解除电脑端配对后，旧手机凭据被拒，两端本机资料均保留')
  await center(desk)
  const newCode=await desk.locator('.pair-code').textContent()
  if(!newCode||newCode===code)throw Error('解除后未生成新的测试配对码')
  await center(phone)
  await click(phone,'解除本机配对')
  await click(phone,'确认解除')
  await phone.getByText(/已解除此设备/).waitFor()
  await click(phone,'手动配对')
  await phone.getByLabel('电脑地址').fill(host)
  await phone.getByLabel('配对码').fill(newCode)
  await click(phone,'配对并同步')
  await synced(phone)
  await click(phone,'设置')
  await click(phone,/修改历史与回收站/)
  await click(phone,/地铁/)
  await click(phone,'恢复')
  await click(phone,'确认恢复')
  await dialog(phone).waitFor({state:'hidden'})
  await click(phone,'概览')
  await total(phone,'¥938.06',8)
  await click(desk,'账本概览')
  await total(desk,'¥956.36',7)
  await click(phone,'一键同步')
  await synced(phone)
  await total(desk,'¥938.06',8)
  await click(phone,'概览')
  console.log('PASS 9 双方重新配对无重复，手机回收站恢复后手动同步到电脑')
  for(const p of [phone,desk]){
    await click(p,p===phone?'明细':'收支明细')
    await details(p,'工作午餐')
    await click(p,'登记退款')
    const d=dialog(p)
    await d.getByLabel('金额',{exact:true}).fill(p===phone?'20':'15')
    await d.getByLabel('项目名称',{exact:true}).fill(p===phone?'手机退款':'电脑退款')
    await click(p,'保存退款')
    await d.waitFor({state:'hidden'})
  }
  await click(phone,'一键同步')
  await phone.locator('.error-line').filter({hasText:/退款总额/}).waitFor()
  await desk.locator('.ledger-count').filter({hasText:'953.06'}).filter({hasText:'9 笔'}).waitFor()
  await click(phone,'明细')
  await phone.locator('.ledger-count').filter({hasText:'958.06'}).filter({hasText:'9 笔'}).waitFor()
  await edit(phone,'手机退款','15.10')
  await click(phone,'一键同步')
  await synced(phone)
  await click(phone,'明细')
  for(const p of [phone,desk])await p.locator('.ledger-count').filter({hasText:'968.16'}).filter({hasText:'10 笔'}).waitFor()
  assert.deepEqual(await rows(phone),await rows(desk))
  console.log('PASS 10 跨端退款合计超额拒绝整批，改正至恰好全退后 10 笔逐项核对一致')
  await phone.setViewportSize({width:320,height:568})
  await center(phone)
  await fit(phone,'320 同步中心')
  await click(phone,'概览')
  await fit(phone,'320 首页直接同步')
  await click(phone,'记一笔')
  const entryForm=dialog(phone)
  await entryForm.getByLabel('金额',{exact:true}).fill('0.08')
  await entryForm.getByRole('button',{name:'购物',exact:true}).click()
  await phone.evaluate(()=>{
    const original=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      if(this.name==='single'){
        IDBObjectStore.prototype.put=original
        this.transaction.abort()
        throw Error('模拟本机存储写入失败')
      }
      return original.call(this,value,key)
    }
  })
  await click(phone,'保存')
  await entryForm.locator('.error-line').waitFor()
  assert.equal(await entryForm.getByLabel('金额',{exact:true}).inputValue(),'0.08')
  await close(phone)
  await total(phone,'¥968.16',10)
  await click(phone,'一键同步')
  await synced(phone)
  await phone.locator('.link-success').filter({hasText:'收到 0 笔，发送 0 笔'}).waitFor()
  await shot(phone,'phone-narrow')
  console.log('PASS 11 320 像素布局、模拟存储写入失败保留表单、空同步收发均为 0 笔')
  if(process.argv.includes('--recover')){
    // Both ledgers are paired at this point. Recover an older version of one
    // record without undoing a later transaction or changing the pairing.
    await desk.evaluate(()=>{
      window.showSaveFilePicker=async({suggestedName})=>{
        const handle=await (await navigator.storage.getDirectory()).getFileHandle(suggestedName,{create:true})
        Object.assign(window,{testBackup:handle})
        return handle
      }
    })
    const key=(await makeRecoveryKey()).text
    async function choose(name:RegExp,file:string,value:string){
      const pick=desk.waitForEvent('filechooser')
      await click(desk,name)
      await (await pick).setFiles({name:file,mimeType:'application/octet-stream',buffer:Buffer.from(value)})
    }
    await click(desk,'设置')
    await click(desk,/^备份与恢复/)
    await choose(/^使用已有密钥/,'fictitious.key',key)
    await click(desk,'手动加密导出')
    await desk.getByText('文件已导出并校验').waitFor()
    const copy=await desk.evaluate(async()=>(await (window as Window&{testBackup?:FileSystemFileHandle}).testBackup!.getFile()).text())
    await click(desk,'收支明细')
    await details(desk,'地铁')
    await click(desk,'删除')
    await click(desk,'确认删除')
    await dialog(desk).waitFor({state:'hidden'})
    await add(desk,'备份后新增','0.01','餐饮')
    await click(phone,'立即同步')
    await synced(phone)
    await click(phone,'概览')
    await total(phone,'¥986.45',10)
    await click(desk,'设置')
    await click(desk,/^备份与恢复/)
    await choose(/^从文件恢复/,'fictitious.billbak',copy)
    await choose(/^选择密钥并预览/,'fictitious.key',key)
    await desk.getByRole('checkbox',{name:'找回地铁'}).check()
    await click(desk,'核对恢复结果')
    await click(desk,'确认恢复')
    await desk.getByText('恢复完成，本机账本已更新').waitFor()
    await click(desk,'账本概览')
    await total(desk,'¥968.15',11)
    await total(phone,'¥986.45',10)
    await click(phone,'一键同步')
    await synced(phone)
    await click(phone,'概览')
    await total(phone,'¥968.15',11)
    await click(phone,'一键同步')
    await synced(phone)
    await phone.locator('.link-success').filter({hasText:'收到 0 笔，发送 0 笔'}).waitFor()
    await click(phone,'明细')
    await click(desk,'收支明细')
    assert.deepEqual(await rows(phone),await rows(desk))
    console.log('PASS 12 已配对时加密导出，误删同步后从副本找回，原配对双向核对 11 笔、结余 968.15，重复同步 0 笔')
  }
  assert.deepEqual(issues,[])
  console.log('PASS '+(useJava?'Android Java 传输实现与打包页面':'Node 回环传输与本地页面')+' · 未访问真实局域网或服务')
}catch(e){
  for(const ctx of all)for(const p of ctx.pages()){
    console.error((await p.locator('body').innerText({timeout:1000}).catch(()=>'')).replace(/[A-F0-9]{4}(-[A-F0-9]{4}){7}/g,'[code]').slice(-335))
  }
  if(issues.length)console.error(issues)
  throw e
}finally{
  await Promise.all([...all].map(c=>c.close()))
  await powerOff()
}
