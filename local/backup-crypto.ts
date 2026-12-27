// Both endpoints use the same versioned format. Only the public half is kept
// in IndexedDB. Each encrypted file has a fresh AES key and a fresh nonce.
import { check,Issue } from '../shared/model.ts'
import { to64 } from '../shared/unlock.ts'

const utf8=new TextEncoder()
const rsa={name:'RSA-OAEP',hash:'SHA-256'}
const aes={name:'AES-GCM',length:256}
const format='mybill-backup-1',keyFormat='mybill-key-1'
export const keyLimit=16*1024,backupLimit=48*1024*1024
const clearLimit=96*1024*1024
export interface PublicPart{keyId:string;publicKey:string}
interface RecoveryKey extends PublicPart{format:typeof keyFormat;privateKey:string}
interface Envelope{format:typeof format;keyId:string;iv:string;wrapped:string;ciphertext:string}
const failKey='恢复密钥无效，请选择 MyBill 本地账本的 .key 文件'
const failCopy='副本损坏或密钥不匹配，未改动本机账本'
const tooBig='副本超出本版大小限制，未改动账本或原副本'
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('')
export const fingerprint=async(data:string)=>hex(await crypto.subtle.digest('SHA-256',utf8.encode(data)))
const idFor=async(b:ArrayBuffer)=>hex(await crypto.subtle.digest('SHA-256',b)).slice(0,24)

function decoded(s:string){
  check(typeof s==='string'&&s.length>0&&s.length%4===0,failCopy)
  const raw=atob(s),out=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i)
  check(to64(out)===s,failCopy)
  return out
}
async function publicPart(value:PublicPart){
  check(value&&typeof value.publicKey==='string'&&value.publicKey.length<1600,failKey)
  const raw=decoded(value.publicKey)
  check(await idFor(raw.buffer)===value.keyId,failKey)
  const key=await crypto.subtle.importKey('spki',raw,rsa,false,['wrapKey'])
  check((key.algorithm as RsaHashedKeyAlgorithm).modulusLength===3072,failKey)
  return key
}
export async function makeRecoveryKey(){
  const pair=await crypto.subtle.generateKey({...rsa,modulusLength:3072,publicExponent:new Uint8Array([1,0,1])},true,['wrapKey','unwrapKey'])
  const pub=await crypto.subtle.exportKey('spki',pair.publicKey)
  const key:RecoveryKey={format:keyFormat,keyId:await idFor(pub),publicKey:to64(new Uint8Array(pub)),
    privateKey:to64(new Uint8Array(await crypto.subtle.exportKey('pkcs8',pair.privateKey)))}
  return {keyId:key.keyId,text:JSON.stringify(key)}
}
async function readKey(data:string){
  try{
    check(data.length<=keyLimit,failKey)
    const parsed:RecoveryKey=JSON.parse(data)
    check(parsed?.format===keyFormat,failKey)
    const wrap=await publicPart(parsed)
    const unwrap=await crypto.subtle.importKey('pkcs8',decoded(parsed.privateKey),rsa,false,['unwrapKey'])
    const pub:PublicPart={publicKey:parsed.publicKey,keyId:parsed.keyId}
    return {wrap,unwrap,pub}
  }catch{throw new Issue(failKey)}
}
// Re-open the user-saved file before activation and prove that the two keys
// belong together by performing a full round trip on random, non-ledger data.
export async function checkRecoveryKey(data:string,expected?:string):Promise<PublicPart>{
  const {wrap,unwrap,pub}=await readKey(data)
  check(!expected||expected===pub.keyId,'请选择刚才保存的那份恢复密钥')
  try{
    const test=await crypto.subtle.generateKey(aes,true,['encrypt'])
    const wrapped=await crypto.subtle.wrapKey('raw',test,wrap,rsa)
    const recovered=await crypto.subtle.unwrapKey('raw',wrapped,unwrap,rsa,aes,false,['decrypt'])
    const params={name:aes.name,iv:crypto.getRandomValues(new Uint8Array(12))}
    const probe=crypto.getRandomValues(new Uint8Array(32))
    const result=await crypto.subtle.decrypt(params,recovered,await crypto.subtle.encrypt(params,test,probe))
    check(hex(probe.buffer)===hex(result),failKey)
    return pub
  }catch{throw new Issue(failKey)}
}
const context=(id:string)=>utf8.encode(format+'|gzip|'+id)
export async function encryptBackup(payload:unknown,pub:PublicPart):Promise<string>{
  const recipient=await publicPart(pub)
  const bytes=utf8.encode(JSON.stringify(payload))
  check(bytes.byteLength<=clearLimit,tooBig)
  const stream=new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
  const compressed=await new Response(stream).arrayBuffer()
  check(compressed.byteLength<backupLimit*3/4-1024,tooBig)
  const key=await crypto.subtle.generateKey(aes,true,['encrypt'])
  const wrapped=await crypto.subtle.wrapKey('raw',key,recipient,rsa)
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const ciphertext=await crypto.subtle.encrypt({name:aes.name,iv,additionalData:context(pub.keyId)},key,compressed)
  const box:Envelope={format,keyId:pub.keyId,iv:to64(iv),wrapped:to64(new Uint8Array(wrapped)),ciphertext:to64(new Uint8Array(ciphertext))}
  return JSON.stringify(box)
}
async function expand(raw:ArrayBuffer):Promise<unknown>{
  const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let text='',size=0
  for(;;){
    const part=await reader.read()
    if(part.done)break
    size+=part.value.byteLength
    if(size>clearLimit){await reader.cancel();throw new Issue(tooBig)}
    text+=decoder.decode(part.value,{stream:true})
  }
  return JSON.parse(text+decoder.decode())
}
export async function decryptBackup(data:string,recovery:string){
  check(data.length<=backupLimit,tooBig)
  let box:Envelope
  try{box=JSON.parse(data)}catch{throw new Issue('未读到完整的 .billbak 文件')}
  check(box?.format===format,'副本格式不支持，请选择 MyBill 0.6 本地账本副本')
  const {unwrap,pub}=await readKey(recovery)
  check(pub.keyId===box.keyId,'密钥与副本不匹配，请选择对应的 .key 文件')
  try{
    check(typeof box.iv==='string'&&box.iv.length===16&&typeof box.wrapped==='string'&&box.wrapped.length===512,failCopy)
    const key=await crypto.subtle.unwrapKey('raw',decoded(box.wrapped),unwrap,rsa,aes,false,['decrypt'])
    const raw=await crypto.subtle.decrypt({name:aes.name,iv:decoded(box.iv),additionalData:context(pub.keyId)},key,decoded(box.ciphertext))
    return {payload:await expand(raw),keyId:pub.keyId}
  }catch(e){if(e instanceof Issue)throw e;throw new Issue(failCopy)}
}
