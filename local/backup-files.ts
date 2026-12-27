import { check,Issue,isDate } from '../shared/model.ts'
import { keyLimit,backupLimit,fingerprint } from './backup-crypto.ts'

type FileKind='key'|'backup'
type Action='readKey'|'readBackup'|'writeKey'|'export'|'choose'|'write'|'load'|'remove'|'release'
interface NativeFiles{
  start(id:string,action:Action,args:string,length:number):boolean
  append(id:string,chunk:string):boolean
  execute(id:string):void
  take(id:string,position:number):string
  finish(id:string):void
}
interface Directory extends FileSystemDirectoryHandle{
  queryPermission(options:{mode:'readwrite'}):Promise<PermissionState>
  requestPermission(options:{mode:'readwrite'}):Promise<PermissionState>
}
declare global{
  interface Window{
    MyBillFiles?:NativeFiles
    myBillFileResult?:(id:string,status:string,data:string)=>void
    showDirectoryPicker?:(opt:{mode:'readwrite';id:string})=>Promise<Directory>
    showSaveFilePicker?:(opt:{suggestedName:string;id:string})=>Promise<FileSystemFileHandle>
  }
}
export type Folder={kind:'web';label:string;handle:Directory}|{kind:'android';label:string;token:string}
export type Saved={day:string;name:string;sha:string;at:number;revision:number;size:number}
const unavailable='当前系统无法访问文件，请更新 MyBill 或浏览器后重试'
const verifyError='文件写入校验失败，已保留上次成功的备份'
const permission='请重新授权备份文件夹，或选择新的本地文件夹'
const missing='未找到完整副本，请检查文件是否移动或损坏'
const failed='文件读写失败，请检查文件夹、剩余空间和授权'
const reasons:Record<string,string>={permission,missing,failed,verify:verifyError,busy:'请先完成上次文件操作',
  large:'文件过大或文件类型有误',local:'请选择本机存储中的专用文件夹或文件',exists:'请另存为新文件，原文件已保留',
  separate:'请将恢复密钥与副本保存在不同位置'}
const block=48*1024
export const cancelled=()=>new Issue('已取消选择，原数据不变','cancel')
export function fileProblem(e:unknown){
  if(e instanceof Issue)return e
  const name=e instanceof Error?e.name:''
  return name==='AbortError'?cancelled():new Issue(name==='NotAllowedError'||name==='SecurityError'?permission:
    name==='NotFoundError'?missing:name==='QuotaExceededError'?'空间不足，备份未完成':failed)
}
// Native calls use opaque random handles, never filenames obtained from a
// restore payload. Only ASCII armored key files and ciphertext cross the bridge.
function native(action:Action,args:Record<string,string>={},text=''){
  const files=window.MyBillFiles
  check(files,unavailable)
  check(!window.myBillFileResult,reasons.busy)
  const id=crypto.randomUUID()
  return new Promise<string>((resolve,reject)=>{
    const clear=()=>{
      clearTimeout(timer)
      delete window.myBillFileResult
      try{files.finish(id)}catch{ /* the native activity can be gone */ }
    }
    const timer=setTimeout(()=>{clear();reject(new Issue('文件操作超时，请重试'))},300000)
    window.myBillFileResult=(token,status,data)=>{
      if(token!==id)return
      try{
        if(status==='cancel')throw cancelled()
        check(status==='ok',reasons[status]??failed)
        if(action==='readKey'||action==='readBackup'||action==='load'){
          const size=Number(data)
          check(Number.isInteger(size)&&size>0&&size<=(action==='readKey'?keyLimit:backupLimit),reasons.large)
          const parts:string[]=[]
          for(let i=0;i<size;i+=block){
            const piece=files.take(id,i)
            check(piece&&piece.length===Math.min(size-i,block),missing)
            parts.push(piece)
          }
          resolve(parts.join(''))
        }else resolve(data)
      }catch(e){reject(fileProblem(e))}finally{clear()}
    }
    try{
      check(files.start(id,action,JSON.stringify(args),text.length),reasons.busy)
      for(let i=0;i<text.length;i+=block)check(files.append(id,text.slice(i,i+block)),failed)
      files.execute(id)
    }catch(e){clear();reject(fileProblem(e))}
  })
}
function checkSaved(s:Saved){
  check(isDate(s.day)&&s.name.startsWith('MyBill-'+s.day+'-')&&/^MyBill-\d{4}-\d\d-\d\d-[a-f0-9]{32}\.billbak$/.test(s.name)
    &&/^[0-9a-f]{64}$/.test(s.sha)&&Number.isSafeInteger(s.size)&&s.size>0&&s.size<=backupLimit,missing)
}
async function read(file:File,limit:number){
  check(file.size>0&&file.size<=limit,reasons.large)
  return file.text()
}
export async function pickFile(kind:FileKind,phone:boolean){
  if(phone)return native(kind==='key'?'readKey':'readBackup')
  const file=await new Promise<File>((resolve,reject)=>{
    const input=document.createElement('input')
    input.type='file'
    // Android documents providers may append .bin to application/octet-stream.
    // The validated format and matching key decide whether this is a backup.
    input.accept=kind==='key'?'.key,.bin':'.billbak,.bin'
    input.onchange=()=>input.files?.[0]?resolve(input.files[0]):reject(cancelled())
    input.oncancel=()=>reject(cancelled())
    input.click()
  })
  try{return await read(file,kind==='key'?keyLimit:backupLimit)}catch(e){throw fileProblem(e)}
}
async function writeVerified(file:FileSystemFileHandle,value:string){
  check((await file.getFile()).size===0,'请选择新文件，已有文件不会被覆盖')
  const output=await file.createWritable()
  try{await output.write(value);await output.close()}
  catch(e){await output.abort().catch(()=>{});throw e}
  const written=await file.getFile()
  check(written.size===value.length&&await written.text()===value,verifyError)
}
// Request the desktop save picker synchronously during the button click.
// Android opens its own system picker after the content has been prepared.
export async function saveAs(kind:FileKind,name:string,make:()=>Promise<string>,phone:boolean,folder?:Folder){
  try{
    if(phone){
      const value=await make()
      const sha=await native(kind==='key'?'writeKey':'export',{name},value)
      check(sha===await fingerprint(value),verifyError)
      return
    }
    check(window.showSaveFilePicker,unavailable)
    const file=await window.showSaveFilePicker({suggestedName:name,id:kind==='key'?'mybill-keys':'mybill-export'})
    if(kind==='key'&&folder?.kind==='web')check((await folder.handle.resolve(file))===null,reasons.separate)
    await writeVerified(file,await make())
  }catch(e){throw fileProblem(e)}
}
export async function pickFolder(phone:boolean,keyId:string):Promise<Folder>{
  try{
    if(phone){
      const {token,label}=JSON.parse(await native('choose'))
      check(typeof token==='string'&&/^[0-9a-f-]{36}$/.test(token)&&typeof label==='string',permission)
      return {kind:'android',token,label}
    }
    check(window.showDirectoryPicker,'请使用较新版本的 Edge 或 Chrome 选择备份文件夹')
    const handle=await window.showDirectoryPicker({mode:'readwrite',id:'mybill-daily'})
    check(await handle.queryPermission({mode:'readwrite'})==='granted',permission)
    // Reject the default key filename if the user chooses the same directory.
    // Do not enumerate files or read anything from the key.
    check(/^[a-f0-9]{24}$/.test(keyId),'请重新验证密钥')
    try{
      await handle.getFileHandle('MyBill-Recovery-'+keyId+'.key')
      throw new Issue(reasons.separate)
    }catch(e){if(!(e instanceof DOMException&&e.name==='NotFoundError'))throw e}
    return {kind:'web',handle,label:handle.name}
  }catch(e){throw fileProblem(e)}
}
export async function releaseFolder(f:Folder){
  if(f.kind==='android')await native('release',{token:f.token})
}
export async function allowFolder(f:Folder){
  try{
    if(f.kind==='web')check(await f.handle.requestPermission({mode:'readwrite'})==='granted',permission)
  }catch(e){throw fileProblem(e)}
}
async function allowed(folder:Extract<Folder,{kind:'web'}>){
  check(await folder.handle.queryPermission({mode:'readwrite'})==='granted',permission)
  return folder.handle
}
export async function writeCopy(f:Folder,s:Saved,value:string){
  checkSaved(s)
  try{
    if(f.kind==='android'){
      const sha=await native('write',{token:f.token,name:s.name},value)
      check(sha===s.sha,verifyError)
    }else{
      const dir=await allowed(f)
      try{await dir.getFileHandle(s.name);throw new Issue('文件名已存在，请重试')}
      catch(e){if(!(e instanceof DOMException&&e.name==='NotFoundError'))throw e}
      await writeVerified(await dir.getFileHandle(s.name,{create:true}),value)
    }
  }catch(e){throw fileProblem(e)}
}
export async function readCopy(f:Folder,s:Saved){
  checkSaved(s)
  try{
    const data=f.kind==='android'?await native('load',{token:f.token,name:s.name}):
      await read(await (await (await allowed(f)).getFileHandle(s.name)).getFile(),backupLimit)
    check(data.length===s.size&&await fingerprint(data)===s.sha,missing)
    return data
  }catch(e){throw fileProblem(e)}
}
// The retention job is limited to previously verified automatic files from
// this folder. A renamed, replaced or edited file is left untouched.
export async function retireCopy(f:Folder,s:Saved){
  checkSaved(s)
  if(f.kind==='android')await native('remove',{token:f.token,name:s.name,sha:s.sha})
  else{
    await readCopy(f,s)
    await f.handle.removeEntry(s.name)
  }
}
