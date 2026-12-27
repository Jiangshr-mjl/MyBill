import { chromium } from 'playwright'
import type { Browser,Page } from 'playwright'
import { existsSync,mkdirSync,mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { once } from 'node:events'
import { startLocal } from '../server/http.ts'
import assert from 'node:assert/strict'

export const browserPath=()=>[process.env.BILL_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(path=>path&&existsSync(path))
export const review=resolve('.impeccable/review')
export const errors:string[]=[]
export const sampleNow=Date.parse('2026-12-26T04:00:00Z')
export async function setup(clock=()=>sampleNow) {
  const storage=mkdtempSync(join(tmpdir(),'bill-ui-'))
  mkdirSync(review,{recursive:true})
  const local=startLocal(0,storage,'dist',clock)
  await once(local.server,'listening')
  const addr=local.server.address()
  if(!addr||typeof addr==='string')throw Error('No local server')
  const url='http://127.0.0.1:'+addr.port
  const executablePath=browserPath()
  const browser=await chromium.launch({executablePath,headless:true,args:['--no-first-run','--disable-extensions','--disable-background-networking']})
  return {browser,url,storage,...local,async dispose(){
    await browser.close()
    await new Promise<void>(done=>local.server.close(()=>done()))
  }}
}
export async function device(browser:Browser,url:string,width:number,height:number) {
  const ctx=await browser.newContext({viewport:{width,height},isMobile:width<=820,hasTouch:width<=820,locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',acceptDownloads:true})
  ctx.setDefaultTimeout(6500)
  ctx.on('page',p=>{
    p.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message)})
    p.on('console',msg=>{if(msg.type()==='error'&&!msg.text().includes('Failed to load resource')){errors.push(msg.text());console.error(msg.text())}})
  })
  const page=await ctx.newPage()
  await page.clock.setFixedTime(new Date(sampleNow))
  await page.goto(url)
  await page.locator('.overview-grid').waitFor()
  return {page,ctx}
}
export const button=(p:Page,name:string|RegExp)=>p.getByRole('button',{name,exact:typeof name==='string'}).filter({visible:true}).first()
export const click=async(p:Page,name:string|RegExp)=>button(p,name).click()
export const dialog=(p:Page)=>p.locator('dialog[open]').last()
export const close=async(p:Page)=>dialog(p).getByRole('button',{name:'关闭',exact:true}).first().click()
export const book=async(p:Page,which:string)=>{
  await p.locator('.book-picker:visible,.mobile-brand:visible').first().click()
  await dialog(p).locator('.book-option').filter({hasText:which}).click()
  await p.locator('.book-picker:visible,.mobile-brand:visible').first().filter({hasText:which}).waitFor()
}
export async function fit(p:Page,desc:string){
  const m=await p.evaluate(()=>{
    const cells=[...document.querySelectorAll<HTMLElement>('body,main,.panel,.modal-body,.ledger-line,.date-nav,.workspace,.modal-actions,.part,.metrics,dialog[open],.tools,.settings-list,.queue-item,.diff,.approval-row,.category-picker,.form-foot,.catalog-line')]
    return cells.filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2).map(el=>[el.className||el.tagName,el.clientWidth,el.scrollWidth])
  })
  assert.deepEqual(m,[],'横向溢出 '+desc+' '+JSON.stringify(m))
}
export async function capture(p:Page,file:string,fullPage=true){
  await p.evaluate(()=>document.fonts.ready)
  await p.waitForTimeout(150)
  await p.screenshot({path:join(review,file+'.png'),fullPage,animations:'disabled'})
}
