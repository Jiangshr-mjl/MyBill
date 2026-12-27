import assert from 'node:assert/strict'
import { spawn,spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { join,basename } from 'node:path'
import { readdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { generateTestKey } from '../shared/unlock.ts'
import type { Envelope } from '../shared/archive.ts'

const cwd=process.argv[2]
assert.ok(cwd&&basename(cwd).startsWith('bill-check-'))
const contents=readdirSync(cwd,{recursive:true,encoding:'utf8'})
assert.ok(contents.includes('启动账本.cmd'))
assert.ok(!contents.some(p=>/\.local|node_modules|\.sqlite|\.key|\.billbak|\.env|\.log|\.pem/i.test(p)))
assert.ok(contents.includes('启动MyBill.cmd'))
assert.match(readFileSync(join(cwd,'启动MyBill.cmd'),'utf8'),/node server\/local-start\.ts/)
const personal=spawn(process.execPath,['server/local-start.ts'],{cwd,env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit'],windowsHide:true})
const timer=setTimeout(()=>personal.kill(),25000)
try{
  const [line]=await Promise.race([once(personal.stdout,'data'),once(personal,'exit').then(()=>{throw Error('电脑本地版未能启动')})])
  const origin=String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  if(!origin)throw Error('未找到本地启动地址')
  const index=await (await fetch(origin)).text()
  assert.match(index,/data-mybill="personal" data-device="computer"/)
  assert.match(await (await fetch(origin+'/sw.js')).text(),/mybill-local-shell-/)
  assert.equal((await fetch(origin+'/api/entry',{method:'POST'})).status,405)
  assert.equal((await fetch(origin+'/link/open',{method:'POST'})).status,403)
  assert.equal((await fetch(origin+'/.local/test.sqlite')).status,404)
  assert.ok(!existsSync(join(cwd,'.local')))
  for(const file of contents.filter(p=>/^dist[\\/].*\./.test(p))){
    const asset:string=origin+'/'+file.slice(5).replaceAll('\\','/')
    assert.equal((await fetch(asset,{method:'HEAD'})).status,200)
  }
  console.log('PASS 独立电脑端运行包，静态资源齐全，默认本机启动，不创建旧账本或开放账本接口')
}finally{
  clearTimeout(timer)
  if(personal.exitCode===null&&personal.signalCode===null){
    const finished=once(personal,'exit')
    personal.kill()
    await finished
  }
}
const child=spawn(process.execPath,['server/start.ts'],{cwd,env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit']})
const timeout=setTimeout(()=>child.kill(),25000)
const backup=join(cwd,'sample.billbak'),key=join(cwd,'sample.key')
try{
  const [line]=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('未能启动离线包')})])
  const base=String(line).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(base)
  assert.match(String(line),/MyBill/)
  const home=await fetch(base+'/')
  assert.equal(home.status,200)
  assert.match(await home.text(),/<title>MyBill<\/title>/)
  const manifest=await (await fetch(base+'/manifest.webmanifest')).json()
  assert.equal(manifest.name,'MyBill')
  assert.equal(manifest.short_name,manifest.name)
  assert.equal(manifest.id,'/')
  assert.equal(manifest.start_url,'/')
  assert.ok(!contents.some(p=>/\.webp$/.test(p)))
  for(const file of contents.filter(p=>/^dist[\\/].*\./.test(p))){
    assert.equal((await fetch(base+'/'+file.slice(5).replaceAll('\\','/'),{method:'HEAD'})).status,200)
  }
  const headers={'Content-Type':'application/json','X-Bill-Local':'simulation','X-Bill-Book':'blank',cookie:''}
  async function request(name:string,body:object={}){
    const resp=await fetch(base+'/api/'+name,{method:'POST',headers,body:JSON.stringify(body)})
    assert.equal(resp.status,200,'Local test '+name)
    if(name==='login')headers.cookie=resp.headers.get('Set-Cookie')!.split(';')[0]
    return resp.json()
  }
  await request('login',{book:'blank'})
  await request('add',{op:'portability',draft:{date:'2026-03-31',kind:'expense',cents:28,category:'meal',account:null,tags:[],note:'测试私密字段'}})
  const {publicKey,secret}=await generateTestKey()
  await request('vault-setup',{publicKey})
  const result=await request('vault-export') as {envelope:Envelope}
  writeFileSync(backup,JSON.stringify(result.envelope),{flag:'wx'})
  writeFileSync(key,JSON.stringify(secret),{flag:'wx'})
}finally{
  clearTimeout(timeout)
  if(child.exitCode===null&&child.signalCode===null){
    const exit=once(child,'exit')
    child.kill()
    await exit
  }
}
const output=join(cwd,'restored.sqlite')
const recover=()=>spawnSync(process.execPath,['server/recover.ts',backup,key,output],{cwd,encoding:'utf8'})
const report=recover()
assert.equal(report.status,0,report.stderr)
assert.match(report.stdout,/净支出 ¥0.28/)
assert.doesNotMatch(report.stdout,/测试私密字段/)
assert.ok(existsSync(output))
const original=readFileSync(output)
assert.notEqual(recover().status,0)
assert.deepEqual(readFileSync(output),original)
console.log('PASS 解压目录无数据、私钥和依赖目录，独立启动、静态资源、按分记账、加密导出、关服恢复、拒绝覆盖')
