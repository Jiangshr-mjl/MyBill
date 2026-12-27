import { categoryOf, check, isDate, trimText, validId } from './model.ts'
import type { Category, Catalog, Data, Draft, Item } from './model.ts'

export function initialCatalog():Catalog {
  const categories:Category[]=[]
  const preset=(id:string,name:string,icon:string,color:string,sub:Record<string,string>={},flow:Category['flow']='expense')=>{
    categories.push({id,name,icon,color,flow})
    for (const [child,label] of Object.entries(sub)) categories.push({id:child,name:label,icon,color,flow,parent:id})
  }
  preset('food','餐饮','food','#238474',{meal:'堂食',takeout:'外卖',drink:'咖啡饮品',grocery:'食材'})
  preset('home','居住','home','#e6ac56',{rent:'房租',bill:'水电燃气'})
  preset('traffic','交通','traffic','#6599ca',{taxi:'打车',metro:'公交地铁',train:'火车'})
  preset('shop','购物','shop','#e3846e',{clothes:'服饰',daily:'日用品'})
  preset('play','休闲娱乐','play','#9589c0',{film:'电影',sport:'运动'})
  preset('study','学习','study','#679740',{book:'图书',course:'课程'})
  preset('medical','医疗健康','medical','#ce779a')
  preset('other','其他支出','other','#81918f')
  preset('salary','工资','salary','#238474',{},'income')
  preset('bonus','奖金','bonus','#bb812a',{},'income')
  preset('side','兼职','study','#748bbd',{},'income')
  preset('otherin','其他收入','other','#81918f',{},'income')
  return {
    categories,timeZone:'Asia/Shanghai',defaultAccount:null,
    accounts:[{id:'card',name:'储蓄卡'},{id:'wechat',name:'微信余额'},{id:'alipay',name:'支付宝余额'},{id:'cash',name:'现金'},{id:'credit',name:'信用卡'}],
    tags:[{id:'trip',name:'杭州出差'},{id:'work',name:'工作日'},{id:'family',name:'家庭'},{id:'weekend',name:'周末'}]
  }
}
export const enabled=(items:Item[],id:string)=>items.some(i=>i.id===id&&!i.disabled)
export const allowedCategory=(c:Catalog,id:string)=>{
  const k=categoryOf(c,id)
  return k&&!k.disabled&&(!k.parent||enabled(c.categories,k.parent))
}
export function cleanCatalog(raw:Catalog,previous?:Catalog): Catalog {
  check(raw && typeof raw.timeZone==='string' && raw.timeZone.length<90,'账本时区无效')
  try { new Intl.DateTimeFormat('zh-CN',{timeZone:raw.timeZone}) } catch { check(false,'请选择有效时区') }
  const tidy=(items:Item[],old?:Item[])=>{
    check(Array.isArray(items)&&items.length<=500,'分类、账户或标签列表无效')
    const ids=new Set<string>()
    const result=items.map(i=>{
      check(i&&validId(i.id)&&i.id!=='-'&&!ids.has(i.id),'编号重复或无效')
      ids.add(i.id)
      const name=trimText(i.name,20)
      check(name,'请填写名称')
      return {id:i.id,name,...(i.disabled?{disabled:true}:{})}
    })
    check(!old||old.every(i=>ids.has(i.id)),'请停用已存在的项目，保留历史关联')
    return result
  }
  const categories=tidy(raw.categories,previous?.categories).map((i,index)=>{
    const {icon,color,flow,parent}=raw.categories[index]
    check((flow==='income'||flow==='expense') && /^#[a-fA-F0-9]{6}$/.test(color) && validId(icon),'分类格式无效')
    const old=previous?.categories.find(k=>k.id===i.id)
    check(!old||(old.flow===flow&&old.parent===parent),'已使用的分类不能直接更换层级或类型')
    if(parent!==undefined)check(validId(parent),'上级分类无效')
    return {...i,flow,icon,color,...(parent?{parent}:{})}
  })
  const accounts=tidy(raw.accounts,previous?.accounts),tags=tidy(raw.tags,previous?.tags)
  for(const k of categories) if(k.parent)check(categories.some(p=>p.id===k.parent&&!p.parent&&p.flow===k.flow),'只支持两级分类')
  for(const names of [categories.map(k=>JSON.stringify([k.flow,k.parent,k.name])),accounts.map(a=>a.name),tags.map(t=>t.name)])
    check(new Set(names).size===names.length,'同一组中已有该名称')
  check(raw.defaultAccount===null||enabled(accounts,raw.defaultAccount),'默认账户需要处于启用状态')
  return {accounts,tags,categories,defaultAccount:raw.defaultAccount,timeZone:raw.timeZone}
}
export function cleanDraft(input:Draft,c:Catalog,old?:Data,restoring=false): Required<Pick<Draft,'note'>> & Data {
  check(input && ['expense','income','refund','transfer'].includes(input.kind),'无效的收支类型')
  const {kind,cents,date,account}=input
  check(isDate(date),'请选择有效交易日期')
  check(Number.isSafeInteger(cents)&&cents>0&&cents<100_000_000_000,'金额超出范围或不是整数分')
  check(account===null||c.accounts.some(a=>a.id===account&&(restoring||!a.disabled||old?.account===a.id)),'该账户不可用，请重新选择')
  const category=kind==='transfer'?'other':input.category
  const cat=categoryOf(c,category)
  check(cat && cat.flow===(kind==='income'?'income':'expense'),'请选择对应的分类')
  check(restoring||kind==='refund'||kind==='transfer'||old?.category===category||allowedCategory(c,category),'该分类已停用，请重新选择')
  check(Array.isArray(input.tags)&&input.tags.length<=500,'标签格式无效')
  const tags=[...new Set(input.tags)]
  check(tags.every(id=>c.tags.some(t=>t.id===id&&(restoring||!t.disabled||old?.tags.includes(id)))),'包含已停用的标签，请重新选择')
  if(kind==='refund')check(validId(input.original),'退款必须关联支出')
  return {kind,cents,date,account,category,tags,title:trimText(input.title,80),note:trimText(input.note,1500),...(kind==='refund'?{original:input.original}:{})}
}
