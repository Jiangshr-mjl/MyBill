import { chromium } from 'playwright'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { browserPath } from '../tests/support.ts'

// Compile the vector mark at the three installation sizes.
const root=resolve('public')
const browser=await chromium.launch({executablePath:browserPath(),headless:true})
try{
  const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:1})
  await page.goto(pathToFileURL(join(root,'icon.svg')).href)
  for(const size of [180,192,512]){
    await page.setViewportSize({width:size,height:size})
    await page.locator('svg').first().evaluate((svg,n)=>{
      svg.setAttribute('width',String(n))
      svg.setAttribute('height',String(n))
      svg.querySelector('rect')!.setAttribute('rx',n===180?'0':'15')
    },size)
    await page.screenshot({path:join(root,size===180?'apple-touch-icon.png':'icon-'+size+'.png'),omitBackground:true})
  }
}finally{await browser.close()}
