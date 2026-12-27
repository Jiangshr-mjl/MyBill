// UI regression checks run in isolated Chromium profiles, against throwaway sample books.
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setup, device, book, button, click, close, dialog, errors, fit } from './support.ts'
import type { Draft } from '../shared/model.ts'

const widths=[320,344,359,360,370,371,375,381,382,389,390,400,412,430,479,520,560,561,620,700,713,714,720,739,740,759,760,768,820,854,900,901,920,960,992,1024,1040,1041,1080,1120,1121,1150,1200,1201,1280,1366,1440,1540,1560,1920]
const proof=resolve('.impeccable/review/v0.4')
mkdirSync(proof,{recursive:true})
const shot=async(p:Page,name:string)=>{
  await p.evaluate(()=>document.fonts.ready)
  await p.screenshot({path:join(proof,name+'.png'),animations:'disabled'})
}
const settle=(p:Page)=>p.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))))
async function inspect(p:Page){
  await settle(p)
  return p.evaluate(()=>{
    const failures:string[]=[]
    const all=(query:string)=>[...document.querySelectorAll<HTMLElement>(query)].filter(e=>e.getClientRects().length)
    const box=(node:Element)=>node.getBoundingClientRect()
    const fail=(msg:string)=>{if(!failures.includes(msg))failures.push(msg)}
    const id=(node:HTMLElement)=>node.className||node.tagName
    for(const node of all('body,main,.page-head,.mobile-brand,.head-actions,.panel,.modal-body,.ledger-line,.ledger-head,.date-nav,.workspace,.modal-actions,.part,.metrics,dialog[open],.tools,.tools-end,.settings-list,.queue-item,.diff,.approval-row,.category-picker,.form-foot,.catalog-line,.balance-panel,.balance-main,.balance-num,.balance-split,.balance-split button,.ledger-count,.changes-grid,.filter-sheet .choices,.filter-sheet .choices button,.category-path,.metrics>div,.amount-strip,.line-value,.composition-body,.ranked button,.entry-detail-head,.line-desktop,.legend,.footer,.break-tabs,.segmented,.active-filters,.changes .section-head')){
      if(node.clientWidth>0&&node.scrollWidth>node.clientWidth+2)fail(id(node)+' scroll '+node.scrollWidth+'/'+node.clientWidth)
    }
    for(const node of all('.price,.line-amount,.balance-num,.metrics .delta span:last-child')){
      const range=document.createRange()
      range.selectNodeContents(node)
      const rect=range.getBoundingClientRect()
      const holder=node.closest('.balance-panel,.ledger-line,.metrics>div,.legend,.changes-grid,.ledger-count,.modal-body,.composition-total,.category-path,.ranked button')
      if(!holder)continue
      const frame=box(holder)
      if(rect.left<frame.left-1||rect.right>frame.right+1)fail(id(node)+' extends outside '+(holder as HTMLElement).className)
      if(!node.matches('.balance-num')&&range.getClientRects().length>1)fail(id(node)+' wraps')
      if(node.matches('.price')&&node.clientWidth>0&&node.scrollWidth>node.clientWidth+2)fail(id(node)+' text clipped')
    }
    for(const legend of all('.legend')){
      const bars=[...legend.querySelectorAll('.barline')].map(box)
      if(bars.some(b=>Math.abs(b.x-bars[0].x)>1||Math.abs(b.width-bars[0].width)>1))fail('composition scales differ')
    }
    for(const node of all('.plot>svg')){
      const svg=node as unknown as SVGSVGElement
      let end=0
      for(const tick of svg.querySelectorAll('text')){
        const r=tick.getBBox()
        if(r.x<-.5||r.x+r.width>svg.viewBox.baseVal.width+.5||r.y<-.5||r.y+r.height>svg.viewBox.baseVal.height+.5)fail('clipped tick '+tick.textContent)
        if(tick.parentElement===node){
          if(r.x<end)fail('overlapping tick '+tick.textContent)
          end=r.x+r.width+2
        }
      }
    }
    for(const node of all('.part,.ledger-line,.metrics,.amount-strip,.changes-grid,.ledger-count,.tools,.head-actions,.page-head,.balance-split,.filter-sheet .choices,.category-path')){
      const children=[...node.children].filter(e=>e.getClientRects().length).map(box)
      for(let i=1;i<children.length;i++)for(let j=0;j<i;j++){
        const a=children[i],b=children[j]
        if(Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1)fail(id(node)+' overlap '+j+'/'+i)
      }
    }
    return failures
  })
}

async function boundaries(){
  const env=await setup()
  try{
    const {page:p,ctx}=await device(env.browser,env.url,1440,960)
    assert.equal(await p.title(),'MyBill')
    assert.equal(await p.locator('.rail .brand').innerText(),'MyBill')
    const failures=new Map<string,number[]>()
    async function sweep(name:string){
      for(const width of widths){
        await p.setViewportSize({width,height:width===320?720:width<=900?844:960})
        const issues=await inspect(p)
        for(const issue of issues){
          const id=name+' '+issue
          failures.set(id,[...failures.get(id)??[],width])
        }
        if(name==='home'&&[320,390,768,900,901,1024,1280,1440].includes(width)){
          const visible=await p.evaluate(()=>{
            const dock=document.querySelector<HTMLElement>('.dock')!
            const end=dock.offsetHeight?dock.getBoundingClientRect().top-14:innerHeight
            return [...document.querySelectorAll('.recent .ledger-line')].filter(e=>e.getBoundingClientRect().bottom<=end).length
          })
          console.log(width+' px 首页完整记录 '+visible)
          assert.ok(visible>=(width===320?3:5))
          if([768,901].includes(width))await shot(p,'edge-'+width)
        }
      }
    }
    await sweep('home')
    assert.equal(await p.locator('.mobile-brand strong').textContent(),'MyBill')
    await click(p,'收支明细')
    await sweep('entries')
    await click(p,'消费分析')
    await sweep('analysis')
    const big:Draft={date:'2026-12-05',kind:'expense',category:'meal',title:'大额虚构项目'.repeat(12),cents:99999999999,account:'card',tags:['work']}
    for(const [i,value] of [99999999999,99999999998,88000000000].entries()){
      env.ledger.add('blank',{op:'b'+i,draft:{...big,date:'2026-12-0'+(i+1),cents:value,category:i?'clothes':'meal'}})
    }
    env.ledger.add('blank',{op:'pay',draft:{...big,kind:'income',category:'salary',title:'虚构收入',cents:75555555555}})
    env.ledger.add('blank',{op:'prior',draft:{...big,date:'2026-11-03',cents:1}})
    await book(p,'空白测试')
    await p.locator('.balance-num').filter({hasText:'2,124,444,444.42'}).waitFor()
    await sweep('large-home')
    await click(p,'收支明细')
    await sweep('large-entries')
    await click(p,'消费分析')
    await sweep('large-analysis')
    await p.setViewportSize({width:320,height:720})
    await p.locator('.changes-grid').last().scrollIntoViewIfNeeded()
    await shot(p,'phone-wide-totals')
    await ctx.close()
    if(failures.size)console.error(JSON.stringify(Object.fromEntries(failures)))
    assert.equal(failures.size,0,'数字、轴标签和横向溢出')
    console.log('PASS '+widths.length+' 档宽度 × 6 组普通与大额页面，布局、数值、刻度、点击目标')
  }finally{await env.dispose()}
}


async function quickEntry(){
  const env=await setup()
  try{
    const {page:p,ctx}=await device(env.browser,env.url,1366,920)
    await book(p,'空白测试')
    await click(p,'设置常用账户')
    await p.getByText('账户管理',{exact:true}).waitFor()
    await click(p,'返回设置')
    await click(p,'收支明细')
    const query=p.getByLabel('搜索收支')
    await query.focus()
    await p.keyboard.press('Alt+n')
    assert.equal(await dialog(p).count(),0)
    await button(p,'记一笔').focus()
    await p.keyboard.press('Alt+n')
    const d=dialog(p),amount=d.getByLabel('金额',{exact:true})
    await amount.waitFor()
    assert.ok(await amount.evaluate(e=>document.activeElement===e))
    await amount.fill('31.009')
    await d.getByRole('button',{name:'餐饮',exact:true}).click()
    await d.getByRole('button',{name:'堂食',exact:true}).click()
    await d.getByRole('button',{name:'工作日',exact:true}).click()
    await d.getByLabel('项目名称').fill('连续输入第一笔')
    await d.getByLabel('私人备注',{exact:true}).fill('只留在第一笔的虚构备注')
    await d.getByLabel('账户',{exact:true}).selectOption('wechat')
    await d.getByLabel('交易日期').fill('2026-12-19')
    await click(p,'保存并继续')
    await d.getByRole('alert').waitFor()
    assert.equal(await amount.inputValue(),'31.009')
    assert.equal(env.db.entries('blank').length,0)
    await amount.fill('31.09')
    await d.getByRole('button',{name:'保存并继续',exact:true}).evaluate(b=>{(b as HTMLElement).click();(b as HTMLElement).click()})
    await d.locator('.receipt').waitFor()
    await settle(p)
    await shot(p,'desktop-continue')
    assert.equal(env.db.entries('blank').length,1)
    assert.ok(await amount.evaluate(e=>document.activeElement===e))
    for(const field of ['金额','项目名称','私人备注'])assert.equal(await d.getByLabel(field,{exact:true}).inputValue(),'')
    assert.equal(await d.locator('.category-picker [aria-pressed=true],.choices [aria-pressed=true]').count(),0)
    assert.equal(await d.getByLabel('交易日期').inputValue(),'2026-12-19')
    assert.equal(await d.getByLabel('账户',{exact:true}).inputValue(),'wechat')
    await amount.fill('0.01')
    await d.getByRole('button',{name:'交通',exact:true}).click()
    await amount.press('Enter')
    await d.waitFor({state:'hidden'})
    const rows=env.db.entries('blank')
    assert.equal(rows.length,2)
    const next=rows.find(e=>e.cents===1)!
    assert.ok(next&&next.account==='wechat'&&next.date==='2026-12-19'&&next.category!=='meal')
    assert.ok(!env.db.entry('blank',next.id).note)
    assert.equal(env.db.entry('blank',rows.find(e=>e.cents===3109)!.id).note,'只留在第一笔的虚构备注')
    assert.ok(await button(p,'记一笔').evaluate(e=>document.activeElement===e))
    await p.keyboard.press('Alt+n')
    await amount.waitFor()
    await p.keyboard.press('Escape')
    await d.waitFor({state:'hidden'})
    assert.ok(await button(p,'记一笔').evaluate(e=>document.activeElement===e))
    await click(p,'消费分析')
    const initial=await p.locator('.date-label').innerText()
    await click(p,'自定义')
    await d.getByLabel('开始日期').fill('2026-05-20')
    await p.keyboard.press('Escape')
    await d.waitFor({state:'hidden'})
    assert.equal(await p.locator('.date-label').innerText(),initial)
    assert.equal(await button(p,'月').getAttribute('aria-pressed'),'true')
    await click(p,'筛选')
    await d.getByRole('button',{name:'工作日',exact:true}).click()
    assert.equal(await d.locator('.filter-count').innerText(),'符合 1 笔')
    await click(p,'应用筛选')
    await d.waitFor({state:'hidden'})
    await p.locator('.active-filters button').first().click()
    assert.equal(await p.locator('.active-filters').count(),0)
    await p.locator('.plot-targets button').nth(17).focus()
    await p.keyboard.press('ArrowRight')
    await p.locator('.chart-pop').filter({hasText:'19日'}).waitFor()
    await p.keyboard.press('Enter')
    await p.locator('.ledger-count').filter({hasText:'共 2 笔'}).waitFor()
    await click(p,'返回上一级')
    await p.locator('.insights-summary').waitFor()
    await settle(p)
    assert.ok(await p.locator('.plot-targets button').nth(18).evaluate(e=>document.activeElement===e))
    await ctx.close()
    console.log('PASS 桌面快捷键、回车和焦点、双击连续录入去重、分位校验、清空私人备注、取消日期、筛选预览、键盘选点返回')
  }finally{await env.dispose()}
}

async function touch(){
  const env=await setup()
  try{
    const {page:p,ctx}=await device(env.browser,env.url,390,844)
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller)
    await click(p,'分析')
    await p.locator('.plot-targets button').nth(24).tap()
    const strip=p.locator('.touch-point')
    await strip.filter({hasText:'25日'}).waitFor()
    await button(p,'下一个数据点').tap()
    await strip.filter({hasText:'26日'}).waitFor()
    await strip.evaluate(el=>el.scrollIntoView({block:'center'}))
    await p.waitForTimeout(260)
    await shot(p,'phone-point')
    await strip.locator('.text-btn').tap()
    await p.locator('.ledger-count').filter({hasText:'58.50'}).waitFor()
    await fit(p,'按日下钻')
    await click(p,'返回上一级')
    await p.locator('.insights-summary').waitFor()
    await strip.filter({hasText:'26日'}).waitFor()
    await p.locator('.part').filter({hasText:'餐饮'}).tap()
    await p.locator('.part').filter({hasText:'堂食'}).evaluate(el=>el.scrollIntoView({block:'center'}))
    await settle(p)
    const before=await p.evaluate(()=>window.scrollY)
    await p.locator('.part').filter({hasText:'堂食'}).tap()
    await p.locator('.route-back').filter({hasText:'返回消费分析'}).waitFor()
    await p.locator('.ledger-line').first().tap()
    await dialog(p).locator('.entry-detail-head').waitFor()
    await close(p)
    await click(p,'返回上一级')
    await p.locator('.part').filter({hasText:'堂食'}).waitFor()
    await settle(p)
    assert.ok(Math.abs(await p.evaluate(()=>window.scrollY)-before)<4,'下钻后回到原来位置')
    await click(p,'返回一级分类')
    await p.locator('.part').filter({hasText:'餐饮'}).waitFor()
    await click(p,'隐藏金额')
    assert.equal(await p.locator('.plot-targets,.barline,.part-percent,.chart-pop,.touch-point').count(),0)
    assert.doesNotMatch(await p.locator('body').innerText(),/[¥%]/)
    await click(p,'显示金额')
    await click(p,'筛选')
    const filters=dialog(p)
    await filters.getByText('展开二级分类',{exact:true}).click()
    for(const label of ['医疗健康','支付宝余额','杭州出差'])await filters.getByRole('button',{name:label,exact:true}).tap()
    for(const width of [320,365,366,390,430,560,768,1440]){
      await p.setViewportSize({width,height:844})
      assert.deepEqual(await inspect(p),[],width+' 多选筛选')
    }
    await p.setViewportSize({width:390,height:844})
    await click(p,'重置条件')
    await dialog(p).getByRole('button',{name:'收入',exact:true}).click()
    await click(p,'应用筛选')
    await p.getByRole('heading',{name:'收入趋势'}).waitFor()
    await p.getByRole('heading',{name:'收入构成'}).waitFor()
    await click(p,'清除筛选')
    await click(p,'自定义')
    await dialog(p).getByLabel('开始日期').fill('2025-12-26')
    await dialog(p).getByLabel('结束日期').fill('2026-12-26')
    await click(p,'应用日期')
    for(const [width,height] of [[320,640],[370,700],[390,844],[667,375],[901,540],[1041,768]]){
      await p.setViewportSize({width,height})
      assert.deepEqual(await inspect(p),[],width+' 跨年日期')
      if(width===320)await shot(p,'phone-range')
    }
    await p.setViewportSize({width:390,height:844})
    await click(p,/^待确认/)
    await p.locator('.approval-row').first().tap()
    const bounds=await dialog(p).boundingBox()
    assert.ok(bounds&&bounds.height<650&&Math.abs(bounds.y+bounds.height-844)<1,'审批使用紧凑底部弹层')
    await close(p)
    await book(p,'空白测试')
    await p.setViewportSize({width:320,height:520})
    await ctx.setOffline(true)
    await p.locator('.sync-state.alert').waitFor()
    await button(p,'记一笔').tap()
    const d=dialog(p)
    const write=async(value:string,category:string,submit:string)=>{
      await d.getByLabel('金额',{exact:true}).fill(value)
      await d.getByRole('button',{name:category,exact:true}).tap()
      await fit(p,'离线快捷记账')
      await button(p,submit).tap()
    }
    await write('0.29','餐饮','保存并继续')
    await d.locator('.receipt').filter({hasText:'已存本机'}).waitFor()
    assert.equal(env.db.entries('blank').length,0)
    await write('0.01','交通','保存到本机')
    await d.waitFor({state:'hidden'})
    await p.locator('.notice-line').filter({hasText:'2 笔'}).waitFor()
    await ctx.setOffline(false)
    await p.locator('.balance-num').filter({hasText:'−¥0.30'}).waitFor({timeout:12000})
    assert.equal(env.db.entries('blank').length,2)
    await click(p,'明细')
    await p.locator('.ledger-line').first().tap()
    await dialog(p).getByRole('button',{name:'登记退款'}).tap()
    assert.equal(await dialog(p).locator('.again').count(),0)
    await fit(p,'小屏退款')
    await close(p)
    await p.setViewportSize({width:667,height:375})
    await click(p,'记一笔')
    await d.getByLabel('金额',{exact:true}).fill('0.03')
    await d.getByRole('button',{name:'学习',exact:true}).tap()
    await fit(p,'横屏记账')
    await click(p,'保存')
    await d.waitFor({state:'hidden'})
    assert.equal(env.db.entries('blank').length,3)
    await ctx.close()
    console.log('PASS 触屏图表逐日选择、下钻与原位置返回、隐藏金额、跨年日期、审批底部弹层、离线连记重连和横屏录入')
  }finally{await env.dispose()}
}

await quickEntry()
await touch()
await boundaries()
assert.deepEqual(errors,[])
