// Different from context.setOffline: shut down the service and the entire browser process.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import { chromium } from 'playwright'
import type { BrowserContext } from 'playwright'
import { startLocal } from '../server/http.ts'
import { browserPath,book,button,click,dialog,sampleNow } from './support.ts'

const local=resolve('.local')
mkdirSync(local,{recursive:true})
const dir=mkdtempSync(join(local,'bill-restart-'))
const serverDir=join(dir,'service')
let service=startLocal(0,serverDir,'dist',()=>sampleNow)
await once(service.server,'listening')
const addr=service.server.address()
assert.ok(addr&&typeof addr!=='string')
const origin='http://127.0.0.1:'+addr.port
async function shutdown(){
  if(!service.server.listening)return
  const closed=once(service.server,'close')
  service.server.close()
  service.server.closeAllConnections()
  await closed
}
let browser:BrowserContext|undefined
async function open(profile:string,width=390){
  browser=await chromium.launchPersistentContext(join(dir,profile),{
    executablePath:browserPath(),viewport:{width,height:844},isMobile:width<500,hasTouch:width<500,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',headless:true,
    args:['--disable-background-networking','--no-first-run','--disable-extensions']
  })
  browser.setDefaultTimeout(18000)
  const p=browser.pages()[0]??await browser.newPage()
  await p.clock.setFixedTime(new Date(sampleNow))
  await p.goto(origin,{waitUntil:'domcontentloaded'})
  return p
}
try{
  let p=await open('phone')
  await p.locator('.overview-grid').waitFor()
  await book(p,'空白测试')
  await p.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{polling:100,timeout:10000})
  await click(p,/^同步中心，/)
  await p.locator('.facts').filter({hasText:'可离线记账'}).waitFor()
  const cached=await p.evaluate(async()=>{
    const keys=await caches.keys()
    const paths=await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(q=>new URL(q.url).pathname)))
    return paths.flat()
  })
  assert.ok(cached.includes('/')&&!cached.some(k=>k.startsWith('/api/')))
  await browser!.close()
  await shutdown()
  p=await open('phone')
  await p.locator('.sync-state.alert').waitFor()
  await p.locator('.dock-add').click()
  await dialog(p).getByLabel('金额',{exact:true}).fill('0.21')
  await dialog(p).getByRole('button',{name:'交通',exact:true}).click()
  await dialog(p).getByLabel('项目名称',{exact:true}).fill('关服离线车费')
  await click(p,'保存到本机')
  await p.locator('.queue-item').filter({hasText:'关服离线车费'}).waitFor()
  await browser!.close()
  p=await open('phone')
  await p.locator('.queue-item').filter({hasText:'关服离线车费'}).filter({hasText:'0.21'}).waitFor()
  assert.equal(await p.locator('.queue-item').count(),1)
  console.log('PASS 浏览器进程与服务都停止后，离线冷启动新增 0.21 元，再次完全退出重开，仍有恰好一笔待传')
  service=startLocal(addr.port,serverDir,'dist',()=>sampleNow)
  await once(service.server,'listening')
  await p.locator('.login').waitFor()
  assert.equal(service.db.entries('blank').length,0)
  await p.locator('.book-option').filter({hasText:'空白测试'}).click()
  await button(p,/^同步中心，已同步/).waitFor()
  assert.equal(service.db.entries('blank').length,1)
  assert.equal(service.db.entries('blank')[0].cents,21)
  await browser!.close()
  const d=await open('desktop',1280)
  await d.locator('.overview-grid').waitFor()
  await book(d,'空白测试')
  await d.locator('.ledger-line').filter({hasText:'关服离线车费'}).filter({hasText:'0.21'}).waitFor()
  assert.equal(await d.locator('.ledger-line').count(),1)
  console.log('PASS 服务重启后要求原测试身份重新登录，补传一笔，独立桌面配置核对一笔')
}finally{
  await browser?.close()
  await shutdown()
}
