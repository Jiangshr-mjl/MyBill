package personal.mybill.localtest;

import android.app.Activity;
import android.net.*;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.*;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.io.IOException;
import java.util.UUID;

// Uses the production classes from the signed APK build before D8 conversion.
public final class DirectProbe {
    static final String id=UUID.randomUUID().toString(),other=UUID.randomUUID().toString();
    static final String ssid="DIRECT-MB-MyBill-1234ABCD",key="ABCDEF1234567890ABCDEF12";
    static final String ip="192.168.77.1";
    static Activity a=new Activity();
    static String event="";
    static DirectWifi wifi=new DirectWifi(a,(token,code,host)->event=code+host);
    static void begin(){event="";wifi.begin(id,ssid,key,"");}
    static void denied(String who,String host,String action)throws Exception{
        try{wifi.post(who,host,action,"{}");throw new AssertionError();}
        catch(IOException expected){}
    }
    static ConnectivityManager.NetworkCallback pipe(Network n,LinkProperties props){
        ConnectivityManager.NetworkCallback cb=a.manager.holder;
        cb.onAvailable(n);
        cb.onLinkPropertiesChanged(n,props);
        return cb;
    }
    public static void main(String[] args)throws Exception{
        Build.VERSION.SDK_INT=32;
        assert wifi.capability().equals("manual");
        begin();
        assert event.equals("manual")&&a.asked==0;
        Build.VERSION.SDK_INT=34;
        assert wifi.capability().equals("parallel");
        a.wifi.parallel=false;
        assert wifi.capability().equals("single");
        wifi.begin(id,"WrongName",key,"");
        assert event.equals("invalid")&&a.asked==0;
        a.wifi.enabled=false;
        begin();
        assert event.equals("wifi-off")&&a.asked==0;
        a.wifi.enabled=true;
        begin();
        assert a.asked==1&&a.manager.holder==null;
        wifi.permissionResult(new String[]{"android.permission.NEARBY_WIFI_DEVICES"},new int[]{-1});
        assert event.equals("denied")&&Handler.timer==null;
        begin();wifi.end(id);
        wifi.permissionResult(new String[]{"android.permission.NEARBY_WIFI_DEVICES"},new int[]{0});
        assert a.manager.holder==null;
        System.out.println("PASS J1 manual on API 32, dual/single, Wi-Fi off, denial, cancelled permission");
        begin();
        wifi.permissionResult(new String[]{"android.permission.NEARBY_WIFI_DEVICES"},new int[]{0});
        NetworkRequest req=a.manager.request;
        assert req.transport==1&&req.removed==12&&Handler.delay==60000;
        WifiNetworkSpecifier spec=(WifiNetworkSpecifier)req.spec;
        assert spec.ssid.equals(ssid)&&spec.pass.equals(key);
        a.grants=0;
        Network n=new Network();
        LinkProperties props=new LinkProperties();
        props.server=(Inet4Address)InetAddress.getByName(ip);
        ConnectivityManager.NetworkCallback cb=pipe(n,props);
        assert event.equals("ready"+ip)&&Handler.delay==300000;
        wifi.end(other);
        denied(other,ip,"hello");denied(id,"192.168.77.2","hello");denied(id,ip,"file");
        assert n.calls==0;
        LanClient.Reply r=wifi.post(id,ip,"hello","{}");
        assert r.status==200&&r.text.equals("{}")&&n.calls==1;
        cb.onLost(n);
        assert event.equals("lost")&&a.manager.holder==null&&Handler.timer==null;
        denied(id,ip,"hello");
        System.out.println("PASS J2 exact SSID, local-only request, socket pinned to DHCP host, loss, no fallback");
        begin();
        cb.onAvailable(n);cb.onLinkPropertiesChanged(n,props);
        assert event.isEmpty();
        LinkProperties routes=new LinkProperties();
        RouteInfo d=new RouteInfo();
        d.ip=props.server;d.gateway=true;routes.routes.add(d);
        pipe(n,routes);
        assert event.equals("ready"+ip);
        wifi.background();
        assert event.equals("background")&&a.manager.holder==null;
        wifi.foreground();
        d.gateway=false;
        wifi.begin(id,ssid,key,ip);
        cb=pipe(n,routes);
        assert event.equals("ready"+ip);
        props.server=(Inet4Address)InetAddress.getByName("192.168.77.2");
        cb.onLinkPropertiesChanged(n,props);
        assert event.equals("lost");
        begin();
        props.server=(Inet4Address)InetAddress.getByName("203.0.113.1");
        pipe(n,props);
        assert event.isEmpty();
        Handler.timer.run();
        assert event.equals("timeout")&&a.manager.holder==null;
        begin();a.manager.holder.onUnavailable();
        assert event.equals("unavailable")&&a.manager.closed==5;
        begin();
        wifi.background();
        props.server=(Inet4Address)InetAddress.getByName(ip);
        pipe(n,props);
        assert event.isEmpty();
        denied(id,ip,"hello");
        wifi.foreground();
        assert event.equals("ready"+ip);
        wifi.end(id);
        a.manager.reject=true;begin();
        assert event.equals("denied")&&Handler.timer==null&&a.manager.holder==null;
        System.out.println("PASS J3 stale callbacks, route hint, changed IP, timeout, app background, missing permission");
    }
}
