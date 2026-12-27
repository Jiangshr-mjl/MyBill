import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { newSecret } from '../local/boxes.ts'
import { radioFor,validRadio,directLimit } from '../local/direct.ts'
import { decodeInvite,encodeInvite } from '../local/invite.ts'
import { startDevice } from '../server/local-device.ts'
import { Mailbox } from '../server/bridge.ts'
import { runHost } from '../server/direct-host.ts'
import { connectRadio } from '../local/wifi.ts'

const directHost='192.168.137.1'
const localHost='192.168.50.20'
test('直连凭据按邀请和已配对阶段区分，配对码兼容旧局域网格式',async()=>{
  const token=newSecret(),expires=Date.now()+directLimit
  const a=await radioFor(token,true), b=await radioFor(token,false)
  assert.ok(validRadio(a)&&validRadio(b))
  assert.notDeepEqual(a,b)
  assert.deepEqual(await radioFor(token,false),b)
  assert.notDeepEqual(await radioFor(newSecret(),false),b)
  assert.ok(!validRadio({...a,ssid:'Other Network'})&&!validRadio({...a,password:'no'}))
  await assert.rejects(radioFor('bad',true))
  const first={host:directHost,expires,token,direct:true as const}
  const data=encodeInvite(first)
  assert.match(data,/^MYBILL:D1:/)
  assert.ok(!data.includes(a.password)&&!data.includes(b.password))
  assert.deepEqual(decodeInvite(data),first)
  assert.equal(decodeInvite(data.replace(':D1:',':1:')).direct,undefined)
  assert.throws(()=>decodeInvite(data,expires),/过期/)
  assert.throws(()=>decodeInvite(data.replace(':D1:',':D2:')))
  assert.throws(()=>decodeInvite('WIFI:T:WPA;S:'+a.ssid+';;'),/Wi-Fi 码/)
  assert.throws(()=>decodeInvite(data.replace(directHost,'8.8.8.8')))
})
test('直连必须从本机明确开启，拒绝跨站、重复开启和错误租约，停止后仍能用局域网',async()=>{
  let starts=0,closes=0
  const app=await startDevice(0,{test:true,probe:()=>{
    starts++
    return {ready:Promise.resolve(directHost),close:async()=>{closes++}}
  }})
  const send=(name:string,data:unknown,origin=app.url)=>fetch(app.url+'/link/'+name,{method:'POST',
    headers:{'X-MyBill-Desktop':'1','Content-Type':'application/json',origin},body:JSON.stringify(data)})
  try{
    const radio=await radioFor(newSecret(),true),input={confirm:true,radio}
    assert.equal(app.mailbox.port,0)
    assert.equal((await send('direct-open',input,'http://127.0.0.1:2')).status,403)
    for(const d of [{radio},{confirm:true},{confirm:true,radio:{...radio,ssid:'campus'}}])
      assert.equal((await send('direct-open',d)).status,400)
    assert.equal(starts,0)
    const res=await send('direct-open',input)
    assert.equal(res.status,200)
    const receipt=await res.json()
    assert.deepEqual(Object.keys(receipt).sort(),['host','lease'])
    assert.equal(receipt.host,directHost)
    assert.equal(starts,1)
    assert.ok(app.mailbox.port>0)
    assert.equal((await send('direct-open',input)).status,400)
    assert.equal((await send('open',{host:localHost,confirm:true})).status,400)
    assert.equal((await send('stop',{lease:'wrong'})).status,403)
    assert.equal(closes,0)
    assert.equal((await send('stop',receipt)).status,200)
    assert.equal(app.mailbox.port,0)
    assert.equal(closes,1)
    assert.equal((await send('open',{host:localHost,confirm:true})).status,200)
    assert.equal(starts,1)
  }finally{await app.close()}
  assert.equal(closes,1)
})
test('直连无线模块掉线或本地应用退出时，随即关闭接收、安装和直连',async()=>{
  let end!:()=>void,closed=0
  const app=await startDevice(0,{test:true,probe:(_,lost)=>{
    end=lost
    return {ready:Promise.resolve(directHost),close:async()=>{closed++}}
  }})
  const key=await radioFor(newSecret(),true)
  try{
    await app.mailbox.start('',key)
    const was=app.mailbox.port
    assert.ok(was>0)
    end()
    await setImmediate()
    assert.equal(closed,1)
    assert.equal(app.mailbox.port,0)
    await assert.rejects(fetch('http://127.0.0.1:'+was))
    assert.ok(!app.mailbox.addresses().some(n=>n.host===directHost))
    await app.mailbox.start('',key)
  }finally{await app.close()}
  assert.equal(closed,2)
})
test('网卡不支持、非私网地址、初始化中途退出或电脑超时均不残留接收端',async t=>{
  const key=await radioFor(newSecret(),true)
  for(const kind of ['failed','external','cancel']){
    let closed=0,complete!:(host:string)=>void
    const mailbox=new Mailbox(true,()=>({
      ready:kind==='failed'?Promise.reject(Error('disabled')):new Promise(done=>{complete=done}),
      close:async()=>{closed++}
    }))
    const started=mailbox.start('',key)
    if(kind==='cancel')await mailbox.stop()
    if(kind!=='failed')complete(kind==='external'?'203.0.113.1':directHost)
    await assert.rejects(started)
    assert.equal(closed,1)
    assert.equal(mailbox.port,0)
    await mailbox.start(localHost)
    await mailbox.stop()
  }
  t.mock.timers.enable({apis:['setTimeout']})
  const mailbox=new Mailbox(true)
  try{
    await mailbox.start('',key)
    t.mock.timers.tick(45100)
    assert.equal(mailbox.port,0)
  }finally{t.mock.timers.reset();await mailbox.stop()}
})
test('手机只通过已分配的网络发包，拒绝迟到的回调、其他地址和失效请求，断开后幂等回收',async()=>{
  const radio=await radioFor(newSecret(),false)
  const w=new EventTarget() as Window
  const saved=Object.getOwnPropertyDescriptor(globalThis,'window')
  Object.defineProperty(globalThis,'window',{value:w,configurable:true})
  let asked='',ended=0,posts=0,released=0
  try{
    w.MyBillLan={
      post(){assert.fail('Must not use default LAN')},
      beginDirect(id,name,pass,hint){asked=id;assert.ok(name===radio.ssid&&pass===radio.password&&!hint)},
      endDirect(id){assert.equal(id,asked);ended++},
      postDirect(session,id,host){posts++;assert.equal(session,asked);assert.equal(host,directHost);w.myBillAnswer!(id,200,'OK')}
    }
    const session=connectRadio(radio,'',()=>{released++})
    const onState=w.myBillDirectAnswer!
    onState('other','ready',directHost)
    assert.equal(session.connected(),false)
    onState(asked,'ready',directHost)
    assert.equal(await session.ready,directHost)
    await assert.rejects(session.exchange(localHost,'hello','{}'))
    assert.equal(await session.exchange(directHost,'hello','{}'),'OK')
    assert.equal(posts,1)
    onState(asked,'lost','')
    assert.equal(released,1)
    session.close()
    await assert.rejects(session.exchange(directHost,'hello','{}'))
    assert.equal(ended,1)
    const pending=connectRadio(radio,'',()=>{released++})
    onState(asked,'ready',directHost)
    pending.close()
    await assert.rejects(pending.ready,/取消/)
    assert.equal(ended,2)
    const blocked=connectRadio(radio,'',()=>{})
    w.myBillDirectAnswer!(asked,'ready','203.0.113.1')
    await assert.rejects(blocked.ready)
    assert.equal(ended,3)
    assert.equal(w.myBillDirectAnswer,undefined)
    assert.equal(posts,1)
  }finally{
    if(saved)Object.defineProperty(globalThis,'window',saved)
    else Reflect.deleteProperty(globalThis,'window')
  }
})
test('不合规网络名无法启动 Windows 子进程',()=>{
  assert.throws(()=>runHost({ssid:'campus',password:''},()=>{}))
})

test('模拟持续心跳时直连仍在 10 分钟到期，局域网模式不受直连时限影响',async t=>{
  const radio=await radioFor(newSecret(),false)
  const service=await startDevice(0,{test:true})
  t.mock.timers.enable({apis:['setTimeout']})
  try{
    const live=async(direct:boolean)=>{
      const {lease}=await service.mailbox.start(direct?'':localHost,direct?radio:undefined)
      for(let elapsed=0;elapsed<directLimit;elapsed+=30_000){
        assert.ok(service.mailbox.port>0)
        // A valid lease, even without a pending frame, renews the 45s heartbeat.
        const reply=await fetch(service.url+'/link/reply',{method:'POST',headers:{'X-MyBill-Desktop':'1',
          'Content-Type':'application/json',origin:service.url},body:JSON.stringify({lease})})
        assert.equal(reply.status,409)
        await reply.text()
        t.mock.timers.tick(30_000)
      }
      assert.equal(service.mailbox.port>0,!direct)
    }
    await live(true)
    await live(false)
  }finally{t.mock.timers.reset();await service.close()}
})
