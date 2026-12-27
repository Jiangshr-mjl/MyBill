import { check,Issue } from '../shared/model.ts'
import { createReplica,expire,known } from './ledger.ts'
import type { Replica,Seen } from './ledger.ts'

export interface Pair {
  peer:string
  secret:string
  host:string
  last?:number
  acknowledged?:Seen
  resume?:boolean
  directHost?:string
  viaDirect?:boolean
  manualDirect?:boolean
}
export interface Profile {book:Replica;link?:Pair}
const store='single'
const key='device'
let connection:Promise<IDBDatabase>|undefined
function db(){
  if(!connection)connection=new Promise((resolve,reject)=>{
    const r=indexedDB.open('mybill-offline-v1',1)
    r.onupgradeneeded=()=>r.result.createObjectStore(store)
    r.onsuccess=()=>{
      r.result.onversionchange=()=>{r.result.close();connection=undefined}
      r.result.onclose=()=>{connection=undefined}
      resolve(r.result)
    }
    r.onerror=()=>reject(r.error)
    r.onblocked=()=>reject(Error('请先关闭旧版页面'))
  })
  return connection
}
export const unsent=(p:Profile)=>{
  const since=p.link?.acknowledged??{}
  let n=p.book.settings&&!known(since,p.book.settings)?1:0
  for(const r of p.book.rows.values())if(!known(since,r.stamp))n++
  return n
}
const storageError=()=>new Issue('未能读写本机账本，请检查设备空间和站点存储权限。请勿清除数据。','storage')

// Each callback is synchronous. IndexedDB serializes changes across tabs.
// A receipt is exposed to the UI only when the entire transaction completes.
export async function access<T>(fn:(p:Profile)=>T,write=false):Promise<T>{
  const active=await db().catch(()=>{connection=undefined;throw storageError()})
  return new Promise<T>((resolve,reject)=>{
    let tx:IDBTransaction
    try{tx=active.transaction(store,'readwrite',{durability:'strict'})}
    catch{reject(storageError());return}
    const os=tx.objectStore(store)
    const req=os.get(key)
    let failure:unknown,answer:T
    req.onsuccess=()=>{
      try{
        const starting=req.result===undefined
        const profile:Profile=starting?{book:createReplica()}:req.result
        check(profile.book?.format==='mybill-local-1'&&profile.book.rows instanceof Map&&profile.book.receipts instanceof Map,
          '本机账本版本不兼容，请保留原设备数据','storage')
        const cleaned=expire(profile.book,Date.now())
        answer=fn(profile)
        if(answer instanceof Promise)throw Error('本机事务不可包含网络等待')
        if(write||starting||cleaned)os.put(profile,key)
      }catch(e){
        failure=e
        // A write failure may already have aborted the transaction.
        try{tx.abort()}catch{reject(failure)}
      }
    }
    tx.onabort=()=>reject(failure??storageError())
    tx.oncomplete=()=>resolve(answer)
  })
}
export const readLocal=()=>access(p=>p)
export const saveLocal=<T>(fn:(p:Profile)=>T)=>access(fn,true)
export async function disconnect(){
  await saveLocal(p=>{delete p.link})
}

// A separate record keeps directory handles and public-key settings out of
// the ledger, the synchronization process and the encrypted file itself.
export async function vaultRecord<T extends {generation:string}>(change?:(prior:T|undefined)=>T|undefined){
  const active=await db().catch(()=>{connection=undefined;throw storageError()})
  return new Promise<T|undefined>((resolve,reject)=>{
    const tx=active.transaction(store,change?'readwrite':'readonly',{durability:'strict'})
    const os=tx.objectStore(store),id='backup-config-v1'
    const req=os.get(id)
    let value:T|undefined,failure:unknown
    req.onsuccess=()=>{
      try{
        value=req.result
        if(change){
          value=change(value)
          if(value)os.put(value,id)
          else os.delete(id)
        }
      }catch(e){failure=e;try{tx.abort()}catch{reject(e)}}
    }
    tx.onabort=()=>reject(failure??storageError())
    tx.oncomplete=()=>resolve(value)
  })
}
