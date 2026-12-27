import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { RETAIN, check, visible } from '../shared/model.ts'
import type { Book, Catalog, Complete, History, Proposal, State } from '../shared/model.ts'
import { initialCatalog } from '../shared/catalog.ts'
import type { Receipt, Snapshot } from '../shared/archive.ts'
import { parseSnapshot, inventory } from '../shared/archive.ts'
import { examples } from './sample.ts'
import { nextGross } from './postings.ts'

export interface BookInfo extends Book {
  revision:number
  configVersion:number
  catalog:Catalog
  agent:boolean
  backup:State['backup']
  publicKey?:string
  minRevision:number
  grossCents?:number
}
type Args=SQLInputValue[]
export class Database {
  db:DatabaseSync
  now:()=>number
  constructor(file=':memory:',clock=Date.now,seed=true){
    this.now=clock
    this.db=new DatabaseSync(file)
    const schema=Number(this.db.prepare('PRAGMA user_version').get()?.user_version)
    if(schema>1){ this.db.close(); throw new Error('数据库版本较新，请使用对应版本的程序') }
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS books(book TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS items(
        book TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, date TEXT NOT NULL,
        parent TEXT, category TEXT NOT NULL, cents INTEGER NOT NULL, deleted INTEGER, data TEXT NOT NULL,
        PRIMARY KEY(book,id));
      CREATE INDEX IF NOT EXISTS time_range ON items(book,date,cents);
      CREATE INDEX IF NOT EXISTS group_range ON items(book,category,date);
      CREATE INDEX IF NOT EXISTS changes ON items(book,revision);
      CREATE INDEX IF NOT EXISTS ref ON items(book,parent);
      CREATE INDEX IF NOT EXISTS trash ON items(book,deleted);
      CREATE TABLE IF NOT EXISTS receipts(book TEXT,op TEXT,hash TEXT NOT NULL,target TEXT NOT NULL, PRIMARY KEY(book,op));
      CREATE TABLE IF NOT EXISTS history(book TEXT,id TEXT,ref TEXT,at INTEGER,data TEXT NOT NULL,PRIMARY KEY(book,id));
      CREATE INDEX IF NOT EXISTS timeline ON history(book,at);
      CREATE TABLE IF NOT EXISTS proposals(book TEXT,id TEXT,expires INTEGER,data TEXT NOT NULL,PRIMARY KEY(book,id));
      PRAGMA user_version=1;
    `)
    if(seed)this.transaction(()=>{
      if(!this.exists('demo')){
        const meta=this.create('demo','示例账本')
        meta.agent=true
        meta.catalog.defaultAccount='card'
        this.saveBook(meta)
        const rows=examples(this.now())
        this.insertMany(meta,rows)
        const e=rows.findLast(r=>r.title==='出差午饭')!
        const p:Proposal={id:randomUUID(),type:'edit',created:this.now(),expires:this.now()+7*86400000,
          targets:[{id:e.id,version:1,patch:{cents:3800}}],state:'pending',before:[visible(e)],reason:'核对出差午饭金额'}
        this.putProposal('demo',p)
      }
      if(!this.exists('blank'))this.create('blank','空白测试账本')
    })
  }
  close(){this.db.close()}
  transaction<T>(fn:()=>T):T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result=fn()
      this.db.exec('COMMIT')
      return result
    } catch(err){
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  private list<T>(query:string,...args:Args):T[] {
    return this.db.prepare(query).all(...args).map(row=>JSON.parse(String(row.data)))
  }
  private one<T>(query:string,...args:Args):T|undefined {
    const row=this.db.prepare(query).get(...args)
    if(row)return JSON.parse(String(row.data))
  }
  exists(book:string){return Boolean(this.db.prepare('SELECT 1 FROM books WHERE book=?').get(book))}
  books():Book[]{return this.list<BookInfo>('SELECT data FROM books ORDER BY rowid').map(({id,label})=>({id,label}))}
  create(id:string,label:string):BookInfo{
    const b:BookInfo={id,label,catalog:initialCatalog(),revision:1,minRevision:1,configVersion:1,agent:false,backup:{}}
    this.db.prepare('INSERT INTO books VALUES (?,?)').run(id,JSON.stringify(b))
    return b
  }
  info(book:string):BookInfo{
    const info=this.one<BookInfo>('SELECT data FROM books WHERE book=?',book)
    check(info,'找不到测试账本','session')
    return info
  }
  saveBook(info:BookInfo){
    this.db.prepare('UPDATE books SET data=? WHERE book=?').run(JSON.stringify(info),info.id)
  }
  bump(book:string,update?:(meta:BookInfo)=>void){
    const info=this.info(book)
    update?.(info)
    info.revision++
    this.saveBook(info)
    return info.revision
  }
  maybeEntry(book:string,id:string){return this.one<Complete>('SELECT data FROM items WHERE book=? AND id=?',book,id)}
  entry(book:string,id:string){
    const e=this.maybeEntry(book,id)
    check(e && (!e.deleted || e.deleted>this.now()-RETAIN),'账目不存在或已过保留期','missing')
    return e
  }
  entries(book:string,after=0){
    return this.list<Complete>('SELECT data FROM items WHERE book=? AND revision>? AND (deleted IS NULL OR deleted>?)',book,after,this.now()-RETAIN)
  }
  refunds(book:string,id:string){
    return this.list<Complete>('SELECT data FROM items WHERE book=? AND parent=? AND deleted IS NULL',book,id)
  }
  candidates(book:string,date:string,cents:number) {
    return this.list<Complete>('SELECT data FROM items WHERE book=? AND date=? AND cents=? AND deleted IS NULL',book,date,cents)
  }
  private params(book:string,revision:number,e:Complete):Args {
    return [book,e.id,revision,e.date,e.original??null,e.category,e.cents,e.deleted,JSON.stringify(e)]
  }
  private insertMany(meta:BookInfo,rows:Complete[]) {
    const insert=this.db.prepare('INSERT INTO items VALUES(?,?,?,?,?,?,?,?,?)')
    for(const e of rows) insert.run(...this.params(meta.id,meta.revision,e))
  }
  write(book:string,e:Complete,rev:number){
    // Bound the sum of absolute amounts, including non-counted rows, so any filtered subtotal remains exact.
    const meta=this.info(book)
    const old=this.maybeEntry(book,e.id)
    const gross=meta.grossCents??Number(this.db.prepare('SELECT COALESCE(SUM(cents),0) AS n FROM items WHERE book=? AND deleted IS NULL').get(book)?.n)
    meta.grossCents=nextGross(gross,old,e)
    this.saveBook(meta)
    this.db.prepare('INSERT OR REPLACE INTO items VALUES(?,?,?,?,?,?,?,?,?)').run(...this.params(book,rev,e))
  }
  receipt(book:string,op:string){
    return this.db.prepare('SELECT op,hash,target FROM receipts WHERE book=? AND op=?').get(book,op) as Receipt|undefined
  }
  remember(book:string,r:Receipt){
    this.db.prepare('INSERT INTO receipts VALUES (?,?,?,?)').run(book,r.op,r.hash,r.target)
  }
  keep(book:string,record:History){
    this.db.prepare('INSERT INTO history VALUES (?,?,?,?,?)').run(book,record.id,record.before.id,record.at,JSON.stringify(record))
  }
  history(book:string,id?:string) {
    return this.list<History>('SELECT data FROM history WHERE book=? AND at>?'+(id?' AND ref=?':'')+' ORDER BY at DESC,rowid DESC',book,this.now()-RETAIN,...(id?[id]:[]))
  }
  proposals(book:string) {
    return this.list<Proposal>('SELECT data FROM proposals WHERE book=? ORDER BY rowid DESC',book)
  }
  putProposal(book:string,p:Proposal){
    this.db.prepare('INSERT OR REPLACE INTO proposals VALUES(?,?,?,?)').run(book,p.id,p.expires,JSON.stringify(p))
  }
  expire(book:string) {
    const cutoff=this.now()-RETAIN
    const gone=this.db.prepare('DELETE FROM items WHERE book=? AND deleted IS NOT NULL AND deleted<=?').run(book,cutoff)
    this.db.prepare('DELETE FROM history WHERE book=? AND at<=?').run(book,cutoff)
    const cleared=this.db.prepare('DELETE FROM proposals WHERE book=? AND expires<=?').run(book,cutoff)
    let changed=Boolean(cleared.changes)
    for(const p of this.proposals(book)) {
      if(p.state!=='pending'&&!(p.type==='note'&&p.state==='accepted'))continue
      if(p.expires<=this.now())p.state='expired'
      else if(p.targets.some(t=>this.maybeEntry(book,t.id)?.version!==t.version))p.state='stale'
      else continue
      this.putProposal(book,p)
      changed=true
    }
    if(gone.changes||changed)this.bump(book,b=>{if(gone.changes)b.minRevision=b.revision+1})
  }
  sync(book:string,since=0):State{
    return this.transaction(()=>{
      this.expire(book)
      const {id,label,revision,configVersion,catalog,agent,backup,minRevision}=this.info(book)
      const full=!(Number.isSafeInteger(since)&&since>=minRevision&&since<=revision)
      return {book:{id,label},revision,configVersion,catalog,agent,backup,full,
        entries:this.entries(book,full?0:since).map(visible),proposals:this.proposals(book)}
    })
  }
  snapshot(book:string):Snapshot {
    return this.transaction(()=>{
      this.expire(book)
      const {revision,catalog}=this.info(book)
      const entries=this.entries(book),history=this.history(book)
      const receipts=this.db.prepare('SELECT op,hash,target FROM receipts WHERE book=?').all(book) as unknown as Receipt[]
      return {format:'bill-test',version:2,currency:'CNY',captured:this.now(),revision,catalog,entries,history,receipts,counts:inventory(entries,history,receipts)}
    })
  }
  restore(raw:Snapshot):Book {
    const snap=parseSnapshot(raw)
    return this.transaction(()=>{
      const id='copy-'+randomUUID()
      const label='恢复副本 '+String(this.books().filter(b=>b.id.startsWith('copy-')).length+1)
      const meta=this.create(id,label)
      meta.catalog=snap.catalog
      this.saveBook(meta)
      this.insertMany(meta,snap.entries)
      const put=this.db.prepare('INSERT INTO receipts VALUES (?,?,?,?)')
      for(const r of snap.receipts) put.run(id,r.op,r.hash,r.target)
      for(const h of [...snap.history].reverse())this.keep(id,h)
      this.expire(id)
      return {id,label}
    })
  }
}
