// Smoke-test an already running local test instance without writing transactions.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserPath, device, fit, errors } from './support.ts'
const port=Number(process.argv[2]??4173)
assert.ok(Number.isInteger(port)&&port>0&&port<=65535)
const executablePath=browserPath()
const browser=await chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--no-first-run','--disable-extensions']})
try{
  const url='http://127.0.0.1:'+port
  for(const width of [1280,390]){
    const {ctx,page}=await device(browser,url,width,844)
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
    await page.locator('.sync-state').filter({hasText:'已同步'}).waitFor()
    await fit(page,'预览')
    assert.equal(await page.title(),'MyBill')
    assert.equal(await page.locator(width>900?'.rail .brand':'.mobile-brand strong').innerText(),'MyBill')
    const other=await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name).filter(r=>!r.startsWith(location.origin+'/')))
    assert.deepEqual(other,[])
    console.log(width,await page.title(),await page.locator('.sync-state').getAttribute('aria-label'),'首屏请求仅限本机')
    await ctx.close()
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}
