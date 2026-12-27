import { check } from '../shared/model.ts'
import { validBox } from './protocol.ts'

const encoder=new TextEncoder()
const maxClear=96*1024*1024
export function newSecret(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase()
}
export function normalize(s:string){
  const key=s.toUpperCase().replace(/[-\s]/g,'')
  check(/^[0-9A-F]{32}$/.test(key),'请输入电脑显示的 32 位配对码')
  return key
}
export const display=(key:string)=>normalize(key).match(/.{4}/g)!.join('-')
async function keyFrom(code:string){
  const bytes=Uint8Array.from(normalize(code).match(/../g)!,v=>parseInt(v,16))
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
}
const label=(request:string,direction:'phone'|'computer')=>encoder.encode('MyBill-test-1/'+request+'/'+direction)
function toBase64(data:Uint8Array){
  let binary=''
  for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384))
  return btoa(binary)
}
async function pack(v:unknown){
  const bytes=encoder.encode(JSON.stringify(v))
  check(bytes.length<=maxClear,'本次账目过多，已停止传输，本机账目保持不变')
  const deflate=bytes.length>=16384&&typeof CompressionStream==='function'
  const content=deflate?new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()):bytes
  const result=new Uint8Array(1+content.length)
  result[0]=deflate?1:0
  result.set(content,1)
  return result
}
async function unpack(data:ArrayBuffer){
  const bytes=new Uint8Array(data)
  check(bytes[0]===0||bytes[0]===1,'不支持的传输格式')
  if(!bytes[0])return JSON.parse(new TextDecoder().decode(bytes.subarray(1)))
  const reader=new Blob([bytes.subarray(1)]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder=new TextDecoder()
  let size=0,text=''
  for(;;){
    const result=await reader.read()
    if(result.done)break
    size+=result.value.length
    if(size>maxClear){await reader.cancel();throw Error('同步内容过大')}
    text+=decoder.decode(result.value,{stream:true})
  }
  return JSON.parse(text+decoder.decode())
}

// The pairing material stays on both devices. Each envelope is bound to a
// one-use receiver challenge and its direction. The relay sees only ciphertext.
export async function seal(secret:string,challenge:string,dir:'phone'|'computer',v:unknown){
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:label(challenge,dir)},await keyFrom(secret),await pack(v))
  const bytes=new Uint8Array(12+ciphertext.byteLength)
  bytes.set(iv)
  bytes.set(new Uint8Array(ciphertext),12)
  const result=toBase64(bytes)
  check(validBox(result),'本次变更超过传输上限，尚未发送')
  return result
}
export async function unseal<T>(secret:string,challenge:string,dir:'phone'|'computer',text:string):Promise<T>{
  check(validBox(text),'未收到完整的同步响应')
  try{
    const data=Uint8Array.from(atob(text),c=>c.charCodeAt(0))
    const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12),additionalData:label(challenge,dir)},await keyFrom(secret),data.slice(12))
    return await unpack(decoded) as T
  }catch{throw Error('验证未通过，请检查配对码和设备')}
}
