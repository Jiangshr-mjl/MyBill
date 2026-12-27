import assert from 'node:assert/strict'
import { setup,device,click,dialog,book,close,errors,button,capture } from './support.ts'
import type { Page } from 'playwright'
const env=await setup()
const {db,ledger,browser,url}=env
const b='blank'
const waitClose=(p:Page)=>p.locator('dialog').waitFor({state:'hidden'})
const sim=async(p:Page,action:string)=>{
  await click(p,'模拟 Agent 操作')
  await dialog(p).locator('select').first().selectOption(action)
}
const total=()=>db.entries(b).reduce((v,e)=>v+(e.deleted?0:e.cents),0)
let active:Page|undefined
try{
  const desktop=await device(browser,url,1280,900)
  const d=desktop.page
  active=d
  await book(d,'空白测试')
  await click(d,'设置')
  await click(d,'启用本机模拟')
  await button(d,'撤销模拟授权').waitFor()
  await click(d,/^待确认/)
  await sim(d,'add-many')
  await click(d,'直接新增')
  await d.locator('.simulation-result').filter({hasText:'44.00'}).waitFor()
  await click(d,'直接新增')
  await d.locator('.simulation-result').filter({hasText:'疑似重复'}).waitFor()
  assert.equal(total(),4400)
  assert.equal(db.entries(b).length,2)
  await close(d)
  console.log('PASS 模拟 Agent 一句话记入两笔合计 44 元，重复操作提示核对 5A')
  const notes=['虚构特征甲','虚构特征乙']
  for(const e of db.entries(b))ledger.edit(b,e,{...e,note:notes[e.title==='午饭'?0:1]})
  await click(d,'收支明细')
  await d.getByLabel('搜索收支').fill(notes[0])
  await d.locator('.ledger-count').filter({hasText:'共 0 笔'}).waitFor()
  await d.getByLabel('搜索收支').fill('午饭')
  await d.locator('.ledger-count').filter({hasText:'共 1 笔'}).waitFor()
  await click(d,/^待确认/)
  await sim(d,'details')
  await click(d,'模拟查询')
  await d.locator('.simulation-result').filter({hasText:'午饭'}).waitFor()
  assert.doesNotMatch(await dialog(d).innerText(),/虚构特征|打车/)
  await dialog(d).locator('select').first().selectOption('note')
  await dialog(d).getByRole('checkbox').check()
  await click(d,'提交申请')
  await waitClose(d)
  const pending=db.proposals(b)[0]
  assert.equal(pending.state,'pending')
  const mobile=await device(browser,url,390,844)
  const p=mobile.page
  active=p
  await book(p,'空白测试')
  await click(p,/^待确认/)
  await p.locator('.approval-row').first().click()
  assert.doesNotMatch(await dialog(p).innerText(),/虚构特征|打车/)
  assert.equal(db.proposals(b)[0].state,'pending')
  await click(p,'仅允许本次读取')
  await waitClose(p)
  assert.equal(db.proposals(b)[0].state,'accepted')
  active=d
  await d.locator('.approval-row').waitFor({state:'hidden',timeout:11000})
  await sim(d,'read-once')
  await click(d,'模拟查询')
  await d.locator('.simulation-result').filter({hasText:notes[0]}).waitFor()
  assert.ok(!(await dialog(d).innerText()).includes(notes[1]))
  await click(d,'模拟查询')
  await dialog(d).getByText(/没有可用的单次读取许可/).waitFor()
  assert.doesNotMatch(await dialog(d).innerText(),/虚构特征/)
  await close(d)
  assert.equal(db.proposals(b)[0].state,'used')
  console.log('PASS 筛选条件沿用、普通查询无备注、手机单次批准指定备注，重复读取失败 5B')
  await click(d,'收支明细')
  await click(d,/^待确认/)
  for(const approve of [false,true]){
    active=d
    await sim(d,'delete')
    await dialog(d).locator('.check-list label').filter({hasText:'打车'}).click()
    await click(d,'提交申请')
    await waitClose(d)
    assert.equal(total(),4400)
    active=p
    await p.locator('.approval-row').first().click({timeout:11000})
    await click(p,approve?'确认删除':'拒绝')
    await waitClose(p)
    assert.equal(total(),approve?2800:4400)
  }
  await click(p,'设置')
  await click(p,/修改历史与回收站/)
  await click(p,/打车/)
  await click(p,'恢复')
  await click(p,'确认恢复')
  await waitClose(p)
  assert.equal(total(),4400)
  await click(p,'概览')
  await click(p,'设置')
  await click(p,'撤销模拟授权')
  await button(p,'启用本机模拟').waitFor()
  active=d
  await button(d,'前往设置启用模拟').waitFor({timeout:11000})
  assert.throws(()=>ledger.simulate(b,'summary',{}),/未启用/)
  assert.equal(await button(d,'模拟 Agent 操作').count(),0)
  console.log('PASS 电脑申请、手机拒绝和允许删除、恢复后撤销模拟授权，电脑端入口失效 5D/5E')
  assert.deepEqual(errors,[])
}catch(e){
  if(active&&!active.isClosed()){
    console.error((await active.locator('body').innerText()).slice(-460))
    await capture(active,'approval-error',false)
  }
  throw e
}finally{await env.dispose()}
