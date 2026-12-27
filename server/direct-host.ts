import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { check,Issue } from '../shared/model.ts'
import { privateIP } from '../local/protocol.ts'
import { validRadio } from '../local/direct.ts'
import type { Radio } from '../local/direct.ts'

export type HostRun={ready:Promise<string>;close:()=>Promise<void>}
export type HostFactory=(settings:Radio,lost:()=>void)=>HostRun
const explanations:Record<string,string>={
  BUSY:'其他应用正在使用无线直连，请先结束投屏或移动热点。',
  RADIO:'无法开启无线直连。请开启电脑 Wi-Fi 并检查移动热点是否已关闭。',
  NO_IP:'未获得直连地址，请停止移动热点后重试。',
  NAME:'电脑未能设置指定的直连网络名称，请重新开启。',
  LOST:'直连网络已断开。'
}
const failed='这台电脑暂时无法开启无线直连。请检查 Wi-Fi、网卡驱动和系统限制，或改用局域网。'

// Only the bundled Windows executable can be reached by the local API. The
// password is passed via an anonymous pipe, never argv, a URL or a file.
export function runHost(settings:Radio,lost:()=>void,
  file=fileURLToPath(new URL('../MyBill.exe',import.meta.url))):HostRun{
  check(process.platform==='win32'&&validRadio(settings),failed)
  const child=spawn(file,['--direct-host'],{stdio:'pipe',shell:false,windowsHide:true})
  let closing=false,started=false,stopped=false
  let resolveReady!:(ip:string)=>void,rejectReady!:(e:Error)=>void
  const ready=new Promise<string>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject})
  const exited=new Promise<void>(resolve=>child.once('close',()=>resolve()))
  const limit=setTimeout(()=>fail('NO_IP'),16_500)
  const close=async()=>{
    if(!closing){
      closing=true
      clearTimeout(limit)
      if(!started)rejectReady(Error('已取消开启直连'))
      child.stdin.end()
      const cutoff=setTimeout(()=>{if(child.exitCode===null)child.kill()},2000)
      cutoff.unref()
      void exited.then(()=>clearTimeout(cutoff))
    }
    await exited
  }
  function fail(reason:string){
    if(stopped||closing)return
    stopped=true
    if(!started)rejectReady(new Issue(explanations[reason]??failed))
    else lost()
    void close()
  }
  child.on('error',()=>fail('UNAVAILABLE'))
  child.stdin.on('error',()=>fail('UNAVAILABLE'))
  child.stderr.resume()
  child.once('close',()=>fail('LOST'))
  let buffer=''
  child.stdout.setEncoding('ascii')
  child.stdout.on('data',(chunk:string)=>{
    if(closing)return
    buffer+=chunk
    if(buffer.length>256){fail('UNAVAILABLE');return}
    const lines=buffer.split(/\r?\n/)
    buffer=lines.pop()!
    for(const line of lines){
      if(!started&&line.startsWith('READY ')&&privateIP(line.slice(6))){
        clearTimeout(limit)
        started=true
        resolveReady(line.slice(6))
      }else{fail(line.startsWith('FAIL ')?line.slice(5):'UNAVAILABLE');return}
    }
  })
  child.stdin.write('MYBILL-DIRECT-1 '+settings.ssid+' '+settings.password+'\n','ascii')
  return {ready,close}
}

// Test devices bind exclusively to loopback. Never start a publisher from tests.
export const simulatedHost:HostFactory=()=>({ready:Promise.resolve('192.168.137.1'),close:async()=>{}})
