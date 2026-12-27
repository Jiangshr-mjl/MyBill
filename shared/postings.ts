// Shared rules for a device's local transaction and the legacy SQLite test package.
import { check, validId, visible, rootId } from '../shared/model.ts'
import type { AddResult, Catalog, Complete, Draft, Change } from '../shared/model.ts'
import { cleanCatalog, cleanDraft } from '../shared/catalog.ts'
import type { Database } from '../server/database.ts'

export type PostingStore=Pick<Database,
  'transaction'|'info'|'bump'|'entry'|'maybeEntry'|'candidates'|'refunds'|'receipt'|
  'remember'|'now'|'keep'|'write'|'history'>

export function nextGross(gross:number,old:Complete|undefined,e:Complete) {
  const next=gross-(old&&!old.deleted?old.cents:0)+(e.deleted?0:e.cents)
  check(Number.isSafeInteger(next)&&next>=0,'累计金额超出可准确计算的范围，请核对金额')
  return next
}

type Source = 'manual' | 'agent'
export interface Submission { op:string; draft:Draft; allowSimilar?:boolean; matches?:string }
export class Postings<T extends PostingStore> {
  db:T
  digest:(draft:Draft)=>string
  constructor(db:T,digest:(draft:Draft)=>string){this.db=db;this.digest=digest}
  configure(book:string, version:number, catalog:Catalog) {
    return this.db.transaction(()=>{
      this.db.bump(book,b=>{
        check(b.configVersion===version,'设置已在别处更改，请刷新后重试','conflict')
        b.catalog=cleanCatalog(catalog,b.catalog)
        b.configVersion++
      })
      return {ok:true}
    })
  }
  protected checkRelations(book:string,entry:Complete) {
    if(entry.kind==='refund'&&!entry.deleted) {
      const orig=this.db.entry(book,entry.original!)
      check(!orig.deleted && orig.kind==='expense','原支出已删除或无效')
      check(orig.date<=entry.date,'退款日期不能早于消费日')
      const sum=this.db.refunds(book,orig.id).filter(e=>e.id!==entry.id).reduce((s,e)=>s+e.cents,0)
      check(sum+entry.cents<=orig.cents,'超过该笔支出的剩余可退金额')
    } else if(entry.kind==='expense') {
      const refunds=this.db.refunds(book,entry.id)
      check(!entry.deleted||!refunds.length,'请先处理关联退款，再删除这笔消费')
      check(refunds.every(r=>r.date>=entry.date),'原消费日不能晚于已关联的退款')
      check(refunds.reduce((s,r)=>s+r.cents,0)<=entry.cents,'原金额不能小于已退款金额')
    }
  }
  add(book:string,submission:Submission,source:Source='manual'):AddResult {
    return this.db.transaction(()=>{
      const {op,draft}=submission
      const info=this.db.info(book)
      if(source==='agent')check(info.agent,'模拟 Agent 已停用','forbidden')
      check(validId(op)&&draft&&Array.isArray(draft.tags),'提交信息有误')
      if(source==='agent')check(draft.kind==='income'||draft.kind==='expense','Agent 仅可新增普通收支')
      const hash=this.digest(draft)
      const receipt=this.db.receipt(book,op)
      if(receipt) {
        check(hash===receipt.hash,'同一提交编号对应了不同内容，请核对','conflict')
        const found=this.db.maybeEntry(book,receipt.target)
        return found&&!found.deleted?{entry:visible(found),repeated:true}:{retired:true,repeated:true}
      }
      const c=info.catalog
      const input={...draft}
      if(draft.kind==='refund') {
        check(validId(draft.original),'请选择原消费')
        const parent=this.db.entry(book,draft.original)
        input.category=parent.category
        input.tags=parent.tags
      }
      const data=cleanDraft(input,c,undefined,draft.kind==='refund')
      const now=this.db.now()
      const entry:Complete={...data,id:crypto.randomUUID(),source,created:now,updated:now,version:1,deleted:null}
      this.checkRelations(book,entry)
      if(entry.kind!=='refund'&&entry.kind!=='transfer') {
        const similar=this.db.candidates(book,entry.date,entry.cents).filter(r=>r.kind===entry.kind&&rootId(c,r.category)===rootId(c,entry.category))
        if(submission.matches) {
          check(source==='manual','只有本人可以处理重复项')
          const matched=similar.find(s=>s.id===submission.matches)
          check(matched,'相似记录已改变，请重新核对','conflict')
          this.db.remember(book,{op,hash,target:matched.id})
          return {entry:visible(matched),repeated:true}
        }
        if(similar.length&&(!submission.allowSimilar||source==='agent'))return {conflicts:similar.map(visible)}
      }
      const rev=this.db.bump(book)
      this.db.write(book,entry,rev)
      this.db.remember(book,{op,hash,target:entry.id})
      return {entry:visible(entry)}
    })
  }
  protected current(book:string,target:Change,allowDeleted=false) {
    check(validId(target?.id),'未知账目')
    const original=this.db.entry(book,target.id)
    check((allowDeleted||!original.deleted)&&original.version===target.version,'记录已改变，请查看最新值后再操作','conflict')
    return original
  }
  private save(book:string,before:Complete,next:Complete,actor:Source,action:'edit'|'delete'|'restore') {
    this.checkRelations(book,next)
    const at=this.db.now()
    const saved={...next,version:before.version+1,updated:at}
    this.db.keep(book,{id:crypto.randomUUID(),actor,at,action,before})
    this.db.write(book,saved,this.db.bump(book))
    return visible(saved)
  }
  protected editInside(book:string,target:Change,draft:Draft,actor:Source){
    const old=this.current(book,target)
    check(draft&&draft.kind===old.kind&&draft.original===old.original,'不能更换原始交易类型或退款关联')
    if(old.kind==='refund') {
      const parent=this.db.entry(book,old.original!)
      draft={...draft,category:parent.category,tags:parent.tags}
    }
    const next=cleanDraft({...draft,note:draft.note??old.note},this.db.info(book).catalog,old,old.kind==='refund')
    return this.save(book,old,{...old,...next},actor,'edit')
  }
  edit(book:string,t:Change,draft:Draft){
    return this.db.transaction(()=>this.editInside(book,t,draft,'manual'))
  }
  protected deleteInside(book:string,t:Change,actor:Source) {
    const e=this.current(book,t)
    return this.save(book,e,{...e,deleted:this.db.now()},actor,'delete')
  }
  remove(book:string,t:Change) {
    return this.db.transaction(()=>this.deleteInside(book,t,'manual'))
  }
  undo(book:string,t:Change,historyId?:string){
    return this.db.transaction(()=>{
      const e=this.current(book,t,true)
      let next=e
      if(historyId) {
        const h=this.db.history(book,t.id).find(r=>r.id===historyId)
        check(h&&!h.before.deleted,'该版本已过期或不可恢复')
        next=h.before
      } else check(e.deleted,'账目已在使用中')
      return this.save(book,e,{...next,deleted:null},'manual','restore')
    })
  }
}
