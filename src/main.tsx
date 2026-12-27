import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { client } from './client.ts'
import './style.css'
import { link } from './link.ts'
import { personal } from './mode.ts'
import { startVault } from './vault.ts'

const root=createRoot(document.getElementById('root')!)
if(personal&&(!window.isSecureContext||!globalThis.crypto?.subtle||!crypto.randomUUID||
  !globalThis.structuredClone||!globalThis.HTMLDialogElement||!globalThis.CompressionStream||!globalThis.DecompressionStream)){
  root.render(<main className="login"><section className="panel stack"><h1>请更新浏览器组件</h1>
    <p>本版本需要较新的浏览器或 Android System WebView。请更新后再打开，保留原有的应用和数据。</p>
  </section></main>)
}else{
  root.render(<App/>)
  void client.init().then(()=>Promise.all([link.init(),startVault()]))
}
