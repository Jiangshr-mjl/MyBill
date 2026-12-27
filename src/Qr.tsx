import { useEffect,useMemo,useRef,useState } from 'react'
import type { RefObject } from 'react'
import generate from 'qrcode-generator'
import { ScanLine,Wifi } from 'lucide-react'
import { decodeInvite,encodeInvite,inviteLifetime } from '../local/invite.ts'
import type { Radio } from '../local/direct.ts'
import type { Download,Invite } from '../local/invite.ts'
import { Dialog,ErrorLine } from './ui.tsx'
import { closeDownload,openDownload } from './link.ts'
import { problem } from './client.ts'

export function NetworkHint(){
  return <div className="qr-network">
    <strong><Wifi size={18} aria-hidden="true"/>手机和电脑须连接同一网络</strong>
    <span>使用同一 WiFi，或让电脑连手机热点。</span>
  </div>
}

export function QR({value,label}:{value:string;label:string}){
  const {path,size}=useMemo(()=>{
    const qr=generate(0,'Q')
    qr.addData(value,'Byte')
    qr.make()
    const modules=qr.getModuleCount()
    let path=''
    for(let y=0;y<modules;y++){
      for(let x=0;x<modules;x++){
        if(!qr.isDark(y,x))continue
        const start=x
        while(x+1<modules&&qr.isDark(y,x+1))x++
        path+='M'+(start+4)+' '+(y+4)+'h'+(x-start+1)+'v1H'+(start+4)+'z'
      }
    }
    return {path,size:modules+8}
  },[value])
  return <svg className="local-qr" role="img" aria-label={label} viewBox={'0 0 '+size+' '+size}
    width={size*5} height={size*5} shapeRendering="crispEdges">
    <rect width={size} height={size} fill="white"/>
    <path d={path} fill="#101513"/>
  </svg>
}

export function WifiDetails({radio}:{radio:Radio}){
  return <details className="code-detail radio-help">
    <summary>查看 Wi-Fi 名称与密码</summary>
    <p>在手机 WLAN 中选择下方网络。提示无法上网时，请选择保持连接。</p>
    <dl className="facts"><dt>名称</dt><dd><code>{radio.ssid}</code></dd><dt>密码</dt><dd><code>{radio.password}</code></dd></dl>
  </details>
}

export function DirectInstall({host,radio,paired,onClose}:{host:string;radio:Radio;paired:boolean;onClose:()=>void}){
  const [ready,setReady]=useState(false)
  if(ready)return <InstallDialog host={host} radio={radio} onClose={onClose} onReady={paired?undefined:onClose}/>
  return <Dialog title="连接电脑 Wi-Fi" onClose={onClose}>
    <div className="modal-body stack install-dialog">
      <p>先用手机系统扫一扫，加入电脑创建的临时网络。</p>
      <QR value={'WIFI:T:WPA;S:'+radio.ssid+';P:'+radio.password+';;'} label="直连 Wi-Fi 二维码"/>
      <strong>{radio.ssid}</strong>
      <WifiDetails radio={radio}/>
    </div>
    <footer className="modal-actions qr-actions">
      <button className="button primary" onClick={()=>setReady(true)}>已连接，显示下载码</button>
    </footer>
  </Dialog>
}

export function InstallDialog({host,onClose,onReady,radio}:{host:string;onClose:()=>void;onReady?:()=>void;radio?:Radio}){
  const [file,setFile]=useState<Download>()
  const [error,setError]=useState('')
  const [closing,setClosing]=useState(false)
  const pending=useRef<Promise<Download>|null>(null)
  const closed=useRef(false)
  const stop=useRef<Promise<unknown>|undefined>(undefined)
  function release(){
    closed.current=true
    return stop.current??=(pending.current?.then(d=>closeDownload(d.lease)).catch(()=>{})??Promise.resolve())
  }
  useEffect(()=>{
    const promise=openDownload(host)
    pending.current=promise
    void promise.then(d=>{
      if(!closed.current)setFile(d)
    }).catch(e=>{if(!closed.current)setError(problem(e))})
    const expiry=setTimeout(()=>{
      void release()
      setFile(undefined)
      setError('安装码已过期。关闭后重新生成即可。')
    },inviteLifetime)
    const hide=()=>{void release()}
    window.addEventListener('pagehide',hide)
    return ()=>{clearTimeout(expiry);window.removeEventListener('pagehide',hide);hide()}
  },[host])
  async function finish(ready:boolean){
    if(closing)return
    setClosing(true)
    if(ready)await release()
    else void release()
    onClose()
    if(ready)onReady?.()
  }
  return <Dialog title="扫码安装 MyBill" busy={closing} onClose={()=>void finish(false)}>
    <div className="modal-body stack install-dialog">
      {error?<ErrorLine message={error}/>:file?<div className="stack tight">
        {radio?<div className="qr-network"><strong>请保持手机与电脑直连</strong><span>{radio.ssid}</span></div>:<NetworkHint/>}
        <QR value={file.url} label="安卓安装二维码"/>
        <p>用手机系统相机扫码下载，打开 APK 安装。</p>
        <span className="qr-expiry">{radio?'直连结束或窗口关闭后失效':'10 分钟内有效，关闭后失效'}</span>
        <div className="install-options">
          <details className="code-detail" name="install-help"><summary>网址打不开？</summary>
            <p>{radio?'请确认手机仍连接上方 Wi-Fi，选择保持连接后再扫码。连接超时请重新开启直连。':'校园网可能限制设备互访。可关闭安装码后改用「无线直连」，也可让电脑连接手机热点，刷新地址后再试。'}</p>
          </details>
          <details className="code-detail" name="install-help"><summary>安装包校验值</summary>
            <p>MyBill {file.version} · {Math.ceil(file.size/1024)} KB</p>
            <code>SHA-256　{file.sha256}</code>
          </details>
        </div>
      </div>:<p role="status">正在准备本机安装包…</p>}
    </div>
    <footer className="modal-actions qr-actions">
      {file&&onReady?<button className="button primary" disabled={closing} onClick={()=>void finish(true)}>已安装，显示配对码</button>:
        <button className="button" disabled={closing} onClick={()=>void finish(false)}>关闭安装码</button>}
    </footer>
  </Dialog>
}

export function PairInvite({invite,code}:{invite:Invite;code:string}){
  return <div className="invite-grid">
    {invite.direct?<div className="qr-network"><strong>用手机 MyBill 扫码配对</strong><span>我的账本 → 无线直连 → 扫码配对</span></div>:<NetworkHint/>}
    <QR value={encodeInvite(invite)} label="手机配对二维码"/>
    <div className="stack tight">
      {invite.direct?<p>核对电脑地址后，点「直连并配对」。</p>:<p>手机 MyBill →「我的账本」→「扫码配对」<br/>核对地址后，点「配对并同步」。</p>}
      <span className="qr-expiry">10 分钟内有效，请勿分享。</span>
      <details className="code-detail"><summary>查看手动配对码</summary>
        <output className="pair-code" aria-label="配对码">{code}</output>
      </details>
    </div>
  </div>
}

function videoProblem(error:unknown){
  const name=error instanceof Error?error.name:''
  if(name==='NotAllowedError'||name==='SecurityError')return '相机权限未开启。可在系统设置中允许 MyBill 使用相机，或改用手动配对。'
  if(name==='NotFoundError'||name==='OverconstrainedError')return '没有找到可用的相机，请改用手动配对。'
  return '暂时无法打开相机。请检查相机是否被占用，或更新 Android System WebView。'
}

// Only the center square currently visible to the user is decoded. Pixels live
// in an unattached canvas for one scan and never enter persistence or a request.
function useScanner(video:RefObject<HTMLVideoElement|null>,found:(invite:Invite)=>void,exit:()=>void){
  const [error,setError]=useState('')
  const [tip,setTip]=useState('正在打开相机…')
  const [live,setLive]=useState(false)
  const handlers=useRef({found,exit})
  handlers.current={found,exit}
  useEffect(()=>{
    const player=video.current!
    const canvas=document.createElement('canvas')
    const context=canvas.getContext('2d',{willReadFrequently:true})
    let stream:MediaStream|undefined
    let readQR:typeof import('jsqr')['default']
    let timer=0,closed=false
    function stop(){
      if(closed)return
      closed=true
      window.clearTimeout(timer)
      window.clearTimeout(deadline)
      stream?.getTracks().forEach(t=>t.stop())
      player.srcObject=null
      canvas.width=canvas.height=0
      window.MyBillLan?.endScan?.()
    }
    function cancel(){stop();handlers.current.exit()}
    function hidden(){if(document.hidden)cancel()}
    function fail(reason:string){stop();setLive(false);setError(reason)}
    const deadline=window.setTimeout(()=>fail('扫码已暂停。请关闭后重新扫码。'),90000)
    function frame(){
      if(closed||!context)return
      try{
        const w=player.videoWidth,h=player.videoHeight
        const crop=Math.min(w,h)
        if(crop&&player.readyState>=2){
          const size=Math.min(crop,640)
          if(canvas.width!==size||canvas.height!==size)canvas.width=canvas.height=size
          context.drawImage(player,(w-crop)/2,(h-crop)/2,crop,crop,0,0,size,size)
          const image=context.getImageData(0,0,size,size)
          const hit=readQR(image.data,size,size,{inversionAttempts:'dontInvert'})
          if(hit){
            try{
              const invite=decodeInvite(hit.data)
              stop()
              handlers.current.found(invite)
              return
            }catch(e){setTip(problem(e))}
          }
        }
      }catch{fail('相机画面读取失败，请关闭后重新扫码。');return}
      timer=window.setTimeout(frame,180)
    }
    async function start(){
      try{
        if(!context||!navigator.mediaDevices?.getUserMedia){fail('当前设备不支持相机扫码，请更新 Android System WebView 或手动配对。');return}
        // Both JS files are packaged with the app. Reading a camera frame is
        // the only action that needs to load the decoder into working memory.
        readQR=(await import('jsqr')).default
        if(closed)return
        window.MyBillLan?.beginScan?.()
        const camera=await navigator.mediaDevices.getUserMedia({video:{
          facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}
        },audio:false})
        if(closed){camera.getTracks().forEach(t=>t.stop());return}
        stream=camera
        player.srcObject=camera
        await player.play()
        if(closed)return
        setLive(true)
        setTip('将电脑上的配对二维码放入框内')
        camera.getVideoTracks()[0]?.addEventListener('ended',()=>{if(!closed)fail('相机已关闭，请重新扫码。')})
        frame()
      }catch(e){if(!closed)fail(videoProblem(e))}
    }
    window.addEventListener('pagehide',cancel)
    window.addEventListener('mybillscanstop',cancel)
    document.addEventListener('visibilitychange',hidden)
    void start()
    return ()=>{
      window.removeEventListener('pagehide',cancel)
      window.removeEventListener('mybillscanstop',cancel)
      document.removeEventListener('visibilitychange',hidden)
      stop()
    }
  },[video])
  return {error,tip,live}
}

export function Scanner({onClose,onFound,onManual,direct}:{direct?:boolean;onClose:()=>void;onFound:(invite:Invite)=>void;onManual:()=>void}){
  const video=useRef<HTMLVideoElement>(null)
  const {error,tip,live}=useScanner(video,onFound,onClose)
  return <Dialog title="扫码配对" onClose={onClose}>
    <div className="modal-body stack scan-body">
      {direct?<div className="qr-network"><strong>请扫电脑上的直连配对码</strong><span>无需连接校园网。</span></div>:<NetworkHint/>}
      <div className="scan-view" hidden={!!error}>
        <video ref={video} muted playsInline autoPlay aria-label="配对扫码取景器"/>
        {!live&&<ScanLine size={48}/>}
      </div>
      {error?<ErrorLine message={error}/>:<p role="status">{tip}</p>}
    </div>
    <div className="modal-actions qr-actions"><button className="text-btn" onClick={onManual}>改用手动配对</button></div>
  </Dialog>
}
