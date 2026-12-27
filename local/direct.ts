import { check } from '../shared/model.ts'

export interface Radio {ssid:string;password:string}
export const directLimit=600_000
export const directLifetimeText='最长 10 分钟'
export function validRadio(data:Radio){
  return !!data&&typeof data.ssid==='string'&&/^DIRECT-MB-MyBill-[0-9A-F]{8}$/.test(data.ssid)&&
    typeof data.password==='string'&&/^[A-F0-9]{24}$/.test(data.password)
}

// The system only receives the Wi-Fi credentials. The temporary network for
// a first invitation is replaced by the paired network on the next session.
// Neither password is the ledger key. No network list or hardware ID is used.
export async function radioFor(secret:string,first:boolean):Promise<Radio>{
  check(/^[0-9A-F]{32}$/.test(secret),'请重新配对电脑')
  const ascii=new TextEncoder()
  const source=await crypto.subtle.importKey('raw',ascii.encode(secret),'HKDF',false,['deriveBits'])
  const material=await crypto.subtle.deriveBits({
    name:'HKDF',hash:'SHA-256',salt:ascii.encode('MyBill/WiFiDirect/v1'),
    info:ascii.encode(first?'invitation':'paired')
  },source,128)
  const value=Array.from(new Uint8Array(material),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase()
  return {ssid:'DIRECT-MB-MyBill-'+value.slice(0,8),password:value.slice(8)}
}
