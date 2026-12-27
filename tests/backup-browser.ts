// All ledgers and file handles in this test are temporary, with an OPFS folder
// in a new context standing in for the desktop picker and a local SAF double.
import assert from 'node:assert/strict'
import { mkdirSync,mkdtempSync,readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { chromium } from 'playwright'
import type { Page } from 'playwright'
import { browserPath,button,click,dialog,fit,sampleNow,close } from './support.ts'
import { startDevice,assets } from '../server/local-device.ts'
import { verifyApk } from './android.ts'
import { makeRecoveryKey } from '../local/backup-crypto.ts'
import { openImage } from '../local/snapshot.ts'
import { DAY } from '../shared/model.ts'

const version=JSON.parse(readFileSync('package.json','utf8')).version
const release=process.argv[2]&&!process.argv[2].startsWith('--')?process.argv[2]:'release/MyBill-'+version+'-android-test.apk'
const app=verifyApk(release)
const proof=resolve(process.argv.includes('--proof')?'docs/backup-'+version:'.local/backup-proof')
mkdirSync(proof,{recursive:true})
const browser=await chromium.launch({executablePath:browserPath(),headless:true,args:['--disable-background-networking','--disable-extensions','--no-first-run']})
const desktop=await startDevice(0,{test:true})
const issues:string[]=[]
const pages=new Set<Page>()
const mobile='https://mybill.invalid'

function mockDesktop(){
  if(location.protocol==='about:')return
  const w=window as any
  const folder=async(name:string)=>(await navigator.storage.getDirectory()).getDirectoryHandle(name,{create:true})
  w.showSaveFilePicker=async(args:{suggestedName:string})=>{
    const name=args.suggestedName
    const kind=name.endsWith('.key')?'key':'backup'
    const handle=await (await folder(kind)).getFileHandle(name,{create:true})
    w[kind]=handle
    return handle
  }
  w.showDirectoryPicker=async()=>{
    if(w.cancelPicker)throw new DOMException('cancel','AbortError')
    return folder(w.sameFolder?'key':'仅限虚构数据')
  }
  const proto=FileSystemDirectoryHandle.prototype as any
  const query=proto.queryPermission
  proto.queryPermission=function(...args:any[]){return w.denied?Promise.resolve('denied'):query.apply(this,args)}
}
function mockAndroid(){
  const w=window as any
  let operation:any
  const files=new Map<string,string>()
  const hash=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),c=>c.toString(16).padStart(2,'0')).join('')
  w.saf={calls:[],key:'',backup:'',corrupt:false}
  const saf=w.saf
  w.MyBillFiles={
    start(id:string,action:string,args:string,length:number){
      if(operation)throw Error('busy')
      operation={id,action,args:JSON.parse(args),length,data:''}
      saf.calls.push(action)
      return true
    },
    append(id:string,x:string){
      if(id!==operation.id||x.length>49152)return false
      operation.data+=x
      return true
    },
    async execute(id:string){
      const {action,args,length,data}=operation
      if(operation.id!==id||length!==data.length)throw Error('Unexpected write size')
      let reply=''
      if(action==='choose')reply=JSON.stringify({label:'手机本地备份',token:crypto.randomUUID()})
      if(action==='writeKey'){saf.key=data;reply=await hash(data)}
      if(action==='export'){saf.backup=data;reply=await hash(data)}
      if(action==='write'){files.set(args.name,data);reply=saf.corrupt?'bad':await hash(data)}
      if(action==='remove'){if(await hash(files.get(args.name)!)!==args.sha)throw Error('Wrong digest');files.delete(args.name)}
      if(action==='readKey'||action==='readBackup'||action==='load'){
        operation.result=action==='load'?files.get(args.name):action==='readKey'?saf.key:saf.backup
        reply=String(operation.result.length)
      }
      setTimeout(()=>w.myBillFileResult(id,'ok',reply),1)
    },
    take(id:string,start:number){return id===operation.id?operation.result.slice(start,start+49152):''},
    finish(id:string){if(id===operation?.id)operation=null}
  }
}
async function launch(phone:boolean){
  const ctx=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1360,height:920},
    locale:'zh-CN',timezoneId:'Asia/Shanghai',isMobile:phone,hasTouch:phone,reducedMotion:'reduce',serviceWorkers:phone?'block':'allow'})
  ctx.setDefaultTimeout(13000)
  ctx.on('page',p=>{
    pages.add(p)
    p.on('pageerror',e=>{issues.push(e.message);console.log('error',e.message.slice(0,100))})
    p.on('request',r=>{
      const u=new URL(r.url())
      if(u.origin!==(phone?mobile:desktop.url)||r.method()!=='GET')issues.push('Unexpected request '+u.origin+u.pathname)
    })
  })
  if(phone){
    await ctx.addInitScript(mockAndroid)
    await ctx.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!==mobile)return route.abort()
      const payload=app.get('assets/web/'+(url.pathname==='/'?'index.html':url.pathname.slice(1)))
      if(!payload){await route.abort();return}
      await route.fulfill({body:payload,contentType:assets('dist',url.pathname,false,true).headers.get('content-type')!,
        headers:{'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"}})
    })
  }else await ctx.addInitScript(mockDesktop)
  const page=await ctx.newPage()
  await page.clock.setFixedTime(new Date(sampleNow))
  await page.goto(phone?mobile:desktop.url)
  await page.locator('.starter').waitFor()
  if(!phone)await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  await ctx.setOffline(true)
  return page
}
async function save(p:Page,title:string,amount:string,salary=false){
  await click(p,'记一笔')
  const d=dialog(p)
  if(salary)await d.getByRole('button',{name:'收入',exact:true}).click()
  await d.getByLabel('金额',{exact:true}).fill(amount)
  await d.getByRole('button',{name:salary?'工资':'餐饮',exact:true}).click()
  await d.getByLabel('项目名称',{exact:true}).fill(title)
  await d.getByLabel('私人备注',{exact:true}).fill('虚构备注仅限解密核对')
  await click(p,'保存')
  await d.waitFor({state:'hidden'})
}
async function settings(p:Page){
  await click(p,'设置')
  await click(p,/^备份与恢复/)
  await p.locator('.backup-flow').waitFor()
}
const text=(p:Page,phrase:string)=>p.locator('.backup-flow').getByText(phrase,{exact:false}).first().waitFor()
async function load(p:Page,name:string,value:string,key=true,withBin=false){
  const chosen=p.waitForEvent('filechooser')
  await click(p,name==='从文件恢复'?/^从文件恢复/:name)
  const picker=await chosen
  const ext=key?'.key':'.billbak'
  const accept=await picker.element().getAttribute('accept')
  assert.ok(accept?.split(',').includes(withBin?'.bin':ext))
  await picker.setFiles({name:'sample'+ext+(withBin?'.bin':''),mimeType:'application/octet-stream',buffer:Buffer.from(value)})
}
async function photo(p:Page,name:string){
  await p.locator('.toast').waitFor({state:'hidden'})
  await p.evaluate(()=>document.fonts.ready)
  const view=p.viewportSize()!
  for(const w of [320,390,768,1440]){
    await p.setViewportSize({width:w,height:900})
    await fit(p,name+w)
    assert.deepEqual(await p.locator('.backup-flow,.restore-choice,.backup-actions,.restore-line,.backup-flow .facts,.backup-flow .setting-row').evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[])
  }
  await p.setViewportSize(view)
  await p.evaluate(()=>scrollTo(0,0))
  const body=await p.locator('body').innerText()
  assert.doesNotMatch(body,/虚构备注|privateKey|MYBILL:D1|BEGIN PRIVATE/)
  await p.screenshot({path:join(proof,name+'.png'),animations:'disabled',fullPage:true})
}
async function confirm(p:Page){
  await click(p,'核对恢复结果')
  await dialog(p).waitFor()
  await click(p,'确认恢复')
  await text(p,'恢复完成，本机账本已更新')
}
async function desktopFile(p:Page,what:string){
  return await p.evaluate(async which=>(await (window as any)[which].getFile()).text(),what) as string
}
async function run(){
  const a=await launch(false)
  await save(a,'虚构收入','1000.10',true)
  await save(a,'午餐测试','30.01')
  await a.locator('.ledger-line').getByText('午餐测试').click()
  await click(a,'编辑')
  await dialog(a).getByLabel('金额',{exact:true}).fill('32.01')
  await click(a,'保存修改')
  await dialog(a).waitFor({state:'hidden'})
  await a.locator('.ledger-line').getByText('午餐测试').click()
  await click(a,'登记退款')
  await dialog(a).getByLabel('金额',{exact:true}).fill('2')
  await click(a,'保存退款')
  await dialog(a).waitFor({state:'hidden'})
  await settings(a)
  await photo(a,'01-desktop')
  await click(a,'生成恢复密钥')
  await click(a,'保存密钥文件')
  await text(a,'验证刚保存的密钥')
  const key=await desktopFile(a,'key')
  await load(a,'选择已保存的密钥',(await makeRecoveryKey()).text)
  await text(a,'请选择刚才保存的那份')
  await load(a,'选择已保存的密钥',key)
  await button(a,'选择文件夹并开启').waitFor()
  await a.evaluate(()=>{(window as any).cancelPicker=true})
  await click(a,'选择文件夹并开启')
  await a.evaluate(()=>{(window as any).cancelPicker=false})
  await a.evaluate(()=>{(window as any).sameFolder=true})
  await click(a,'选择文件夹并开启')
  await text(a,'请将恢复密钥与副本')
  await a.evaluate(()=>{(window as any).sameFolder=false})
  await click(a,'选择文件夹并开启')
  await text(a,'首份副本已校验')
  await click(a,'手动加密导出')
  await text(a,'文件已导出并校验')
  const copy=await desktopFile(a,'backup')
  const decoded=await openImage(copy,key,sampleNow)
  assert.equal(decoded.book.rows.size,3)
  assert.doesNotMatch(copy,/虚构|午餐|privateKey/)
  console.log('PASS B1 桌面断网，密钥保存后错选拒绝，取消授权无副本，专用目录读回校验和手动导出')
  await a.getByText('自动备份记录',{exact:false}).click()
  await photo(a,'02-daily')
  await a.evaluate(()=>{(window as any).denied=true})
  await click(a,'立即备份')
  await text(a,'请重新授权')
  await photo(a,'03-retry')
  await a.evaluate(()=>{(window as any).denied=false})
  await click(a,'重试备份')
  await text(a,'当天副本已更新')
  await a.reload()
  await a.locator('.backup-flow,.settings-list').first().waitFor()
  if(!await a.locator('.backup-flow').count())await settings(a)
  await text(a,'仅限虚构数据')
  await a.clock.setFixedTime(new Date(sampleNow+DAY))
  await a.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await text(a,'2 份')
  await a.getByText('自动备份记录',{exact:false}).click()
  await click(a,/2026-12-26/)
  await load(a,'选择密钥并预览',key)
  await text(a,'没有需要恢复的记录')
  await click(a,'取消恢复')
  console.log('PASS B2 桌面权限丢失不再显示成功，重试及离线重启保留目录，次日补备，可直接读回同一副本且无重复')
  const phone=await launch(true)
  await settings(phone)
  await photo(phone,'04-phone')
  await phone.evaluate(({copy,key})=>Object.assign((window as any).saf,{backup:copy,key}),{copy,key})
  await click(phone,/^从文件恢复/)
  await click(phone,'选择密钥并预览')
  await text(phone,'恢复到本机')
  await photo(phone,'05-restore')
  await phone.getByText('核对副本小计').click()
  await text(phone,'最终消费成本')
  await phone.getByText('核对副本小计').click()
  await click(phone,'核对恢复结果')
  await click(phone,'返回核对')
  await confirm(phone)
  await click(phone,'概览')
  await phone.locator('.balance-num').filter({hasText:'970.09'}).waitFor()
  await phone.locator('.ledger-line').getByText('午餐测试',{exact:true}).click()
  await dialog(phone).locator('dd.private').filter({hasText:'虚构备注仅限解密核对'}).waitFor()
  await close(phone)
  console.log('PASS B3 电脑导出的副本在断网 APK 页面恢复，空设备 3 笔、结余 970.09，退款、备注和确认前取消正确')
  await settings(phone)
  await click(phone,'使用已有密钥')
  await click(phone,'选择文件夹并开启')
  await text(phone,'首份副本已校验')
  await click(phone,'手动加密导出')
  await text(phone,'文件已导出并校验')
  await photo(phone,'06-verified')
  const back=await phone.evaluate(()=>(window as any).saf.backup) as string
  await phone.evaluate(()=>{(window as any).saf.corrupt=true})
  await click(phone,'立即备份')
  await text(phone,'写入校验失败')
  await phone.evaluate(()=>{(window as any).saf.corrupt=false})
  await click(phone,'重试备份')
  await text(phone,'当天副本已更新')
  await phone.getByText('管理备份',{exact:false}).click()
  await click(phone,'暂停自动备份')
  await text(phone,'已暂停，文件保持不变')
  await click(phone,'继续自动备份')
  await text(phone,'自动备份已恢复')
  await click(phone,'停用此文件夹')
  await click(phone,'确认停用')
  await text(phone,'已停用')
  assert.ok(await phone.evaluate(()=>(window as any).saf.calls.includes('release')))
  console.log('PASS B4 手机复用密钥，模拟写入损坏拒绝更新，暂停、继续和解除文件夹授权均可操作')
  await click(a,'账本概览')
  await save(a,'新增测试','0.01')
  await a.locator('.ledger-line').getByText('午餐测试',{exact:true}).click()
  await click(a,'编辑')
  await dialog(a).getByLabel('金额',{exact:true}).fill('38.01')
  await click(a,'保存修改')
  await dialog(a).waitFor({state:'hidden'})
  await settings(a)
  await load(a,'从文件恢复',back.slice(0,-3),false)
  await load(a,'选择密钥并预览',key)
  await text(a,'未读到完整')
  await click(a,'取消')
  await load(a,'从文件恢复',back,false)
  await load(a,'选择密钥并预览',key)
  await text(a,'核对差异')
  await photo(a,'07-compare')
  await click(a,'隐藏金额')
  await text(a,'显示金额后核对')
  assert.doesNotMatch(await a.locator('.backup-flow').innerText(),/32\.01|38\.01|私[人]|969\.99/)
  await click(a,'显示金额后核对')
  await a.getByRole('checkbox',{name:'改回午餐测试'}).check()
  await photo(a,'08-select')
  await a.evaluate(()=>{(window as any).denied=true})
  await click(a,'核对恢复结果')
  await click(a,'确认恢复')
  await text(a,'未能保存恢复前副本')
  assert.ok(await a.getByRole('checkbox',{name:'改回午餐测试'}).isChecked())
  await a.evaluate(()=>{(window as any).denied=false})
  await confirm(a)
  await button(a,/上次恢复前的副本/).waitFor()
  await click(a,/上次恢复前的副本/)
  await text(a,'的恢复前副本')
  await load(a,'选择密钥并预览',key)
  await text(a,'38.01')
  await text(a,'36.02')
  await text(a,'4 笔')
  await click(a,'取消恢复')
  await click(a,'账本概览')
  await a.locator('.balance-num').filter({hasText:'970.08'}).waitFor()
  assert.equal(await a.locator('.recent .ledger-line').count(),4)
  console.log('PASS B5 手机副本回到已有电脑账本，截断文件无写入，隐藏金额预览不泄漏，选择改回后保留新增 0.01 元')
  await settings(a)
  await load(a,'从文件恢复',back,false)
  await load(a,'选择密钥并预览',key)
  await text(a,'核对差异')
  const other=await a.context().newPage()
  await other.clock.setFixedTime(new Date(sampleNow+DAY))
  await other.goto(desktop.url)
  await save(other,'第二窗口','0.05')
  await text(a,'预览后本机已有变化')
  await other.close()
  await click(a,'取消恢复')
  await click(a,'账本概览')
  await a.locator('.balance-num').filter({hasText:'970.03'}).waitFor()
  assert.deepEqual(issues,[])
  assert.equal(desktop.mailbox.port,0)
  console.log('PASS B6 多窗口预览失效，未覆盖新记录，四种页面宽度无溢出，未发出同步或外部请求')
  await settings(a)
  await a.locator('.backup-flow').getByText('已备份',{exact:true}).waitFor({timeout:20000})
  const stored=await a.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((yes,no)=>{
      const req=indexedDB.open('mybill-offline-v1',1)
      req.onsuccess=()=>yes(req.result);req.onerror=()=>no(req.error)
    })
    try{
      const store=db.transaction('single','readonly').objectStore('single')
      const get=(name:string)=>new Promise<any>(yes=>{const request=store.get(name);request.onsuccess=()=>yes(request.result)})
      const [cfg,device]=await Promise.all([get('backup-config-v1'),get('device')])
      if(/privateKey|虚构备注|mybill-key-1/.test(JSON.stringify(cfg)))throw Error('Private material in configuration')
      if(cfg.copies.length!==2||!cfg.beforeRestore||cfg.copies[0].revision!==device.book.info.revision||cfg.error)
        throw Error('The automatic copy does not match the latest ledger revision')
      const values=await Promise.all([cfg.copies[0],cfg.beforeRestore].map(async entry=>{
        const handle=await cfg.folder.handle.getFileHandle(entry.name)
        return (await handle.getFile()).text()
      }))
      return {day:cfg.copies[0].day,values}
    }finally{db.close()}
  })
  const [latest,previous]=await Promise.all(stored.values.map(v=>openImage(v,key,sampleNow+DAY)))
  assert.equal(latest.book.rows.size,5)
  assert.equal(previous.book.rows.size,4)
  assert.equal(stored.day,'2026-12-27')
  await a.getByText('自动备份记录',{exact:false}).click()
  await a.locator('details.backup-rows').getByRole('button',{name:/2026-12-27/}).click()
  await text(a,'的自动备份')
  await load(a,'选择密钥并预览',key)
  await text(a,'5 笔')
  await text(a,'30.07')
  await text(a,'970.03')
  await text(a,'没有需要恢复的记录')
  await click(a,'取消恢复')
  await a.getByText('管理备份',{exact:false}).click()
  await click(a,'停用本机密钥')
  await click(a,'确认停用')
  await button(a,'生成恢复密钥').waitFor()
  await load(a,'从文件恢复',back,false,true)
  await load(a,'选择密钥并预览',key,true,true)
  await text(a,'核对差异')
  await click(a,'取消恢复')
  assert.deepEqual(issues,[])
  console.log('PASS B7 恢复前副本写入失败时停止，最新自动副本含多窗口新账、无私钥，停用不影响读取旧文件')
  await click(a,'返回设置')
  await a.getByLabel('账本时区').selectOption('Asia/Tokyo')
  await a.getByText('设置已更新',{exact:true}).waitFor()
  await click(a,/^备份与恢复/)
  await load(a,'从文件恢复',back,false)
  await load(a,'选择密钥并预览',key)
  await a.getByText('核对账本设置').click()
  await text(a,'Asia/Tokyo')
  await text(a,'Asia/Shanghai')
  const settingsChoice=a.getByRole('checkbox',{name:/采用副本的分类/})
  assert.ok(!await settingsChoice.isChecked())
  assert.ok(await button(a,'核对恢复结果').isDisabled())
  await settingsChoice.check()
  await click(a,'核对恢复结果')
  await dialog(a).getByText(/不会保存恢复前副本/).waitFor()
  await dialog(a).getByText(/Asia\/Shanghai/).waitFor()
  await click(a,'返回核对')
  await click(a,'取消恢复')
  await click(a,'返回设置')
  assert.equal(await a.getByLabel('账本时区').inputValue(),'Asia/Tokyo')
  assert.deepEqual(issues,[])
  console.log('PASS B8 设置差异可展开，默认保留本机时区，未开启保护时明确提示，取消后本机设置不变')
}
async function coldRestart(){
  mkdirSync('.local',{recursive:true})
  const profile=mkdtempSync(resolve('.local','mybill-backup-restart-'))
  let key=''
  for(const again of [false,true]){
    const ctx=await chromium.launchPersistentContext(profile,{
      executablePath:browserPath(),headless:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',
      args:['--disable-background-networking','--disable-extensions','--no-first-run'],
      viewport:{width:1180,height:820},reducedMotion:'reduce',serviceWorkers:'allow'
    })
    try{
      ctx.setDefaultTimeout(20000)
      await ctx.addInitScript(mockDesktop)
      if(again)await ctx.setOffline(true)
      const p=await ctx.newPage()
      pages.add(p)
      p.on('pageerror',e=>issues.push(e.message))
      p.on('request',r=>{
        if(new URL(r.url()).origin!==desktop.url||r.method()!=='GET')issues.push('Unexpected request during restart')
      })
      await p.clock.setFixedTime(new Date(sampleNow+(again?4:0)*DAY))
      await p.goto(desktop.url)
      await p.waitForFunction(()=>!!navigator.serviceWorker.controller)
      if(!again){
        await ctx.setOffline(true)
        await save(p,'重启演练','0.01')
        await settings(p)
        await click(p,'生成恢复密钥')
        await click(p,'保存密钥文件')
        await text(p,'验证刚保存的密钥')
        key=await desktopFile(p,'key')
        await load(p,'选择已保存的密钥',key)
        await click(p,'选择文件夹并开启')
        await text(p,'首份副本已校验')
      }else{
        await p.locator('.balance-num').filter({hasText:'0.01'}).waitFor()
        assert.equal(await p.evaluate(()=>navigator.onLine),false)
        await settings(p)
        await text(p,'2 份')
        await p.getByText('自动备份记录',{exact:false}).click()
        const dates=p.locator('details.backup-rows').getByRole('button',{name:/2026-12/})
        assert.equal(await dates.count(),2)
        assert.match(await dates.nth(1).innerText(),/2026-12-26/)
        assert.match(await dates.first().innerText(),/2026-12-30/)
        await dates.first().click()
        await load(p,'选择密钥并预览',key)
        await text(p,'没有需要恢复的记录')
        await text(p,'0.01')
        await click(p,'取消恢复')
        await click(p,'账本概览')
        await save(p,'重启后的新记录','0.02')
        await settings(p)
        await p.locator('.backup-flow').getByText('已备份',{exact:true}).waitFor()
        await p.getByText('自动备份记录',{exact:false}).click()
        assert.equal(await dates.count(),2)
        await dates.first().click()
        await load(p,'选择密钥并预览',key)
        await text(p,'0.03')
        await text(p,'没有需要恢复的记录')
      }
    }finally{await ctx.close()}
  }
  assert.deepEqual(issues,[])
  console.log('PASS B9 关闭整个浏览器进程，四天后断网重启，原目录句柄可读，仅补当前日期，新增两分后副本更新至三分')
}
try{
  if(!process.argv.includes('--restart-only'))await run()
  await coldRestart()
}catch(err){
  for(const p of pages)if(!p.isClosed())console.log('test-only screen',p.url(),(await p.locator('body').innerText().catch(()=>'')).slice(-650))
  throw err
}finally{await browser.close();await desktop.close()}
