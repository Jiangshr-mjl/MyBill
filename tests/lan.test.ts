import { strict as assert } from 'node:assert'
import test from 'node:test'
import { startDevice } from '../server/local-device.ts'
import { sameNetwork } from '../server/bridge.ts'
import { privateIP } from '../local/protocol.ts'
import { newSecret,seal,unseal } from '../local/boxes.ts'
import { contact } from '../local/transport.ts'

test('同步只接收规范的局域网 IPv4，同一子网检查不接受其他网段',()=>{
  for(const address of ['10.0.0.3','172.16.1.20','172.31.255.20','192.168.8.1'])assert.ok(privateIP(address))
  for(const address of ['127.0.0.1','localhost','0.0.0.0','::1','192.168.001.4','10.1.2.999','10.0.1.3:90','172.15.0.1','172.32.2.2','example.invalid'])assert.ok(!privateIP(address))
  assert.ok(sameNetwork('192.168.1.6','192.168.1.1','255.255.255.0'))
  assert.ok(!sameNetwork('192.168.1.6','192.168.2.1','255.255.255.0'))
  assert.ok(!sameNetwork('10.1.1.1','10.2.2.2','0.0.0.0'))
})

test('交换内容与此次请求和方向对应，凭据不符或内容破损时整包拒绝，压缩大批量可读回',async()=>{
  const secret=newSecret(),challenge=crypto.randomUUID()
  const data={rows:Array.from({length:2000},(_,n)=>({id:crypto.randomUUID(),cents:n+1,note:'虚构字段-'+n}))}
  const msg=await seal(secret,challenge,'phone',data)
  assert.doesNotMatch(msg,/虚构字段/)
  assert.deepEqual(await unseal(secret,challenge,'phone',msg),data)
  await assert.rejects(unseal(newSecret(),challenge,'phone',msg))
  await assert.rejects(unseal(secret,crypto.randomUUID(),'phone',msg))
  await assert.rejects(unseal(secret,challenge,'computer',msg))
  await assert.rejects(unseal(secret,challenge,'phone',msg.slice(0,55)+(msg[55]==='a'?'b':'a')+msg.slice(56)))
  let calls=0
  await assert.rejects(contact('example.invalid',secret,{action:'pull',from:crypto.randomUUID(),seen:{}},async()=>{calls++;return ''}))
  assert.equal(calls,0)
})

test('接收开关、同源控制、一次性请求、原网页和账本文件隔离、关停后无残留监听',async()=>{
  const env=await startDevice(0,{test:true})
  try{
    const origin=env.url
    assert.equal(env.mailbox.port,0)
    assert.equal((await fetch(origin+'/.local/test.sqlite')).status,404)
    assert.equal((await fetch(origin+'/server/local-start.ts')).status,404)
    assert.equal((await fetch(origin+'/api/entry',{method:'POST'})).status,405)
    const post=(op:string,body:unknown={},provided=origin)=>fetch(origin+'/link/'+op,{method:'POST',headers:{
      'Content-Type':'application/json',origin:provided,'X-MyBill-Desktop':'1'
    },body:JSON.stringify(body)})
    const host='192.168.50.20'
    assert.equal((await post('open',{host})).status,400)
    assert.equal((await post('open',{host,confirm:true},'https://example.invalid')).status,403)
    assert.equal((await post('open',{host:'0.0.0.0',confirm:true})).status,400)
    assert.equal(env.mailbox.port,0)
    const {lease}=await (await post('open',{host,confirm:true})).json()
    const url='http://127.0.0.1:'+env.mailbox.port
    assert.equal((await post('wait',{lease:'other'})).status,403)
    assert.equal((await fetch(url+'/')).status,403)
    assert.equal((await fetch(url+'/api/sync')).status,403)
    const call=(step:string,body:unknown)=>fetch(url+'/mybill/'+step,{method:'POST',
      headers:{'Content-Type':'application/json','X-MyBill-Lan':'1'},body:JSON.stringify(body)})
    assert.equal((await call('frame',{box:'内容'})).status,403)
    const {challenge}=await (await call('hello',{})).json()
    const secret=newSecret()
    const box=await seal(secret,challenge,'phone',{note:'不出现在中转页面'})
    const pending=call('frame',{challenge,box})
    const incoming=await (await post('wait',{lease})).json()
    assert.deepEqual(incoming,{challenge,box})
    assert.equal((await call('frame',{challenge,box})).status,403)
    const response=await seal(secret,challenge,'computer',{ok:true})
    assert.equal((await post('reply',{challenge,lease,box:response})).status,200)
    assert.equal((await (await pending).json()).box,response)
    assert.equal((await call('frame',{challenge,box})).status,403)
    assert.equal((await post('stop',{lease})).status,200)
    assert.equal(env.mailbox.port,0)
    await assert.rejects(fetch(url+'/'))
    assert.equal((await post('wait',{lease})).status,403)
  }finally{await env.close()}
})
