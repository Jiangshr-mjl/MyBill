// Link the actual APK build's pre-D8 classes to a tiny deterministic Android
// surface. None of these stand-ins are packaged. No adapter, device or real
// system dialog is used, and any HTTP attempt is an in-memory fake.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join,resolve,delimiter } from 'node:path'
import { mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'

const tools=process.env.MYBILL_TEST_SDK??resolve('.local/android-build')
const build=readFileSync(join(tools,'latest'),'utf8').trim()
const jdk=process.env.MYBILL_JAVA_HOME??join(tools,'java',readdirSync(join(tools,'java'))[0])
const release=JSON.parse(readFileSync('package.json','utf8')).version
assert.ok(readFileSync(join(build,'verified.apk')).equals(readFileSync('release/MyBill-'+release+'-android-test.apk')))
mkdirSync('.local',{recursive:true})
const base=mkdtempSync(resolve('.local','direct-runtime-'))
const classes=join(build,'classes')
const mocks:Record<string,string>={
  'android.os.Build':'public static final class VERSION {public static int SDK_INT=34;}',
  'android.os.Looper':'public static Looper getMainLooper(){return new Looper();}',
  'android.os.Handler':`
    public static Runnable timer; public static long delay;
    public Handler(Looper l){}
    public boolean postDelayed(Runnable r,long ms){timer=r;delay=ms;return true;}
    public void removeCallbacks(Runnable r){if(timer==r)timer=null;}`,
  'android.content.Context':`
    public android.net.wifi.WifiManager wifi=new android.net.wifi.WifiManager();
    public android.net.ConnectivityManager manager=new android.net.ConnectivityManager();
    public <T> T getSystemService(Class<T> key){
        return key.cast(key==wifi.getClass()?(Object)wifi:manager);
    }`,
  'android.app.Activity':`
    public int grants=-1,asked;
    public android.content.Context getApplicationContext(){return this;}
    public int checkSelfPermission(String permission){return grants;}
    public void requestPermissions(String[] names,int code){
        if(names.length!=1||!names[0].equals("android.permission.NEARBY_WIFI_DEVICES")||code!=218)throw new AssertionError();
        asked++;
    }`,
  'android.net.wifi.WifiManager':`
    public boolean enabled=true,parallel=true;
    public boolean isWifiEnabled(){return enabled;}
    public boolean isStaConcurrencyForLocalOnlyConnectionsSupported(){return parallel;}`,
  'android.net.NetworkSpecifier':'',
  'android.net.wifi.WifiNetworkSpecifier':`
    public String ssid,pass;
    public static class Builder{
        WifiNetworkSpecifier spec=new WifiNetworkSpecifier();
        public Builder setSsid(String s){spec.ssid=s;return this;}
        public Builder setWpa2Passphrase(String p){spec.pass=p;return this;}
        public WifiNetworkSpecifier build(){return spec;}
    }`,
  'android.net.NetworkRequest':`
    public int transport,removed;
    public NetworkSpecifier spec;
    public static class Builder{
        NetworkRequest data=new NetworkRequest();
        public Builder addTransportType(int t){data.transport=t;return this;}
        public Builder removeCapability(int c){data.removed=c;return this;}
        public Builder setNetworkSpecifier(NetworkSpecifier spec){data.spec=spec;return this;}
        public NetworkRequest build(){return data;}
    }`,
  'android.net.ConnectivityManager':`
    public NetworkCallback holder;
    public NetworkRequest request;
    public boolean reject;
    public int closed;
    public void requestNetwork(NetworkRequest req,NetworkCallback cb,android.os.Handler handler,int ms){
        if(reject)throw new SecurityException();
        if(holder!=null||ms!=45000||handler==null)throw new AssertionError();
        holder=cb;request=req;
    }
    public void unregisterNetworkCallback(NetworkCallback cb){
        if(holder!=cb)throw new AssertionError();
        holder=null;closed++;
    }
    public static class NetworkCallback{
        public void onAvailable(Network n){}
        public void onUnavailable(){}
        public void onLinkPropertiesChanged(Network n,LinkProperties p){}
        public void onLost(Network n){}
    }`,
  'android.net.LinkProperties':`
    public java.net.Inet4Address server;
    public java.util.List<RouteInfo> routes=new java.util.ArrayList<>();
    public java.net.Inet4Address getDhcpServerAddress(){return server;}
    public java.util.List<RouteInfo> getRoutes(){return routes;}`,
  'android.net.RouteInfo':`
    public boolean gateway;
    public java.net.InetAddress ip;
    public java.net.InetAddress getGateway(){return ip;}
    public boolean isDefaultRoute(){return gateway;}
    public boolean matches(java.net.InetAddress candidate){return ip.equals(candidate);}`,
  'android.net.Network':`
    public int calls;
    public java.net.URLConnection openConnection(java.net.URL url,java.net.Proxy proxy){
        if(proxy!=java.net.Proxy.NO_PROXY||!url.toString().equals("http://192.168.77.1:45843/mybill/hello"))throw new AssertionError();
        calls++;
        return new java.net.HttpURLConnection(url){
            public void connect(){}
            public void disconnect(){}
            public boolean usingProxy(){return false;}
            public int getResponseCode(){return 200;}
            public java.io.OutputStream getOutputStream(){return new java.io.ByteArrayOutputStream();}
            public java.io.InputStream getInputStream(){return new java.io.ByteArrayInputStream(new byte[]{123,125});}
        };
    }`
}
const files=Object.entries(mocks).map(([type,body])=>{
  const cut=type.lastIndexOf('.')
  const file=join(base,type.slice(cut+1)+'.java')
  const parent=type==='android.app.Activity'?'extends android.content.Context':
    type==='android.net.wifi.WifiNetworkSpecifier'?'extends android.net.NetworkSpecifier':''
  writeFileSync(file,'package '+type.slice(0,cut)+'; public class '+type.slice(cut+1)+' '+parent+'{'+body+'}')
  return file
})
const run=(program:string,args:string[])=>execFileSync(join(jdk,'bin',program+'.exe'),args,{windowsHide:true,stdio:'inherit'})
run('javac',['--release','11','-encoding','UTF-8','-classpath',classes,'-d',base,...files,'tests/DirectProbe.java'])
run('java',['-ea','-cp',base+delimiter+classes,'personal.mybill.localtest.DirectProbe'])
