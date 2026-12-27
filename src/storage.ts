import type { Book, Catalog, Pending } from '../shared/model.ts'
import { Issue } from '../shared/model.ts'
export type Prep = { book: Book; catalog:Catalog; configVersion:number; updated:number }
let openDb:Promise<IDBDatabase>|undefined
function connect(){
  if(!openDb)openDb=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('qinghe-test',2)
    req.onupgradeneeded=e=>{
      if(e.oldVersion===0) {
        req.result.createObjectStore('prep')
        req.result.createObjectStore('queue',{keyPath:['book','id']}).createIndex('byBook','book')
      }else if(e.oldVersion===1){
        // Preserve the submission key even if the browser closed before a receipt arrived.
        const iterator=req.transaction!.objectStore('queue').openCursor()
        iterator.onsuccess=()=>{
          const cursor=iterator.result
          if(!cursor)return
          const p=cursor.value
          cursor.update({...p,format:2,status:p.status??'queued'})
          cursor.continue()
        }
      }
    }
    req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();openDb=undefined};resolve(req.result)}
    req.onerror=()=>reject(req.error)
    req.onblocked=()=>reject(new Error('请关闭旧版页面后重试'))
  })
  return openDb
}
async function run<T>(store:string,mode:IDBTransactionMode,make:(os:IDBObjectStore)=>IDBRequest<T>) {
  try{
    const db=await connect()
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(store,mode)
      const result=make(tx.objectStore(store))
      tx.oncomplete=()=>resolve(result.result)
      tx.onabort=tx.onerror=()=>reject(tx.error)
    })
  }catch{
    openDb=undefined
    throw new Issue('本机存储不可用，请检查剩余空间和浏览器权限','storage')
  }
}
export const readPrep=(book:string):Promise<Prep|undefined>=>run('prep','readonly',s=>s.get(book))
export const storePrep=(value:Prep)=>run('prep','readwrite',s=>s.put(value,value.book.id))
export const pendingFor=async(book:string)=>{
  const pending:Pending[]=await run('queue','readonly',s=>s.index('byBook').getAll(book))
  return pending.sort((a,b)=>a.at-b.at)
}
export const savePending=(p:Pending)=>run('queue','readwrite',s=>s.put({...p,format:2}))
export const clearPending=(p:Pending)=>run('queue','readwrite',s=>s.delete([p.book,p.id]))
