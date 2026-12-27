import { randomUUID } from 'node:crypto'
import { check, validId, visible, trimText } from '../shared/model.ts'
import type { Draft, Change, Proposal, Entry, Filter } from '../shared/model.ts'
import { cleanDraft } from '../shared/catalog.ts'
import { aggregate, breakdown, rowsFor, select } from '../shared/report.ts'
import { Postings } from './postings.ts'
import type { Submission } from './postings.ts'
import type { Database } from './database.ts'

export type { Submission }
export interface Ask { type:Proposal['type']; targets:Change[]; reason:string }
export class Ledger extends Postings<Database> {
  private summaries=new Map<string,{book:string;revision:number;filter:string;expires:number}>()
  toggleSimulator(book:string,on:boolean) {
    return this.db.transaction(()=>{
      check(typeof on==='boolean','请选择权限状态')
      if(!on)for(const p of this.db.proposals(book)) {
        if(p.state==='pending'||(p.type==='note'&&p.state==='accepted'))this.db.putProposal(book,{...p,state:'revoked'})
      }
      this.db.bump(book,b=>{b.agent=on})
      return {ok:true}
    })
  }
  private assertAgent(book:string) {
    check(this.db.info(book).agent,'模拟 Agent 未启用','forbidden')
  }
  ask(book:string,a:Ask) {
    return this.db.transaction(()=>{
      this.assertAgent(book)
      check(a&&['edit','delete','note'].includes(a.type)&&Array.isArray(a.targets)&&a.targets.length&&a.targets.length<=50,'请选择 1 至 50 笔账')
      check(new Set(a.targets.map(t=>t.id)).size===a.targets.length,'申请包含重复账目')
      const before:Entry[]=[]
      const targets=a.targets.map(t=>{
        const e=this.current(book,t)
        before.push(visible(e))
        const safe:Change={id:t.id,version:t.version}
        if(a.type==='edit'){
          const patch=t.patch
          check(patch&&Object.keys(patch).length&&Object.keys(patch).every(k=>['title','cents','category','tags','date','account'].includes(k)),'只能更改一般字段')
          check(e.kind!=='refund'||(!('category' in patch)&&!('tags' in patch)),'退款分类和标签跟随原消费')
          const next=cleanDraft({...e,...patch},this.db.info(book).catalog,e)
          this.checkRelations(book,{...e,...next})
          safe.patch=Object.fromEntries(Object.keys(patch).map(k=>[k,next[k as keyof typeof patch]]))
        }
        return safe
      })
      const now=this.db.now()
      const p:Proposal={id:randomUUID(),created:now,expires:now+(a.type==='note'?300_000:86400000),
        reason:trimText(a.reason,80,'模拟 Agent 请求'),state:'pending',type:a.type,targets,before}
      this.db.putProposal(book,p)
      this.db.bump(book)
      return {id:p.id,state:p.state}
    })
  }
  decide(book:string,id:string,approve:boolean) {
    return this.db.transaction(()=>{
      check(typeof approve==='boolean','需要本人明确决定')
      this.db.expire(book)
      const request=this.db.proposals(book).find(p=>p.id===id)
      check(request,'申请不存在')
      if(request.state!=='pending')return {state:request.state,changed:false}
      this.assertAgent(book)
      if(approve) {
        // Revalidate the whole set and commit it and its history in one SQLite transaction.
        for(const t of request.targets)this.current(book,t)
        for(const t of request.targets){
          if(request.type==='delete')this.deleteInside(book,t,'agent')
          if(request.type==='edit') {
            const old=this.current(book,t)
            this.editInside(book,t,{...old,...t.patch},'agent')
          }
        }
      }
      request.state=approve?'accepted':'rejected'
      this.db.putProposal(book,request)
      this.db.bump(book)
      return {state:request.state,changed:true}
    })
  }
  readOnce(book:string,id:string){
    return this.db.transaction(()=>{
      this.assertAgent(book)
      this.db.expire(book)
      const p=this.db.proposals(book).find(p=>p.id===id)
      check(p?.type==='note'&&p.state==='accepted','没有本次备注读取许可','forbidden')
      const result=p.targets.map(t=>({id:t.id,note:this.current(book,t).note}))
      this.db.putProposal(book,{...p,state:'used'})
      this.db.bump(book)
      return result
    })
  }
  // Development-only isolated facade. No owner actions, credentials, or raw storage access.
  simulate(book:string,action:string,input:Record<string,unknown>) {
    this.assertAgent(book)
    switch(action) {
      case 'add': return this.add(book,input as unknown as Submission,'agent')
      case 'add-many': {
        const op=input.op
        const drafts=input.drafts as Draft[]
        check(validId(op)&&op.length<90&&Array.isArray(drafts)&&drafts.length>0&&drafts.length<=20,'一次可提交 1 到 20 笔')
        const c=this.db.info(book).catalog
        for(const draft of drafts){
          check(draft?.kind==='expense'||draft?.kind==='income','模拟 Agent 只能新增收入与支出')
          cleanDraft(draft,c)
        }
        return drafts.map((draft,i)=>this.add(book,{op:op+'_'+i,draft},'agent'))
      }
      case 'request': return this.ask(book,input as unknown as Ask)
      case 'read-once': return this.readOnce(book,String(input.id))
      case 'summary':
      case 'details': {
        const f=input.filter as Filter
        const meta=this.db.info(book)
        const rows=select(rowsFor(this.db.entries(book),meta.catalog,f?.view),meta.catalog,f)
        if(action==='summary'){
          for(const [key,t] of this.summaries)if(t.expires<=this.db.now()||t.book===book&&t.revision!==meta.revision)this.summaries.delete(key)
          if(this.summaries.size>=100)this.summaries.delete(this.summaries.keys().next().value!)
          const scope=randomUUID()
          this.summaries.set(scope,{book,revision:meta.revision,filter:JSON.stringify(f),expires:this.db.now()+300000})
          return {scope,revision:meta.revision,...aggregate(rows),categories:breakdown(rows,meta.catalog)}
        }
        const proof=this.summaries.get(String(input.scope))
        check(proof&&proof.book===book&&proof.expires>this.db.now()&&proof.filter===JSON.stringify(f)&&
          proof.revision===meta.revision&&input.revision===meta.revision,'请先获取相同条件下的最新汇总','conflict')
        const offset=Number(input.offset??0)
        check(Number.isSafeInteger(offset)&&offset>=0,'查询起点无效')
        const page=rows.sort((a,b)=>b.effective.localeCompare(a.effective)||a.id.localeCompare(b.id)).slice(offset,offset+20)
        return {results:page.map(({id,version,date,title,category,cents,kind,effective})=>({id,version,date,title,category,cents,kind,effective})),more:offset+20<rows.length}
      }
      default: check(false,'模拟 Agent 没有该权限','forbidden')
    }
  }
}
