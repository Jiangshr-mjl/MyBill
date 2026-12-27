import { setup, device, capture, fit, click, close, book, dialog, errors } from './support.ts'
const env=await setup()
try{
  for(const width of [1440,390,320,768,1280,1024,900,375,430]){
    const {page:p,ctx}=await device(env.browser,env.url,width,width<500?844:920)
    const key=width===1440?'desktop':width===390?'mobile':'user-'+width
    const check=async(name:string)=>{if(!name||[1440,390,320,768,1280].includes(width))await capture(p,key+name,!name.includes('modal'));try{await fit(p,key+name)}catch(err){console.error(String(err));process.exitCode=1}}
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,undefined,{timeout:8000})
    await check('')
    if(width===1440){
      await p.locator('.part').first().hover()
      await p.locator('.date-label').focus()
      await p.keyboard.press('Tab')
      await capture(p,'desktop-hover-focus',false)
    }
    await click(p,'记一笔')
    await dialog(p).getByRole('button',{name:'餐饮',exact:true}).click()
    await dialog(p).getByLabel('金额',{exact:true}).fill('28.10')
    await check('-modal-entry')
    await close(p)
    const small=width<=900
    await click(p,small?'分析':'消费分析')
    await check('-analysis')
    await click(p,small?'明细':'收支明细')
    await check('-records')
    await p.locator('.ledger-line').first().click()
    await check('-modal-detail')
    await close(p)
    await click(p,/^待确认/)
    await p.locator('.approval-row').first().click()
    await check('-modal-approval')
    await close(p)
    await click(p,'设置')
    await check('-settings')
    await book(p,'空白测试')
    await check('-empty')
    await ctx.close()
    console.log(width,'completed')
  }
  if(errors.length)throw Error(errors.join(';'))
} finally {await env.dispose()}
