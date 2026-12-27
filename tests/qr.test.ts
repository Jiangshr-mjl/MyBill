import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeInvite,encodeInvite,inviteLifetime } from '../local/invite.ts'
import { newSecret } from '../local/boxes.ts'
import { startDevice } from '../server/local-device.ts'

test('安装下载和配对邀请严格区分，过期、外网、意外链接均不触发连接',()=>{
  const now=Date.now()
  const invite={host:'192.168.1.20',token:newSecret(),expires:now+inviteLifetime}
  const format=encodeInvite(invite)
  assert.deepEqual(decodeInvite(format,now),invite)
  assert.throws(()=>decodeInvite('http://192.168.1.20:55665/install/test/'),/改扫配对码/)
  assert.throws(()=>decodeInvite(format,invite.expires),/过期/)
  assert.throws(()=>decodeInvite(format,now-121000),/时间/)
  for(const input of ['MYBILL:2:','not a code',format+'#',format+':12345',' '+format,format.replace('MYBILL','OTHER')]){
    assert.throws(()=>decodeInvite(input,now))
  }
  for(const host of ['127.0.0.1','192.168.01.9','8.8.8.8','example.invalid','10.0.0.1:99','172.32.1.1','0.0.0.0']){
    assert.throws(()=>encodeInvite({...invite,host}))
    assert.throws(()=>decodeInvite(format.replace(invite.host,host),now))
  }
})
test('安装仅允许明确操作的本机页面启动，默认不监听，拒绝未知地址和跨站请求',async()=>{
  const app=await startDevice(0,{test:true})
  const origin=app.url
  try{
    const post=(data:unknown,from=origin)=>fetch(origin+'/link/install',{method:'POST',
      headers:{'content-type':'application/json','x-mybill-desktop':'1',origin:from},body:JSON.stringify(data)})
    assert.equal(app.installer.port,0)
    assert.equal((await fetch(origin+'/release/MyBill-0.6.0-android-test.apk')).status,404)
    assert.equal((await fetch(origin+'/link/install')).status,403)
    assert.equal((await post({host:'192.168.50.20'})).status,400)
    assert.equal((await post({host:'192.168.50.20',confirm:true},'https://not-local.invalid')).status,403)
    assert.equal((await post({host:'192.168.1.2',confirm:true})).status,400)
    assert.equal(app.installer.port,0)
    assert.equal(app.mailbox.port,0)
  }finally{await app.close()}
})
