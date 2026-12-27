export const PORT=45843
export const MAX_FRAME=16*1024*1024
export const validBox=(s:unknown):s is string=>typeof s==='string'&&s.length>=40&&s.length<=MAX_FRAME&&/^[A-Za-z0-9+/]+=*$/.test(s)
export function privateIP(address:unknown):address is string{
  if(typeof address!=='string'||!/^\d{1,3}(\.\d{1,3}){3}$/.test(address))return false
  const parts=address.split('.')
  if(parts.some(n=>String(Number(n))!==n||Number(n)>255))return false
  const [a,b]=parts.map(Number)
  return a===10||a===172&&b>=16&&b<=31||a===192&&b===168
}
