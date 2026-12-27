import { strict as assert } from 'node:assert'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdirSync,readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { browserPath } from './support.ts'

const browser=await chromium.launch({executablePath:browserPath(),headless:true,args:['--disable-background-networking','--disable-extensions','--no-first-run']})
const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version
const files=process.argv.length>2?process.argv.slice(2):['docs/lan-0.4/index.html','docs/qr-'+version+'/index.html','docs/backup-'+version+'/index.html']
const folder=resolve('.local/proof-check')
mkdirSync(folder,{recursive:true})
try{
  for(const file of files)await verify(resolve(file))
}finally{await browser.close()}

async function verify(file:string){
  const p=await browser.newPage({offline:true})
  const errors:string[]=[]
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  p.on('request',req=>{if(!req.url().startsWith('file:'))errors.push('Unexpected external URL')})
  await p.goto(pathToFileURL(file).href)
  const backup=await p.locator('#keys').count()>0
  const guide=backup||await p.locator('#install').count()>0
  const direct=await p.locator('section#direct').count()>0
  const count=backup?8:direct?19:guide?10:9
  const nav=backup?['keys','auto','restore','compare','repair']:direct?['direct','daily','install','connect','sync','about']:guide?['install','connect','sync','about']:['alone','pair','review','ledger']
  if(guide){
    assert.ok(await p.evaluate(()=>Array.from(document.links).every(a=>a.hash&&document.getElementById(a.hash.slice(1)))))
    await p.evaluate(()=>document.querySelectorAll('details').forEach(el=>{el.open=true}))
  }
  assert.deepEqual(errors,[])
  const figures=await p.locator('figure img').evaluateAll((list,guide)=>list.map(item=>{
    const img=item as HTMLImageElement
    return {name:img.getAttribute('src')??'',w:img.naturalWidth,h:img.naturalHeight,valid:!!img.alt&&(guide?!!img.closest('figure')?.querySelector('figcaption'):img.src===img.closest('a')?.href)}
  }),guide)
  assert.equal(figures.length,count)
  assert.equal(new Set(figures.map(x=>x.name)).size,count)
  for(const x of figures){
    assert.ok(x.valid)
    if(backup){
      const mobile=/^0[456]-/.test(x.name)
      assert.ok(x.w===(mobile?390:1360)&&x.h>=(mobile?844:920)&&x.h<1600)
      continue
    }
    const dimensions=guide?(/^(01|02|04|11|12|13|14|19)-/.test(x.name)?[1320,940]:x.name.startsWith('03-')?[360,740]:/^(08|16)-/.test(x.name)?[320,568]:[390,844])
      :(x.name.startsWith('desktop')?[1440,960]:x.name.includes('narrow')?[320,568]:[390,844])
    assert.deepEqual([x.w,x.h],dimensions)
  }
  for(const width of [320,390,768,1440]){
    await p.setViewportSize({width,height:920})
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    for(const href of nav){
      await p.locator('nav a[href="#'+href+'"]').click()
      assert.ok(await p.locator('section#'+href).evaluate(el=>el.getBoundingClientRect().top<innerHeight))
    }
    await p.evaluate(()=>window.scrollTo(0,0))
    if(width===1440||width===390)await p.screenshot({path:resolve(folder,(backup?'backup-':guide?'qr-':'')+width+'.png')})
  }
  assert.deepEqual(errors,[])
  console.log('PASS '+count+' 张截图路径与分辨率，320、390、768、1440 离线打开、链接和布局')
  await p.close()
}
