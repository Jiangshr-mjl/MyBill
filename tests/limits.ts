import assert from 'node:assert/strict'
import { setup, device, book, click, fit, close, errors, capture } from './support.ts'
import type { Draft } from '../shared/model.ts'
const env=await setup()
try{
  const {db,ledger}=env
  const catalog=db.info('blank').catalog
  catalog.categories.find(k=>k.id==='food')!.name='食'.repeat(20)
  catalog.accounts[0].name='备用账户很长'.repeat(3)
  ledger.configure('blank',1,catalog)
  const draft:Draft={kind:'expense',cents:99999999999,category:'meal',date:'2026-12-01',account:'card',title:'明细'.repeat(40),tags:['trip','work','family'],note:'x'.repeat(1500)}
  ledger.add('blank',{op:'max',draft})
  ledger.add('blank',{op:'max2',draft:{...draft,title:'A'.repeat(80),account:null,category:'food',date:'2026-12-02',cents:99999999998}})
  ledger.add('blank',{op:'previous',draft:{...draft,date:'2026-11-03',cents:1}})
  ledger.add('blank',{op:'income',draft:{...draft,kind:'income',category:'salary',cents:89000000000}})
  const failures:string[]=[]
  for(const w of [320,390,768,900,1024,1280]){
    const {page:p,ctx}=await device(env.browser,env.url,w,844)
    const run=async(name:string)=>{
      try{await fit(p,w+name)}catch(e){failures.push(String(e).split('\n')[0])}
      const issues=await p.evaluate(()=>[...document.querySelectorAll<HTMLElement>('.balance-panel,.ring-value,.price,.balance-num,.balance-split button,.changes-grid,.ranked button,.entry-detail-head,.line-value,.line-amount,.delta,.ledger-count,.metrics>div,.top-expenses')].filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className||e.tagName,e.clientWidth,e.scrollWidth]))
      if(issues.length)failures.push(w+' '+name+JSON.stringify(issues))
    }
    await book(p,'空白测试')
    await p.locator('.balance-num').filter({hasText:'1,109,999,999.97'}).waitFor()
    await run('概览')
    if(w===320)await capture(p,'user-320-long',false)
    await click(p,w<=900?'分析':'消费分析')
    await run('分析')
    await click(p,w<=900?'明细':'收支明细')
    await run('明细')
    await p.locator('.ledger-line').first().click()
    await run('详情')
    await close(p)
    await ctx.close()
  }
  assert.deepEqual(errors,[])
  assert.deepEqual(failures,[])
  console.log('PASS 金额上限、长分类、80 字项目名与 1500 字私人备注，6 种视口')
}finally{await env.dispose()}
