// End-to-end QR check. All sockets are loopback. The two test processes see
// fresh profiles; the simulated camera uses the actual rendered desktop pixels.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import type { Browser,Page } from 'playwright'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'
import { resolve,join } from 'node:path'
import jsQR from 'jsqr'
import { startDevice } from '../server/local-device.ts'
import { androidRelease } from '../server/installer.ts'
import { decodeInvite } from '../local/invite.ts'
import { contact } from '../local/transport.ts'
import { browserPath,button,click,close,dialog,fit } from './support.ts'
import { verifyApk } from './android.ts'
import { exerciseDirect,radioProbe } from './direct-browser.ts'

const release=androidRelease()
const file=resolve('release',release.name)
const bundled=verifyApk(file)
const base=resolve('.local')
mkdirSync(base,{recursive:true})
const folder=mkdtempSync(join(base,'qr-verify-'))
const proof=resolve(process.argv.includes('--proof')?'docs/qr-'+release.version:'.local/qr-preview')
mkdirSync(proof,{recursive:true})
const javaTools=process.env.MYBILL_TEST_SDK??join(base,'android-build')
const useJava=process.argv.includes('--java')
const compiled=useJava?readFileSync(join(javaTools,'latest'),'utf8').trim():''
const java=useJava?join(process.env.MYBILL_JAVA_HOME??join(javaTools,'java',readdirSync(join(javaTools,'java'))[0]),'bin/java.exe'):''
if(useJava){
  assert.ok(existsSync(join(compiled,'probe')))
  assert.ok(readFileSync(join(compiled,'verified.apk')).equals(release.data))
}
const direct=process.argv.includes('--direct')
const service=await startDevice(0,{test:true,desktop:true,probe:direct?radioProbe:undefined})
const origin=service.url,phoneOrigin='https://mybill.invalid',host='192.168.50.20'
const issues:string[]=[]
const browsers:Browser[]=[]
let submissions=0
async function start(args:string[]=[]){
  const browser=await chromium.launch({executablePath:browserPath(),headless:true,
    args:['--no-first-run','--disable-background-networking','--disable-extensions',...args]})
  browsers.push(browser)
  return browser
}

async function picture(page:Page,name:string){
  await page.locator('.toast').waitFor({state:'hidden'})
  await page.evaluate(()=>document.fonts.ready)
  await page.waitForTimeout(240)
  await fit(page,name)
  // Never ship a live QR, invitation token or download ticket in the proof.
  const marks=page.locator('.local-qr')
  await marks.evaluateAll(nodes=>nodes.forEach(node=>{
    const ns='http://www.w3.org/2000/svg'
    const g=document.createElementNS(ns,'g')
    g.setAttribute('class','test-cover')
    const rect=document.createElementNS(ns,'rect')
    rect.setAttribute('width','100%');rect.setAttribute('height','100%')
    rect.setAttribute('fill','#f5f5f7')
    const text=document.createElementNS(ns,'text')
    text.setAttribute('x','50%');text.setAttribute('y','50%')
    text.setAttribute('text-anchor','middle')
    text.setAttribute('dominant-baseline','middle')
    text.setAttribute('font-size','3')
    text.setAttribute('fill','#464851')
    text.textContent='示例图已隐藏二维码'
    g.append(rect,text)
    node.appendChild(g)
  }))
  try{
    await page.screenshot({path:join(proof,name+'.png'),animations:'disabled',
      mask:[page.locator('.pair-code:visible'),page.locator('.scan-view'),page.locator('.radio-help code:visible,.network-name>.local-address:visible'),page.locator('.install-dialog strong:visible,.install-dialog .qr-network span:visible').filter({hasText:/DIRECT-MB/})],maskColor:'#e9f3ef'})
  }finally{await page.locator('.test-cover').evaluateAll(nodes=>nodes.forEach(node=>node.remove()))}
}
async function checkNetwork(page:Page,scope:string){
  const target=page.locator(scope)
  const hint=target.locator('.qr-network:visible')
  await hint.waitFor()
  assert.equal(await hint.locator('strong').innerText(),'手机和电脑须连接同一网络')
  assert.match(await hint.innerText(),/同一 WiFi.*电脑连手机热点/)
  const inside=await target.evaluate(content=>{
    const notice=content.querySelector('.qr-network')!.getBoundingClientRect()
    const qr=content.querySelector('.local-qr,.scan-view')?.getBoundingClientRect()
    const sheet=content.closest('dialog')
    const ceiling=sheet?.querySelector('.modal-head')?.getBoundingClientRect().bottom??0
    const dock=document.querySelector('.dock')?.getBoundingClientRect()
    const bottom=sheet?.querySelector('.modal-actions')?.getBoundingClientRect().top||
      (dock?.height?dock.top:innerHeight)
    return [notice,...(qr?[qr]:[])].every(r=>r.top>=ceiling-1&&r.bottom<=bottom+1&&r.left>=0&&r.right<=innerWidth+1)
  })
  assert.ok(inside,'Same-network guidance and the full QR or viewfinder must be visible before scrolling '+scope)
}
async function checkAbout(p:Page,mobile:boolean){
  assert.equal(await p.locator('.mobile-foot,.environment').count(),0)
  assert.doesNotMatch(await p.locator('body').innerText(),/仅使用虚构账目|查看安装与离线说明|测试版/)
  await click(p,'设置')
  await button(p,'关于 MyBill').waitFor()
  assert.equal(await p.locator('.settings-list .subtle').count(),0)
  if(mobile)await picture(p,'09-settings')
  await click(p,'关于 MyBill')
  const sheet=dialog(p)
  await sheet.getByRole('heading',{name:'关于 MyBill'}).waitFor()
  assert.ok((await sheet.innerText()).includes(release.version))
  assert.equal(await sheet.locator('details[open]').count(),0)
  if(mobile)await picture(p,'10-about')
  const original=p.viewportSize()!
  if(mobile)await p.setViewportSize({width:320,height:568})
  for(const [section,needle] of [['本机存储与恢复','30 天'],['安装与更新','保留应用数据'],
      ['扫码与局域网同步','校园网'],['无线直连','Android 13'],['隐私与权限','不上传'],['记账与统计口径','退款到账日']]){
    const line=sheet.getByText(section,{exact:true})
    await line.click()
    await sheet.locator('details[open]').getByText(needle,{exact:false}).first().waitFor()
    await fit(p,section)
    await line.click()
  }
  await close(p)
  await p.setViewportSize(original)
  await click(p,mobile?'概览':'账本概览')
  await p.locator('.overview-grid').waitFor()
}
async function codeImage(page:Page,label:string){
  const img=page.getByRole('img',{name:label,exact:true})
  await img.waitFor()
  await page.waitForTimeout(260)
  const buffer=await img.screenshot({animations:'disabled'})
  const pixels=await page.evaluate(async value=>{
    const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0))
    const bit=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
    const c=document.createElement('canvas')
    c.width=640;c.height=480
    const g=c.getContext('2d')!
    g.fillStyle='#e7e7e4'
    g.fillRect(0,0,640,480)
    g.translate(325,237)
    g.rotate(0.055)
    g.drawImage(bit,-165,-165,330,330)
    return Array.from(g.getImageData(0,0,640,480).data)
  },buffer.toString('base64'))
  const hit=jsQR(new Uint8ClampedArray(pixels),640,480)
  assert.ok(hit,'Screen QR was not readable')
  const frame=Buffer.alloc(640*480*3/2,128)
  for(let i=0;i<640*480;i++)frame[i]=16+Math.round(pixels[i*4]*219/255)
  return {data:hit.data,frame}
}
function virtualCamera(wrong:Buffer,right:Buffer){
  const path=join(folder,'test-video.y4m')
  const chunks:Buffer[]=[Buffer.from('YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n')]
  for(let n=0;n<70;n++)chunks.push(Buffer.from('FRAME\n'),n<24?wrong:right)
  writeFileSync(path,Buffer.concat(chunks))
  return path
}
async function save(page:Page,amount:string,title:string){
  await click(page,'记一笔')
  const form=dialog(page)
  await form.getByLabel('金额',{exact:true}).fill(amount)
  await form.getByRole('button',{name:'餐饮',exact:true}).click()
  await form.getByLabel('项目名称',{exact:true}).fill(title)
  await form.getByLabel('私人备注',{exact:true}).fill('仅作虚构扫码测试')
  await click(page,'保存')
  await form.waitFor({state:'hidden'})
}
async function transfer(address:string,step:string,data:string){
  assert.ok(address===host||direct&&address==='192.168.137.1')
  assert.ok(['hello','frame'].includes(step))
  const endpoint=service.mailbox.port
  assert.ok(endpoint>0)
  if(step==='frame'){
    assert.deepEqual(Object.keys(JSON.parse(data)).sort(),['box','challenge'])
    assert.doesNotMatch(data,/虚构|"credential"|"note"|"entries"|"token"|"secret"|"from"|"cents"/i)
    submissions++
  }
  if(useJava){
    return new Promise<{status:number;content:string}>((resolve,reject)=>{
      const proc=spawn(java,['-cp',join(compiled,'probe'),'personal.mybill.localtest.TransportProbe',String(endpoint),step],
        {stdio:['pipe','pipe','pipe'],windowsHide:true})
      let answer=''
      proc.stdout.on('data',chunk=>answer+=chunk)
      proc.on('error',reject)
      proc.on('close',code=>{
        if(code!==0){reject(Error('JVM transport failed'));return}
        const pos=answer.indexOf('\n')
        resolve({status:Number(answer.slice(0,pos)),content:answer.slice(pos+1)})
      })
      proc.stdin.end(data)
    })
  }
  const result=await fetch('http://127.0.0.1:'+endpoint+'/mybill/'+step,{method:'POST',
    headers:{'X-MyBill-Lan':'1','Content-Type':'application/json'},body:data})
  return {status:result.status,content:await result.text()}
}
async function openPhone(y4m:string){
  const browser=await start(['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture='+y4m])
  const ctx=await browser.newContext({isMobile:true,hasTouch:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',
    serviceWorkers:'block',viewport:{width:390,height:844},reducedMotion:'reduce'})
  ctx.setDefaultTimeout(13000)
  await ctx.exposeFunction('simulateExchange',transfer)
  await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==phoneOrigin){issues.push('Unexpected request');await route.abort();return}
    const path=url.pathname==='/'?'index.html':url.pathname.slice(1)
    const data=bundled.get('assets/web/'+path)
    if(!data){await route.fulfill({status:404});return}
    const types:Record<string,string>={css:'text/css',js:'text/javascript',svg:'image/svg+xml',png:'image/png',webmanifest:'application/manifest+json',html:'text/html'}
    await route.fulfill({body:data,contentType:types[path.split('.').at(-1)!],headers:{
      'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
    }})
  })
  await ctx.addInitScript(()=>{
    const w=window as typeof window&{simulateExchange:(host:string,step:string,data:string)=>Promise<{status:number;content:string}>}
    w.MyBillLan={
      post:(id,host,step,data)=>{void w.simulateExchange(host,step,data).then(r=>w.myBillAnswer!(id,r.status,r.content))},
      beginScan:()=>{document.documentElement.dataset.armed='yes'},
      endScan:()=>{document.documentElement.dataset.armed='no'}
    }
    const media=navigator.mediaDevices
    const acquire=media.getUserMedia.bind(media)
    media.getUserMedia=async constraints=>{
      const root=document.documentElement
      if(root.dataset.armed!=='yes'||constraints?.audio!==false||!constraints.video)throw Error('Unexpected camera use')
      root.dataset.requests=String(Number(root.dataset.requests??0)+1)
      if(root.dataset.deny==='yes')throw new DOMException('denied','NotAllowedError')
      const s=await acquire(constraints)
      const tracks=s.getTracks()
      root.dataset.video=tracks.map(t=>t.kind).join(',')
      Object.defineProperty(window,'cameraOff',{configurable:true,get:()=>tracks.every(t=>t.readyState==='ended')})
      return s
    }
  })
  const p=await ctx.newPage()
  p.on('pageerror',e=>issues.push(e.message))
  await p.goto(phoneOrigin)
  await p.locator('.overview-grid').waitFor()
  return p
}
const names={install:'安卓安装二维码',pair:'手机配对二维码'}

try{
  const browser=await start()
  const desk=await browser.newPage({viewport:{width:1320,height:940},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'})
  desk.setDefaultTimeout(10000)
  desk.on('pageerror',e=>issues.push(e.message))
  await desk.goto(origin+'/?desktop')
  await desk.locator('.overview-grid').waitFor()
  if(direct){
    await exerciseDirect({service,desk,openPhone,virtualCamera,codeImage,picture,save,transfer,apk:release.data})
    assert.deepEqual(issues,[])
    console.log('PASS 无线直连模拟全程仅回环网络，未启用真实 Wi-Fi 直连，传输实现 '+(useJava?'Java':'Node'))
  }else{
  await checkAbout(desk,false)
  await save(desk,'10','虚构早餐')
  await click(desk,'手机安装与配对')
  await button(desk,'扫码安装安卓版').waitFor()
  assert.equal(service.installer.port,0)
  assert.equal(service.mailbox.port,0)
  await picture(desk,'01-computer')
  await click(desk,'扫码安装安卓版')
  const first=await codeImage(desk,names.install)
  await checkNetwork(desk,'.install-dialog')
  await desk.setViewportSize({width:320,height:568})
  await checkNetwork(desk,'.install-dialog')
  await fit(desk,'安装码 320')
  const help=dialog(desk).getByText('网址打不开？',{exact:true})
  await help.click()
  await dialog(desk).getByText(/校园网可能限制设备互访/).waitFor()
  await help.click()
  const checksum=dialog(desk).getByText('安装包校验值',{exact:true})
  await checksum.click()
  assert.ok((await dialog(desk).locator('code').innerText()).includes(release.sha256))
  await fit(desk,'校验值 320')
  await checksum.click()
  await desk.setViewportSize({width:1320,height:940})
  await dialog(desk).locator('.modal-body').evaluate(el=>el.scrollTop=0)
  const link=new URL(first.data)
  assert.equal(link.hostname,host)
  assert.equal(link.protocol,'http:')
  assert.equal(link.port,String(service.installer.port))
  assert.match(link.pathname,/^\/install\/[a-f0-9-]{36}\/$/)
  assert.equal(link.search+link.hash+link.username+link.password,'')
  assert.equal(service.mailbox.port,0)
  link.hostname='127.0.0.1'
  const fromPc=link.toString()
  await picture(desk,'02-install')
  const landing=await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true,acceptDownloads:true})
  const response=await landing.goto(fromPc)
  assert.equal(response?.status(),200)
  await landing.getByText('手机和电脑须连接同一网络',{exact:true}).waitFor()
  const download=landing.getByRole('link',{name:/下载 MyBill/})
  await download.waitFor()
  assert.equal(await landing.locator('a').count(),1)
  await picture(landing,'03-phone-download')
  const result=landing.waitForEvent('download',{timeout:8500})
  await download.click()
  const fileResult=await result
  assert.equal(fileResult.suggestedFilename(),release.name)
  const output=await fileResult.path()
  assert.ok(output&&readFileSync(output).equals(release.data))
  assert.equal(createHash('sha256').update(release.data).digest('hex'),release.sha256)
  const apk=fromPc+release.name
  const head=await fetch(apk,{method:'HEAD'})
  assert.equal(head.status,200)
  assert.equal(head.headers.get('content-type'),'application/vnd.android.package-archive')
  assert.match(head.headers.get('cache-control')! ,/no-store/)
  assert.equal(Number(head.headers.get('content-length')),release.size)
  const partial=await fetch(apk,{headers:{Range:'bytes=23-95'}})
  assert.equal(partial.status,206)
  assert.ok(Buffer.from(await partial.arrayBuffer()).equals(release.data.subarray(23,96)))
  assert.equal((await fetch(apk,{headers:{Range:'bytes=999999999-'}})).status,416)
  for(const path of ['/','/api/entry','/mybill/hello','/link/addresses','/server/windows.ts','/dist/index.html','/'+release.name]){
    assert.equal((await fetch(link.origin+path)).status,404)
  }
  assert.equal((await fetch(apk,{method:'POST'})).status,404)
  console.log('PASS 1 屏幕安装码可解码，手机浏览器下载与已签名 APK 逐字节一致，断点读取正确，下载服务不提供账本、目录或同步')
  await click(desk,'已安装，显示配对码')
  const second=await codeImage(desk,names.pair)
  const invite=decodeInvite(second.data)
  assert.equal(invite.host,host)
  assert.equal(service.installer.port,0)
  assert.ok(service.mailbox.port>0)
  await assert.rejects(fetch(apk))
  const manual=await desk.locator('.pair-code').textContent()
  assert.ok(manual&&manual.replaceAll('-','')!==invite.token)
  assert.equal(await desk.locator('.pair-code').isVisible(),false)
  assert.ok(!second.data.includes('虚构')&&!second.data.includes('http'))
  await picture(desk,'04-pair')
  await checkNetwork(desk,'.invite-grid')
  await desk.setViewportSize({width:320,height:568})
  await checkNetwork(desk,'.invite-grid')
  await fit(desk,'320 电脑窄窗口')
  await desk.setViewportSize({width:1320,height:940})
  const exchange=async(h:string,step:'hello'|'frame',data:string)=>{
    const reply=await transfer(h,step,data)
    if(reply.status!==200)throw Error('rejected')
    return reply.content
  }
  const sample=crypto.randomUUID()
  await assert.rejects(contact(host,invite.token,{action:'pull',from:sample,seen:{}},exchange),/配对流程/)
  console.log('PASS 2 切换后下载入口关闭，配对码可读、与手动凭据不同，临时邀请不能直接取得明细')
  const phone=await openPhone(virtualCamera(first.frame,second.frame))
  const root=phone.locator('html')
  await checkAbout(phone,true)
  assert.equal(await root.getAttribute('data-requests'),null)
  console.log('PASS 两端设置与关于，六组说明可展开，首页与页脚无重复说明，关于不会请求相机')
  await button(phone,'连接电脑，扫码配对').waitFor()
  await save(phone,'20.01','虚构午餐')
  await phone.locator('.mobile-brand:visible').click()
  await button(phone,'扫码配对').waitFor()
  await checkNetwork(phone,'.page-sync')
  await picture(phone,'05-scan')
  await phone.setViewportSize({width:320,height:568})
  await phone.evaluate(()=>{document.documentElement.dataset.deny='yes'})
  const sentBefore=submissions
  await click(phone,'扫码配对')
  await dialog(phone).getByText(/相机权限未开启/).waitFor()
  await fit(phone,'拒绝相机权限')
  await click(phone,'改用手动配对')
  await phone.getByLabel('配对码').waitFor()
  assert.equal(await root.getAttribute('data-armed'),'no')
  await click(phone,'收起手动配对')
  await phone.evaluate(()=>{document.documentElement.dataset.deny='no'})
  await click(phone,'扫码配对')
  await phone.waitForFunction(()=>document.documentElement.dataset.video==='video')
  await checkNetwork(phone,'.scan-body')
  await picture(phone,'08-camera')
  await fit(phone,'320 取景器')
  await phone.evaluate(()=>window.dispatchEvent(new Event('mybillscanstop')))
  await dialog(phone).waitFor({state:'hidden'})
  await phone.waitForFunction(()=>Reflect.get(window,'cameraOff')===true)
  assert.equal(submissions,sentBefore)
  console.log('PASS 3 默认不开相机，拒绝后可手动配对，320 像素取景无溢出，切到后台关闭视频，没有音轨或发起同步')
  await phone.setViewportSize({width:390,height:844})
  await click(phone,'扫码配对')
  await dialog(phone).getByText(/请改扫配对码/).waitFor({timeout:9500})
  assert.equal(submissions,sentBefore)
  await phone.locator('.local-address').filter({hasText:host}).waitFor()
  await phone.waitForFunction(()=>Reflect.get(window,'cameraOff')===true)
  assert.equal(await root.getAttribute('data-armed'),'no')
  assert.equal(await phone.locator('input[placeholder*="配对码"]').count(),0)
  assert.equal(submissions,sentBefore)
  await picture(phone,'06-confirm')
  console.log('PASS 4 实际屏幕二维码经虚拟相机旋转识别，扫安装码会提示，配对信息自动填入，确认前未传输记录，相机已关闭')
  await click(phone,'配对并同步')
  await phone.locator('.link-success').filter({hasText:'同步完成'}).waitFor()
  await desk.locator('.link-success').waitFor()
  assert.equal(await desk.locator('.local-qr,.pair-code').count(),0)
  assert.equal(submissions-sentBefore,3)
  await picture(phone,'07-linked')
  await click(phone,'概览')
  await click(desk,'账本概览')
  for(const p of [phone,desk]){
    await p.locator('.balance-num').filter({hasText:'−¥30.01'}).waitFor()
    assert.equal(await p.locator('.recent .ledger-line').count(),2)
  }
  const beforeRetry=submissions
  await click(phone,'一键同步')
  await phone.locator('.link-success').filter({hasText:'收到 0 笔，发送 0 笔'}).waitFor()
  assert.equal(submissions-beforeRetry,2)
  await assert.rejects(contact(host,invite.token,{action:'pair',from:sample},exchange),/rejected/)
  console.log('PASS 5 仅点一次确认完成配对和双向合并，两端虚构支出 30.01 元，再同步 0 笔，原配对邀请失效')
  await click(desk,/^同步中心，/)
  await click(desk,'停止接收')
  await button(desk,'开启接收').waitFor()
  await click(desk,'更新安卓版')
  await desk.getByRole('img',{name:names.install}).waitFor()
  assert.ok(service.installer.port>0)
  await click(desk,'关闭安装码')
  await desk.waitForTimeout(400)
  assert.equal(service.installer.port,0)
  assert.equal(service.mailbox.port,0)
  const next=await service.installer.start(host)
  assert.ok(!next.url.includes(link.pathname))
  const savedNow=Date.now
  const newUrl=next.url.replace(host,'127.0.0.1')
  try{
    Date.now=()=>next.expires+1
    assert.equal((await fetch(newUrl)).status,404)
  }finally{Date.now=savedNow;await service.installer.stop()}
  assert.deepEqual(issues,[])
  console.log('PASS 6 安装码关闭及到期均不可用。全程为临时配置和回环端口，传输实现 '+(useJava?'Java':'Node'))
  }
}finally{
  await Promise.allSettled(browsers.map(b=>b.close()))
  await service.close()
}
