import { check } from '../shared/model.ts'
import { privateIP } from './protocol.ts'

export const inviteLifetime=600_000
export interface Invite {host:string;expires:number;token:string;direct?:true}
export interface Download {url:string;lease:string;expires:number;version:string;size:number;sha256:string}
const validToken=(s:string)=>/^[A-F0-9]{32}$/.test(s)

// Opaque local text, never an executable URI. The invitation token is distinct
// from the long-lived credential. No ledger, notes, or device ID are encoded.
export function encodeInvite({host,expires,token,direct}:Invite){
  check(privateIP(host)&&validToken(token)&&Number.isSafeInteger(expires),'无法生成配对二维码')
  return ['MYBILL',direct?'D1':'1',host,expires,token].join(':')
}
export function decodeInvite(text:string,now=Date.now()):Invite{
  check(typeof text==='string'&&text.length<160,'请扫描电脑 MyBill 中的配对二维码')
  if(/^WIFI:/i.test(text))throw Error('这是 Wi-Fi 码，请改扫 MyBill 的配对二维码。')
  if(/^https?:\/\//i.test(text))throw Error('请改扫配对码。在电脑上点「已安装，显示配对码」。')
  const match=/^MYBILL:(?:1|D1):([0-9.]{7,15}):(\d{13}):([0-9A-F]{32})$/.exec(text)
  check(match&&privateIP(match[1]),'请扫描电脑 MyBill 中的配对二维码')
  const [,host,time,token]=match
  const expires=Number(time)
  check(expires>now,'配对二维码已过期，请在电脑上重新开启接收')
  check(expires<=now+inviteLifetime+120_000,'请检查两端时间设置后重新扫码')
  return text.startsWith('MYBILL:D1:')?{host,expires,token,direct:true}:{host,expires,token}
}
