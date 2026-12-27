import { existsSync } from 'node:fs'
import { startDevice } from './local-device.ts'

// Private pipe to the Windows launcher. The production entry always uses the
// existing browser origin. Test ports are isolated and can only use loopback.
const test=process.argv[2]==='--test'
const port=test?Number(process.argv[3]):4174
async function main(){
  if(!existsSync('dist/index.html')||!existsSync('dist/sw.js'))throw Error('missing app')
  if(test&&(!Number.isInteger(port)||port<10240||port>65535))throw Error('invalid test port')
  const app=await startDevice(port,{desktop:true,test})
  let closing=false
  function stop(){
    if(closing)return
    closing=true
    process.stdin.destroy()
    void app.close().then(()=>process.exit(0),()=>process.exit(1))
  }
  process.stdout.once('error',stop)
  process.stdin.once('end',stop)
  process.stdin.once('error',stop)
  process.stdin.once('close',stop)
  process.stdin.once('data',stop)
  process.stdin.resume()
  process.stdout.write('MyBill/1 ready '+port+'\n')
}
main().catch((error:NodeJS.ErrnoException)=>{
  process.stdout.write(error.code==='EADDRINUSE'?'MyBill/1 busy\n':'MyBill/1 failed\n')
  process.exitCode=1
})
