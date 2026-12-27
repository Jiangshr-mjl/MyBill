package personal.mybill.localtest;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.RouteInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.Proxy;

// One foreground request. Never change the system's preferred network or
// the process-wide binding. Only the two MyBill requests use this Network.
final class DirectWifi {
    static final int PERMISSION=218;
    interface Listener { void state(String id,String status,String host); }
    private final Activity activity;
    private final Listener listener;
    private final Handler main=new Handler(Looper.getMainLooper());
    private Attempt active;
    private volatile Route route;
    private boolean asking,away;

    private static final class Route {
        final String id,host;
        final Network network;
        Route(String id,String host,Network network){this.id=id;this.host=host;this.network=network;}
    }
    DirectWifi(Activity activity,Listener listener){this.activity=activity;this.listener=listener;}

    String capability(){
        if(Build.VERSION.SDK_INT<33)return "manual";
        try{
            WifiManager wifi=activity.getApplicationContext().getSystemService(WifiManager.class);
            if(wifi==null)return "manual";
            return wifi.isStaConcurrencyForLocalOnlyConnectionsSupported()?"parallel":"single";
        }catch(RuntimeException ignored){return "unknown";}
    }
    void begin(String id,String ssid,String password,String hint){
        if(id==null||!id.matches("[0-9a-f-]{36}"))return;
        if(active!=null||asking||away){listener.state(id,"busy","");return;}
        if(Build.VERSION.SDK_INT<33){listener.state(id,"manual","");return;}
        if(ssid==null||!ssid.matches("DIRECT-MB-MyBill-[A-F0-9]{8}")||
            password==null||!password.matches("[A-F0-9]{24}")||hint==null||
            (!hint.isEmpty()&&!LanClient.allowed(hint))){
            listener.state(id,"invalid","");return;
        }
        Attempt attempt=new Attempt(id,ssid,password,hint);
        active=attempt;
        main.postDelayed(attempt.timeout,60000);
        try{
            WifiManager wifi=activity.getApplicationContext().getSystemService(WifiManager.class);
            if(wifi==null||!wifi.isWifiEnabled()){attempt.finish("wifi-off");return;}
            if(activity.checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES)!=PackageManager.PERMISSION_GRANTED){
                asking=true;
                activity.requestPermissions(new String[]{Manifest.permission.NEARBY_WIFI_DEVICES},PERMISSION);
            }else attempt.connect();
        }catch(RuntimeException ignored){asking=false;attempt.finish("unavailable");}
    }
    void permissionResult(String[] permissions,int[] results){
        if(!asking)return;
        asking=false;
        Attempt a=active;
        if(a==null)return;
        if(permissions.length==1&&Manifest.permission.NEARBY_WIFI_DEVICES.equals(permissions[0])&&
            results.length==1&&results[0]==PackageManager.PERMISSION_GRANTED)a.connect();
        else a.finish("denied");
    }
    void end(String id){
        if(active!=null&&(id==null||active.id.equals(id)))active.finish(null);
    }
    void background(){
        // The Android selection/permission sheet itself can pause the activity.
        away=true;
        if(active!=null&&route!=null)active.finish("background");
    }
    void foreground(){
        away=false;
        if(active!=null){
            if(active.deferRequest)active.connect();
            else if(active.deferredHost!=null)active.publish(active.deferredHost);
        }
    }
    LanClient.Reply post(String id,String host,String step,String body)throws IOException{
        Route selected=route;
        if(selected==null||!selected.id.equals(id)||!selected.host.equals(host)||!LanClient.allowed(host))
            throw new IOException("route");
        return LanClient.request(host,LanClient.PORT,step,body,url->{
            if(route!=selected)throw new IOException("released");
            return (HttpURLConnection)selected.network.openConnection(url,Proxy.NO_PROXY);
        });
    }
    private static String gateway(LinkProperties properties,String hint){
        InetAddress dhcp=properties.getDhcpServerAddress();
        if(dhcp instanceof Inet4Address&&LanClient.allowed(dhcp.getHostAddress()))return dhcp.getHostAddress();
        for(RouteInfo r:properties.getRoutes()){
            InetAddress ip=r.getGateway();
            if(r.isDefaultRoute()&&ip instanceof Inet4Address&&LanClient.allowed(ip.getHostAddress()))return ip.getHostAddress();
        }
        // A local-only network sometimes has no default route. Only use the
        // paired computer's explicit address if this Network has a route to it.
        if(!hint.isEmpty()){
            try{
                String[] parts=hint.split("\\.");
                byte[] address=new byte[4];
                for(int i=0;i<4;i++)address[i]=(byte)Integer.parseInt(parts[i]);
                InetAddress target=InetAddress.getByAddress(address);
                for(RouteInfo r:properties.getRoutes())
                    if(!r.isDefaultRoute()&&r.matches(target))return hint;
            }catch(IOException ignored){}
        }
        return null;
    }

    private final class Attempt extends ConnectivityManager.NetworkCallback {
        private final String id,ssid,password,hint;
        private final Runnable timeout=()->finish("timeout");
        private ConnectivityManager manager;
        private boolean registered,deferRequest;
        private String deferredHost;
        private Network target;
        Attempt(String id,String ssid,String password,String hint){
            this.id=id;this.ssid=ssid;this.password=password;this.hint=hint;
        }
        void connect(){
            if(active!=this)return;
            if(away){deferRequest=true;return;}
            deferRequest=false;
            try{
                manager=activity.getSystemService(ConnectivityManager.class);
                WifiNetworkSpecifier spec=new WifiNetworkSpecifier.Builder().setSsid(ssid)
                    .setWpa2Passphrase(password).build();
                NetworkRequest request=new NetworkRequest.Builder()
                    .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                    .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .setNetworkSpecifier(spec).build();
                manager.requestNetwork(request,this,main,45000);
                registered=true;
            }catch(SecurityException ignored){finish("denied");}
            catch(RuntimeException ignored){finish("unavailable");}
        }
        void finish(String reason){
            if(active!=this)return;
            active=null;
            route=null;
            main.removeCallbacks(timeout);
            if(registered){
                registered=false;
                try{manager.unregisterNetworkCallback(this);}catch(RuntimeException ignored){}
            }
            if(reason!=null)listener.state(id,reason,"");
        }
        @Override public void onUnavailable(){finish("unavailable");}
        @Override public void onAvailable(Network n){
            if(active!=this)return;
            if(target!=null&&!target.equals(n)){finish("lost");return;}
            target=n;
        }
        @Override public void onLinkPropertiesChanged(Network n,LinkProperties properties){
            if(active!=this||target==null||!n.equals(target))return;
            String host=gateway(properties,hint);
            if(host==null)return;
            if(route!=null){
                if(!route.host.equals(host))finish("lost");
                return;
            }
            if(away){deferredHost=host;return;}
            publish(host);
        }
        void publish(String host){
            deferredHost=null;
            route=new Route(id,host,target);
            main.removeCallbacks(timeout);
            main.postDelayed(timeout,300000);
            listener.state(id,"ready",host);
        }
        @Override public void onLost(Network n){
            if(target!=null&&target.equals(n))finish("lost");
        }
    }
}
