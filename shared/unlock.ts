import { parseSnapshot } from './archive.ts'
import type { Envelope } from './archive.ts'
import { check } from './model.ts'
export interface LocalKey { purpose:'bill-local-test'; keyId:string; privateKey:string }
export function to64(bytes:Uint8Array) {
  let str=''
  for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(str)
}
function decode(encoded:string) {
  const str=atob(encoded),bytes=new Uint8Array(str.length)
  for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i)
  return bytes
}
export async function generateTestKey() {
  const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:3072,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['wrapKey','unwrapKey'])
  const pub=await crypto.subtle.exportKey('spki',pair.publicKey)
  const keyId=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pub))).map(v=>v.toString(16).padStart(2,'0')).join('').slice(0,24)
  const secret:LocalKey={purpose:'bill-local-test',keyId,privateKey:to64(new Uint8Array(await crypto.subtle.exportKey('pkcs8',pair.privateKey)))}
  return {publicKey:to64(new Uint8Array(pub)),secret}
}
export async function unlock(envelope:Envelope,key:LocalKey){
  check(envelope?.format==='bill-box-1','无法识别副本格式')
  check(key?.purpose==='bill-local-test'&&key.keyId===envelope.keyId,'恢复密钥与副本不匹配')
  let raw:ArrayBuffer
  try{
    const privateKey=await crypto.subtle.importKey('pkcs8',decode(key.privateKey),{name:'RSA-OAEP',hash:'SHA-256'},false,['unwrapKey'])
    const sessionKey=await crypto.subtle.unwrapKey('raw',decode(envelope.wrapped),privateKey,{name:'RSA-OAEP'},{name:'AES-GCM'},false,['decrypt'])
    raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(envelope.iv),additionalData:new TextEncoder().encode(envelope.format+'|'+envelope.keyId)},sessionKey,decode(envelope.ciphertext))
  }catch{throw new Error('解密失败，密钥错误或文件已损坏')}
  return parseSnapshot(JSON.parse(new TextDecoder().decode(raw)))
}
