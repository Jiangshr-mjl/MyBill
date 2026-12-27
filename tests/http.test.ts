import test from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { startLocal } from '../server/http.ts'
import { DAY } from '../shared/model.ts'

const headers={'Content-Type':'application/json','X-Bill-Local':'simulation'}
const d={kind:'expense',category:'book',account:null,date:'2026-04-03',title:'示例书',cents:400,tags:['trip'],note:'虚构保密字段-ABCD'}
test('本机接口验证会话，限制来源，API 结果禁用缓存，重启后不丢记账记录',async()=>{
  const home=mkdtempSync(join(tmpdir(),'bill-session-'))
  let now=Date.parse('2026-04-03')
  for(let attempt=0;attempt<2;attempt++){
    const {server}=startLocal(0,home,'dist',()=>now)
    await once(server,'listening')
    try{
      const addr=server.address()
      assert.ok(addr&&typeof addr!=='string')
      assert.equal(addr.address,'127.0.0.1')
      const origin='http://127.0.0.1:'+addr.port
      let cookie=''
      const request=(command:string,body:object={},extra={})=>fetch(origin+'/api/'+command,{
        method:'POST',headers:{...headers,cookie,'X-Bill-Book':'blank',...extra},body:JSON.stringify(body)})
      assert.equal((await request('sync')).status,401)
      assert.equal((await request('login',{book:'blank'},{origin:'https://example.invalid'})).status,403)
      const login=await request('login',{book:'blank'})
      assert.equal(login.status,200)
      cookie=login.headers.get('Set-Cookie')!.split(';')[0]
      const original=await (await request('sync')).json()
      assert.equal(original.entries.length,attempt)
      const add=await request('add',{op:'pending',draft:d})
      assert.equal(add.status,200)
      assert.equal(add.headers.get('cache-control'),'no-store')
      assert.doesNotMatch(await add.text(),/虚构保密字段-ABCD/)
      const synced=await request('sync')
      assert.doesNotMatch(await synced.clone().text(),/虚构保密字段-ABCD/)
      const [item]= (await synced.json()).entries
      assert.equal((await request('entry',{id:item.id},{'X-Bill-Book':'demo'})).status,401)
      assert.equal((await (await request('entry',{id:item.id})).json()).note,d.note)
      for(const path of ['/.local/test.sqlite','/server/start.ts','/.local/test-vault/test.billbak','/package.json'])assert.equal((await fetch(origin+path)).status,404)
      await request('agent-mode',{on:true})
      for(const action of ['decide','vault-export','vault-setup','restore','login','agent-mode','edit','delete','history']){
        const r=await request('simulate',{action,input:{id:item.id,approve:true}})
        assert.equal(r.status,403)
        assert.doesNotMatch(await r.text(),/虚构保密字段-ABCD/)
      }
      now+=8*DAY
      assert.equal((await request('sync')).status,401)
    }finally{await new Promise<void>(done=>server.close(()=>done()))}
  }
})
