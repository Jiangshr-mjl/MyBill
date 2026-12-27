// A clean persistent test profile and an OS-assigned port. Nothing touches
// the user's 4174 data, browser history, or network interfaces.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync,mkdirSync,mkdtempSync,readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { chromium } from 'playwright'
import type { Page,BrowserContext } from 'playwright'
import { browserPath,click,dialog,sampleNow } from './support.ts'
import { startDevice } from '../server/local-device.ts'

const root=resolve(process.argv[2]??'.')
const exe=readFileSync(join(root,'MyBill.exe'))
const pe=exe.readUInt32LE(60)
assert.equal(exe.readUInt32LE(pe),0x4550)
assert.equal(exe.readUInt16LE(pe+24+68),2,'The launcher must be a Windows GUI executable')
assert.ok(!exe.includes(Buffer.from('--user-data-dir','utf16le')))
assert.ok(!exe.includes(Buffer.from('window-test.log','utf16le')))
assert.ok(!exe.includes(Buffer.from('cmd.exe','utf16le')))
assert.ok(exe.includes(Buffer.from('--direct-host','utf16le')))
assert.ok(exe.includes('WiFiDirectAdvertisementPublisher')&&!exe.includes(Buffer.from('READY 192.168.137.1','utf16le')))
assert.ok(exe.includes(Buffer.from('server\\windows.ts','utf16le')))
assert.ok(exe.includes(Buffer.from('--app=http://127.0.0.1:','utf16le')))
console.log('PASS Windows 图形程序、无 cmd 依赖、无测试用浏览器配置参数')
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const path=process.env.BILL_BROWSER??(existsSync(edge)?edge:browserPath())
mkdirSync('.local',{recursive:true})
const profile=mkdtempSync(resolve('.local','desktop-compat-'))
const previous=resolve(process.argv[3]??root)
const oldVersion=JSON.parse(readFileSync(join(previous,'package.json'),'utf8')).version
const version=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version
const old=await startDevice(0,{test:true,root:join(previous,'dist')})
const url=old.url
const port=new URL(url).port
assert.ok(Number(port)>=10240)
const errors:string[]=[]
let current:BrowserContext|undefined
async function open(isApp:boolean) {
  const ctx=await chromium.launchPersistentContext(profile,{executablePath:path,headless:true,timeout:20000,locale:'zh-CN',
    timezoneId:'Asia/Shanghai',viewport:{width:1440,height:960},serviceWorkers:'allow',reducedMotion:'reduce',
    args:['--no-first-run','--disable-extensions','--disable-background-networking','--disable-sync']})
  current=ctx
  ctx.setDefaultTimeout(9500)
  const page=ctx.pages()[0]??await ctx.newPage()
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(!r.url().startsWith(url+'/'))errors.push(new URL(r.url()).origin)})
  await page.clock.setFixedTime(new Date(sampleNow))
  await page.goto(url+(isApp?'/?desktop':'/'))
  await page.locator('.overview-grid').waitFor()
  assert.equal(await page.title(),isApp?'MyBill · 本地账本 · '+port:'MyBill')
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  return page
}
async function add(p:Page,name:string,amount:string){
  await p.keyboard.press('Alt+n')
  const d=dialog(p)
  await d.getByLabel('金额',{exact:true}).fill(amount)
  await d.getByRole('button',{name:'餐饮',exact:true}).click()
  await d.getByLabel('项目名称',{exact:true}).fill(name)
  await click(p,'保存')
  await d.waitFor({state:'hidden'})
}
async function confirm(p:Page,cost:string,items:number){
  await p.locator('.balance-num').filter({hasText:cost}).waitFor()
  assert.equal(await p.locator('.recent .ledger-line').count(),items)
}
try{
  const page=await open(false)
  if(previous!==root)assert.equal(await page.getByText('手机安装与配对',{exact:true}).count(),oldVersion==='0.4.0'?0:1)
  await add(page,'虚构午餐','12.34')
  await confirm(page,'−¥12.34',1)
  console.log('PASS 独立配置的普通网页已存入虚构午餐 12.34 元')
}finally{await current?.close();await old.close()}

async function host(){
  const proc=spawn(process.execPath,['server/windows.ts','--test',port],
    {cwd:root,windowsHide:true,stdio:['pipe','pipe','inherit']})
  const ended=once(proc,'exit')
  const timer=setTimeout(()=>proc.kill(),30000)
  try{
    const [line]=await Promise.race([once(proc.stdout,'data'),ended.then(()=>{throw Error('No launch handshake')})])
    assert.equal(String(line).trim(),'MyBill/1 ready '+port)
    return async()=>{
      proc.stdin.end()
      const [result]=await ended
      clearTimeout(timer)
      assert.equal(result,0)
      await assert.rejects(fetch(url+'/'))
    }
  }catch(e){clearTimeout(timer);proc.kill();throw e}
}

let stop=await host()
try{
  const page=await open(true)
  await confirm(page,'−¥12.34',1)
  await page.getByText('手机安装与配对',{exact:true}).waitFor()
  assert.equal(await page.locator('.environment,.mobile-foot').count(),0)
  if(previous!==root)console.log('PASS '+oldVersion+' 站点缓存及 IndexedDB 原地升级，旧记录可见，'+version+' 的扫码入口已出现')
  await page.getByText('虚构午餐',{exact:true}).first().waitFor()
  await page.context().setOffline(true)
  await add(page,'虚构零食','0.01')
  await confirm(page,'−¥12.35',2)
  await page.context().setOffline(false)
  await click(page,/^同步中心，/)
  await click(page,'扫码安装安卓版')
  await page.getByRole('img',{name:'安卓安装二维码'}).waitFor()
  await page.locator('.install-dialog .qr-network').getByText('手机和电脑须连接同一网络',{exact:true}).waitFor()
  await click(page,'已安装，显示配对码')
  await page.getByRole('img',{name:'手机配对二维码'}).waitFor()
  assert.equal(await page.locator('.pair-code').isVisible(),false)
  await page.getByText('查看手动配对码',{exact:true}).click()
  await page.locator('.pair-code').waitFor()
  await click(page,'停止接收')
  await page.locator('.pair-code').waitFor({state:'detached'})
  assert.equal(await page.getByRole('img',{name:'手机配对二维码'}).count(),0)
  await page.reload()
  await page.getByRole('heading',{name:'局域网同步',exact:true}).waitFor()
  assert.equal(await page.title(),'MyBill · 本地账本 · '+port)
  console.log('PASS 同一浏览器的普通入口和桌面入口共用本地记录，离线 Alt+N 新增一分，安装和配对二维码、关停与刷新')
}finally{await current?.close();await stop()}

stop=await host()
try{
  const page=await open(true)
  await confirm(page,'−¥12.35',2)
  await click(page,'消费分析')
  await page.locator('.insights-summary').filter({hasText:'12.35'}).waitFor()
  const normal=await page.context().newPage()
  await normal.clock.setFixedTime(new Date(sampleNow))
  await normal.goto(url)
  await confirm(normal,'−¥12.35',2)
  assert.equal(await normal.title(),'MyBill')
  assert.deepEqual(errors,[])
  console.log('PASS 关闭后重新启动，两个入口的虚构明细和分析均为 12.35 元，未使用旧账本或实际局域网')
}finally{await current?.close();await stop()}
