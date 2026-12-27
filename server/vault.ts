import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { createCipheriv, createHash, createPublicKey, publicEncrypt, randomBytes, constants } from 'node:crypto'
import type { Envelope, Snapshot } from '../shared/archive.ts'
import { check, today, validId } from '../shared/model.ts'
import type { Database } from './database.ts'

function publicInfo(encoded:string){
  check(typeof encoded==='string'&&encoded.length<1600,'测试公钥无效')
  const bytes=Buffer.from(encoded,'base64')
  const key=createPublicKey({key:bytes,format:'der',type:'spki'})
  check(key.asymmetricKeyType==='rsa' && key.asymmetricKeyDetails?.modulusLength===3072,'测试公钥格式不兼容')
  const keyId=createHash('sha256').update(bytes).digest('hex').slice(0,24)
  return {key,keyId}
}
export function seal(s:Snapshot,encoded:string):Envelope {
  const {key,keyId}=publicInfo(encoded)
  const format='bill-box-1'
  const aesKey=randomBytes(32),iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',aesKey,iv)
  cipher.setAAD(Buffer.from(format+'|'+keyId))
  const wrapped=publicEncrypt({key,oaepHash:'sha256',padding:constants.RSA_PKCS1_OAEP_PADDING},aesKey)
  const body=Buffer.concat([cipher.update(JSON.stringify(s),'utf8'),cipher.final(),cipher.getAuthTag()])
  aesKey.fill(0)
  return {format,keyId,wrapped:wrapped.toString('base64'),iv:iv.toString('base64'),ciphertext:body.toString('base64')}
}
export function retention(dates:string[]){
  const sorted=[...new Set(dates)].sort().reverse()
  const months=new Set<string>(),keep=new Set(sorted.slice(0,30))
  for(const date of sorted){
    const month=date.slice(0,7)
    if(!months.has(month)&&months.size<12){months.add(month);keep.add(date)}
  }
  return keep
}
export class Vault {
  db:Database
  root:string
  writePart=(file:string,buffer:Buffer)=>writeFileSync(file,buffer,{mode:0o600,flag:'wx'})
  constructor(db:Database,root:string){
    this.db=db
    this.root=root
  }
  directory(book:string){
    check(validId(book),'账本编号无效')
    return join(this.root,book)
  }
  setup(book:string, publicKey:string){
    const {keyId}=publicInfo(publicKey)
    this.db.bump(book,b=>{
      check(!b.publicKey||b.publicKey===publicKey,'已设置测试密钥，请先停用旧密钥')
      b.publicKey=publicKey
      b.backup={keyId}
    })
    return {keyId}
  }
  disable(book:string){
    this.db.bump(book,b=>{ delete b.publicKey; b.backup={} })
    return {ok:true}
  }
  export(book:string){
    const info=this.db.info(book)
    check(info.publicKey,'请先设置本地恢复密钥')
    const snap=this.db.snapshot(book)
    return {envelope:seal(snap,info.publicKey),at:snap.captured,revision:snap.revision}
  }
  list(book:string) {
    const dir=this.directory(book)
    if(!existsSync(dir))return []
    return readdirSync(dir).filter(n=>/^\d{4}-\d{2}-\d{2}\.billbak$/.test(n)).sort().reverse().map(n=>n.slice(0,10))
  }
  download(book:string,date:string){
    check(this.list(book).includes(date),'找不到指定的测试副本')
    return JSON.parse(readFileSync(join(this.directory(book),date+'.billbak'),'utf8')) as Envelope
  }
  // Local test clock only. There is no remote storage or background scheduler.
  tick(book:string,force=false) {
    const b=this.db.info(book)
    const day=today(b.catalog.timeZone,this.db.now())
    if(!b.publicKey||(!force&&((b.backup.last&&today(b.catalog.timeZone,b.backup.last)===day)||b.backup.error)))return false
    try {
      const dir=this.directory(book)
      const {envelope,at,revision}=this.export(book)
      mkdirSync(dir,{recursive:true})
      const dest=join(dir,day+'.billbak')
      const tmp=dest+'.'+randomBytes(6).toString('hex')+'.part'
      const buffer=Buffer.from(JSON.stringify(envelope))
      this.writePart(tmp,buffer)
      check(readFileSync(tmp).equals(buffer),'写入校验失败')
      renameSync(tmp,dest)
      this.db.bump(book,b=>{ b.backup={keyId:envelope.keyId,version:revision,last:at} })
      const dates=this.list(book),keep=retention(dates)
      for (const date of dates)if(!keep.has(date))unlinkSync(join(dir,date+'.billbak'))
      return true
    }catch{
      this.db.bump(book,b=>{b.backup.error='本机副本保存失败，检查磁盘后重试'})
      if(force)check(false,'未完成本机副本，请检查磁盘后重试')
      return false
    }
  }
}
