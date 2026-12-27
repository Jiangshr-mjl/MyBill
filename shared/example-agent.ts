import { check, isDate, parseMoney } from './model.ts'
import type { Catalog, Draft } from './model.ts'
import { allowedCategory } from './catalog.ts'

// Deterministic fixtures for the local simulator. No external model, no implicit permission.
export function parseExample(text:string,c:Catalog,date:string):Draft[] {
  check(isDate(date)&&typeof text==='string'&&text.length<=500,'请输入模拟收支和有效日期')
  const lines=text.trim().replace(/^(请)?(帮我)?(记一下|记一笔|记账|记)/,'').replace(/。$/,'').split(/[，,、\n]/)
  check(lines.length>0&&lines.length<=20,'一次可模拟 1 到 20 笔')
  return lines.map(line=>{
    const m=/^([^0-9+\-¥￥.]+?)\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)\s*(?:元)?$/.exec(line.trim())
    check(m,'无法拆分，请按“午饭 28 元，打车 16 元”填写')
    const title=m[1].trim()
    const known=[['午饭|早餐|晚饭|午餐|晚餐|早饭|堂食','meal'],['外卖','takeout'],['打车|出租车','taxi'],['地铁|公交','metro'],['咖啡|奶茶','drink'],['工资','salary'],['奖金','bonus'],['房租','rent'],['买书|图书','book']]
    const id=known.find(([words])=>words.split('|').includes(title))?.[1]
    const cats=c.categories.filter(k=>(id?k.id===id:k.name===title)&&allowedCategory(c,k.id))
    check(cats.length===1,'存在不明确的分类，请改用单笔录入并选择分类')
    return {date,title,cents:parseMoney(m[2]),kind:cats[0].flow,category:cats[0].id,tags:[],account:c.defaultAccount}
  })
}
