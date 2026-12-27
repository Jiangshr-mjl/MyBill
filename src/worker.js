// Only the versioned client shell is cached. Never cache account data or API requests.
const name='qinghe-shell-__REV__'
const assets=__ASSETS__
self.addEventListener('install', event => {
  event.waitUntil(caches.open(name).then(cache=>cache.addAll(assets.map(url=>new Request(url,{cache:'reload'})))).then(()=>self.skipWaiting()))
})
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith('qinghe-shell-')&&key!==name)await caches.delete(key)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url)
  if(req.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/'))return
  if(req.mode==='navigate'){
    event.respondWith(fetch(req).catch(async()=> (await caches.match('/'))||Response.error()))
  }else if(assets.includes(url.pathname)){
    event.respondWith(caches.match(url.pathname).then(hit=>hit||fetch(req)))
  }
})
