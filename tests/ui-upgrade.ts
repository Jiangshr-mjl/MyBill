// Rehearse replacing the browser build, including a queued operation in the old IndexedDB.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cpSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { chromium } from 'playwright'
import { startLocal } from '../server/http.ts'
import { device, book, click, dialog, errors, browserPath, sampleNow } from './support.ts'

const [folder,version]=process.argv.slice(2)
assert.ok(['0.1.0','0.2.0','0.3.0'].includes(version))
assert.ok(folder&&basename(folder).startsWith('bill-upgrade-'))
const front=join(folder,'dist')
assert.ok(existsSync(join(front,'sw.js')))
const env=startLocal(0,join(folder,'data'),front,()=>sampleNow)
await once(env.server,'listening')
const addr=env.server.address()
assert.ok(addr&&typeof addr!=='string')
const url='http://127.0.0.1:'+addr.port
const browser=await chromium.launch({executablePath:browserPath(),headless:true,args:['--disable-background-networking','--no-first-run','--disable-extensions']})
try{
  const {page:p,ctx}=await device(browser,url,390,844)
  await book(p,'空白测试')
  await p.waitForFunction(()=>!!navigator.serviceWorker.controller)
  const shell=await p.evaluate(async()=>await caches.keys())
  assert.equal(shell.length,1)
  await click(p,'记一笔')
  const d=dialog(p)
  assert.equal((await p.title())==='MyBill',version==='0.3.0')
  assert.equal(await d.locator('.again').count(),version==='0.1.0'?0:1)
  await d.getByLabel('金额',{exact:true}).fill('0.20')
  await d.getByRole('button',{name:'餐饮',exact:true}).click()
  await d.getByLabel('项目名称',{exact:true}).fill('旧版已记')
  await click(p,'保存')
  await d.waitFor({state:'hidden'})
  assert.equal(env.db.entries('blank').length,1)
  await ctx.setOffline(true)
  await p.locator('.sync-state.alert').waitFor()
  await click(p,'记一笔')
  await d.getByLabel('金额',{exact:true}).fill('0.10')
  await d.getByRole('button',{name:'交通',exact:true}).click()
  await d.getByLabel('项目名称',{exact:true}).fill('旧版待传')
  await click(p,'保存到本机')
  await p.locator('.notice-line').filter({hasText:'1 笔'}).waitFor()
  assert.equal(env.db.entries('blank').length,1)
  await p.close()
  cpSync('dist',front,{recursive:true})
  const q=await ctx.newPage()
  await q.clock.setFixedTime(new Date(sampleNow))
  await q.goto(url)
  await q.locator('.queue-item').filter({hasText:'旧版待传'}).waitFor()
  await ctx.setOffline(false)
  await q.reload()
  await q.locator('.home-columns').waitFor({timeout:12000})
  await q.locator('.balance-num').filter({hasText:'−¥0.30'}).waitFor()
  await q.evaluate(async()=>{await (await navigator.serviceWorker.ready).update()})
  // Installation can overlap activation. Inspect one complete snapshot only after the old shell retires.
  const paths=await q.evaluate(async previous=>{
    for(let i=0;i<200;i++){
      const names=await caches.keys()
      if(names.length===1&&names[0]!==previous&&navigator.serviceWorker.controller?.state==='activated'){
        const store=await caches.open(names[0])
        return (await store.keys()).map(request=>new URL(request.url).pathname)
      }
      await new Promise(done=>setTimeout(done,60))
    }
    throw new Error('等待新版离线缓存接管超时')
  },shell[0])
  assert.ok(paths.includes('/')&&!paths.some(path=>path.startsWith('/api/')||path.endsWith('.webp')),JSON.stringify(paths))
  assert.equal(paths.length,9)
  assert.equal(paths.filter(path=>path.endsWith('.js')).length,2)
  await ctx.setOffline(true)
  await q.reload()
  await q.locator('.sync-state.alert').waitFor()
  assert.equal(await q.title(),'MyBill')
  assert.equal(await q.locator('.queue-item').count(),0)
  await ctx.setOffline(false)
  await q.reload()
  await q.locator('.balance-num').filter({hasText:'−¥0.30'}).waitFor()
  await q.locator('.home-columns').waitFor()
  assert.equal(await q.title(),'MyBill')
  assert.equal(await q.locator('.mobile-brand strong').innerText(),'MyBill')
  await click(q,'记一笔')
  await dialog(q).locator('.again').waitFor()
  const rows=env.db.entries('blank')
  assert.equal(rows.length,2)
  assert.equal(rows.filter(e=>e.title==='旧版待传'&&e.cents===10).length,1)
  assert.equal(rows.filter(e=>e.title==='旧版已记'&&e.cents===20).length,1)
  assert.deepEqual(errors,[])
  console.log('PASS '+version+' → MyBill 0.6.0 同一入口升级，离线重开保留待传，联网切换网页版本后两笔合计 0.30 元，回执无重复，缓存只含页面资源')
}finally{
  await browser.close()
  await new Promise<void>(done=>env.server.close(()=>done()))
}
