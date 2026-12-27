import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { check, Issue, DAY, validId } from '../shared/model.ts'
import { Database } from './database.ts'
import { Ledger } from './ledger.ts'
import { Vault } from './vault.ts'

const MIME:Record<string,string>={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.webmanifest':'application/manifest+json'}
interface Session {book:string; expires:number}
export function startLocal(port:number,home='.local',front='dist',clock=Date.now) {
  mkdirSync(home,{recursive:true})
  const db=new Database(join(home,'test.sqlite'),clock)
  const ledger=new Ledger(db),vault=new Vault(db,join(home,'test-vault'))
  const sessions=new Map<string,Session>()
  const server=createServer(async(req,res)=>{
    const bound=server.address()
    const host=req.headers.host
    if(!bound||typeof bound==='string'||!(host==='127.0.0.1:'+bound.port||host==='localhost:'+bound.port)){
      res.writeHead(403);res.end();return
    }
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    const url=(req.url??'').split('?')[0]
    if(!url.startsWith('/api/')){
      try {
        const file=url==='/'?'index.html':url.slice(1)
        const mime=MIME[extname(file)]
        if(req.method!=='GET'&&req.method!=='HEAD'||!mime||!/^([A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(file)||file.includes('..'))throw new Error()
        const bytes=readFileSync(join(front,file))
        res.writeHead(200,{'Content-Type':mime,'Cache-Control':file.startsWith('assets/')?'public,max-age=31536000,immutable':'no-cache'})
        res.end(req.method==='HEAD'?undefined:bytes)
      }catch{res.writeHead(404);res.end('Not found')}
      return
    }
    res.setHeader('Content-Type','application/json; charset=utf-8')
    res.setHeader('Cache-Control','no-store')
    try{
      check(req.method==='POST' && req.headers['x-bill-local']==='simulation' && req.headers['content-type']?.startsWith('application/json')&&
        (!req.headers.origin||req.headers.origin==='http://'+host),'只允许本机开发页面请求','forbidden')
      const body=await jsonBody(req,url==='/api/restore'?120*1024*1024:1024*1024)
      const name='bill_session_'+bound.port
      const token=req.headers.cookie?.split(';').map(c=>c.trim()).find(c=>c.startsWith(name+'='))?.slice(name.length+1)??''
      const action=url.slice(5)
      const result=()=>{
        if(action==='books') return db.books()
        if(action==='login'){
          check(validId(body.book)&&db.exists(body.book),'找不到该模拟用户')
          const id=randomUUID()
          sessions.delete(token)
          for(const [sid,info] of sessions)if(info.expires<=clock())sessions.delete(sid)
          sessions.set(id,{book:body.book,expires:clock()+DAY*7})
          res.setHeader('Set-Cookie',name+'='+id+'; HttpOnly; SameSite=Strict; Max-Age=604800; Path=/api/')
          return {ok:true}
        }
        if(action==='logout'){
          sessions.delete(token)
          res.setHeader('Set-Cookie',name+'=; HttpOnly; SameSite=Strict; Max-Age=0; Path=/api/')
          return {ok:true}
        }
        const session=sessions.get(token)
        check(session&&session.expires>clock()&&session.book===req.headers['x-bill-book'],'会话已过期，请重新进入原账本','session')
        const book=session.book
        switch(action){
          case 'sync': {
            vault.tick(book)
            const s=db.sync(book,body.since)
            return body.since===s.revision?{unchanged:true}:s
          }
          case 'entry': check(validId(body.id),'记录编号无效'); return db.entry(book,body.id)
          case 'history': return db.history(book,body.id)
          case 'add': return ledger.add(book,body)
          case 'edit': return ledger.edit(book,body.target,body.draft)
          case 'delete': return ledger.remove(book,body.target)
          case 'undo': return ledger.undo(book,body.target,body.historyId)
          case 'catalog': return ledger.configure(book,body.version,body.catalog)
          case 'agent-mode': return ledger.toggleSimulator(book,body.on)
          case 'simulate': return ledger.simulate(book,body.action,body.input)
          case 'decide': return ledger.decide(book,body.id,body.approve)
          case 'vault-setup': return vault.setup(book,body.publicKey)
          case 'vault-stop': return vault.disable(book)
          case 'vault-export': return vault.export(book)
          case 'vault-run': check(vault.tick(book,true),'请先设置测试公钥');return {ok:true}
          case 'vault-list': return vault.list(book)
          case 'vault-download': return vault.download(book,body.date)
          case 'restore': return db.restore(body.snapshot)
          default: throw new Issue('未知请求')
        }
      }
      json(res,result())
    }catch(e){
      if(e instanceof Issue){
        res.statusCode=e.code==='session'?401:e.code==='forbidden'?403:e.code==='conflict'?409:400
        json(res,{code:e.code,error:e.message})
      }else{
        res.statusCode=500
        json(res,{code:'server',error:'本机服务未完成操作，请检查输入或稍后重试'})
      }
    }
  })
  server.once('close',()=>db.close())
  server.listen(port,'127.0.0.1')
  return {server,db,ledger,vault,sessions}
}
function json(res:ServerResponse,result:unknown) {res.end(JSON.stringify(result))}
async function jsonBody(req:IncomingMessage,limit:number) {
  let length=0
  const buffers:Buffer[]=[]
  for await (const buf of req) {
    length+=buf.length
    check(length<=limit,'请求内容过大')
    buffers.push(buf)
  }
  try{
    const value=JSON.parse(Buffer.concat(buffers).toString())
    if(value&&typeof value==='object'&&!Array.isArray(value))return value
  }catch{ /* Display the same message for all invalid input. */ }
  throw new Issue('请检查提交内容')
}
