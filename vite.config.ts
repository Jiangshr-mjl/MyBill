import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export default defineConfig({
  build:{target:'es2022',assetsInlineLimit:0,rollupOptions:{output:{chunkFileNames:'assets/index-[hash].js'}}},
  plugins:[{
    name:'offline-shell',
    enforce:'post',
    generateBundle(_,bundle) {
      const worker=readFileSync('src/worker.js','utf8')
      const assets=['/','/icon.svg','/icon-192.png','/icon-512.png','/apple-touch-icon.png','/manifest.webmanifest',...Object.keys(bundle).filter(k=>k.startsWith('assets/')).map(key=>'/'+key)]
      const tag=createHash('sha256').update(worker).update(readFileSync('index.html')).update(JSON.stringify(assets))
      for(const file of assets.slice(1,6))tag.update(readFileSync('public'+file))
      const source=worker.replace('__ASSETS__',JSON.stringify(assets)).replace('__REV__',tag.digest('hex').slice(0,16))
      this.emitFile({type:'asset',fileName:'sw.js',source})
    }
  }]
})
