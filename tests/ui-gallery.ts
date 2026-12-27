// Open the actual, self-contained comparison page from disk. Do not contact an app instance.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { basename,resolve,join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { browserPath } from './support.ts'

const external=process.argv[2]
if(external)assert.ok(basename(external).startsWith('bill-ui-check-'))
const base=resolve(external??'docs/ui-0.3')
const browser=await chromium.launch({executablePath:browserPath(),headless:true,args:['--disable-background-networking','--no-first-run','--disable-extensions']})
try{
  const p=await browser.newPage({viewport:{width:1580,height:850},locale:'zh-CN'})
  const issues:string[]=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>{if(!r.url().startsWith('file:'))issues.push(r.url())})
  await p.goto(pathToFileURL(join(base,'index.html')).href)
  const choices=await p.locator('option').evaluateAll(opts=>opts.map(e=>(e as HTMLOptionElement).value))
  assert.equal(new Set(choices).size,27)
  for(const mode of ['desktop','phone']){
    await p.setViewportSize(mode==='phone'?{width:1050,height:1100}:{width:1580,height:850})
    await p.locator('#'+mode).click()
    for(const key of choices){
      await p.locator('select').selectOption(key)
      const meta=await p.evaluate(async()=>Promise.all([...document.images].map(async img=>{
        await img.decode()
        return [img.naturalWidth,img.naturalHeight,img.getAttribute('src')]
      })))
      const dimensions=mode==='desktop'?[1440,960]:key==='long'?[320,720]:[390,844]
      assert.deepEqual(meta,['before','after'].map(side=>[...dimensions,side+'/'+mode+'-'+key+'.png']))
      if(key==='home'&&!external){
        await p.locator('h1').click()
        await p.mouse.move(2,2)
        await p.screenshot({path:join(base,'overview-'+mode+'.png'),fullPage:true})
      }
    }
  }
  await p.locator('h1').click()
  await p.keyboard.press('ArrowRight')
  assert.ok(p.url().endsWith('#phone/home'))
  await p.keyboard.press('ArrowLeft')
  assert.ok(p.url().endsWith('#phone/install'))
  const extras=await p.locator('footer a').evaluateAll(links=>Promise.all(links.map(async e=>{
    const img=new Image()
    img.src=(e as HTMLAnchorElement).href
    await img.decode()
    return img.naturalWidth
  })))
  assert.equal(extras.length,6)
  for(const width of [320,390,660,768,1366]){
    await p.setViewportSize({width,height:844})
    for(const mode of ['desktop','phone']){
      await p.locator('#'+mode).click()
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
  }
  const fallback=await browser.newPage({javaScriptEnabled:false})
  await fallback.goto(pathToFileURL(join(base,'index.html')).href)
  for(const side of ['before','after']){
    const image=fallback.locator('img[src="'+side+'/desktop-home.png"]')
    assert.equal(await image.evaluate(el=>(el as HTMLImageElement).naturalWidth),1440)
  }
  await fallback.close()
  assert.deepEqual(issues,[])
  console.log('PASS 本地对照页 27 个场景 × 双端 × 前后两个版本，108 张截图和 6 张补图全部可打开，方向键、5 档宽度和禁用脚本下的首页回退均通过，未请求外网')
}finally{await browser.close()}
