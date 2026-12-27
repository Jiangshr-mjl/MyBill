// Inspect the final APK's actual ZIP names, headers, alignment and asset bytes.
// An unpacker on Windows can mask backslash paths that Android cannot resolve.
import assert from 'node:assert/strict'
import { readFileSync,readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'

export function readApk(file:string){
  const data=readFileSync(file)
  const end=data.lastIndexOf(Buffer.from([80,75,5,6]))
  assert.ok(end>0)
  const count=data.readUInt16LE(end+10)
  let cursor=data.readUInt32LE(end+16)
  assert.equal(data.toString('ascii',cursor-16,cursor),'APK Sig Block 42')
  const files=new Map<string,Buffer>()
  for(let i=0;i<count;i++){
    assert.equal(data.readUInt32LE(cursor),0x02014b50)
    const size=data.readUInt32LE(cursor+20)
    const length=data.readUInt16LE(cursor+28)
    const name=data.toString('utf8',cursor+46,cursor+46+length)
    assert.ok(!name.includes('\\')&&!name.startsWith('/')&&!name.includes('..')&&!files.has(name),name)
    const local=data.readUInt32LE(cursor+42)
    assert.equal(data.readUInt32LE(local),0x04034b50)
    const start=local+30+data.readUInt16LE(local+26)+data.readUInt16LE(local+28)
    assert.equal(data.toString('utf8',local+30,local+30+length),name)
    const method=data.readUInt16LE(cursor+10)
    if(name==='resources.arsc'||name==='classes.dex'){
      assert.equal(method,0)
      assert.equal(start%4,0,'alignment of '+name)
    }
    assert.ok(method===0||method===8)
    const bytes=data.subarray(start,start+size)
    const raw=method===0?bytes:inflateRawSync(bytes)
    assert.equal(raw.length,data.readUInt32LE(cursor+24))
    files.set(name,raw)
    cursor+=46+length+data.readUInt16LE(cursor+30)+data.readUInt16LE(cursor+32)
  }
  return files
}

export function verifyApk(file:string){
  const files=readApk(file)
  const assets=readdirSync('dist/assets').filter(f=>/^index-[\w-]+\.(js|css)$/.test(f)).map(f=>'assets/'+f)
  assert.equal(assets.length,3)
  assert.equal(assets.filter(f=>f.endsWith('.js')).length,2)
  const web=['index.html','manifest.webmanifest','icon.svg','apple-touch-icon.png','icon-192.png','icon-512.png',...assets]
  const expected=['AndroidManifest.xml','res/drawable/mybill.png','resources.arsc','classes.dex',
    ...web.map(f=>'assets/web/'+f),...['react','react-dom','lucide-react','scheduler','qrcode-generator','jsqr'].map(p=>'assets/'+p+'.txt')]
  assert.deepEqual([...files.keys()].sort(),expected.sort())
  for(const path of web){
    let original=readFileSync('dist/'+path)
    if(path==='index.html')original=Buffer.from(original.toString().replace('<html ','<html data-mybill="personal" data-device="phone" '))
    assert.deepEqual(files.get('assets/web/'+path),original)
  }
  const dex=files.get('classes.dex')!
  assert.ok(dex.toString('ascii',0,4)==='dex\n')
  for(const needle of ['MyBillFiles','android.intent.action.CREATE_DOCUMENT','android.intent.action.OPEN_DOCUMENT_TREE',
    'android.intent.action.OPEN_DOCUMENT','android.intent.extra.LOCAL_ONLY','takePersistableUriPermission','releasePersistableUriPermission',
    'MyBillLan','beginDirect','endDirect','postDirect','directCapability','requestNetwork','setSsid','setWpa2Passphrase',
    'isStaConcurrencyForLocalOnlyConnectionsSupported','android.permission.NEARBY_WIFI_DEVICES','beginScan','endScan','onPermissionRequest','android.permission.CAMERA','android.webkit.resource.VIDEO_CAPTURE','https://mybill.invalid/','X-MyBill-Lan','Landroid/webkit/JavascriptInterface;']){
    assert.ok(dex.includes(needle),'Missing Android bridge '+needle)
  }
  for(const forbidden of ['TransportProbe','DirectProbe','127.0.0.1','getScanResults','startScan','setWifiEnabled',
      'android.permission.MANAGE_EXTERNAL_STORAGE','android.permission.READ_EXTERNAL_STORAGE','android.permission.WRITE_EXTERNAL_STORAGE',
      'bindProcessToNetwork','android.permission.ACCESS_FINE_LOCATION','android.permission.BLUETOOTH']){
    assert.ok(!dex.includes(forbidden),'Unexpected Android code '+forbidden)
  }
  console.log('PASS APK 资源路径、4 字节对齐、内置页面内容、原生通信入口、无账本或签名私钥')
  return files
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  verifyApk(process.argv[2]??'release/MyBill-'+JSON.parse(readFileSync('package.json','utf8')).version+'-android-test.apk')
}
