package personal.mybill.localtest;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;

// Only a literal private IPv4 peer, one fixed port, and the two encrypted-sync
// protocol endpoints. No DNS discovery, redirect, system proxy or WebView fetch.
public final class LanClient {
    public static final int PORT=45843;
    private static final int MAX=16*1024*1024+1024;
    private LanClient(){}
    public static boolean allowed(String host){
        if(host==null||host.length()>15||!host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}"))return false;
        String[] parts=host.split("\\.");
        for(String p:parts)if(Integer.parseInt(p)>255||(p.length()>1&&p.startsWith("0")))return false;
        int a=Integer.parseInt(parts[0]),b=Integer.parseInt(parts[1]);
        return a==10||(a==172&&b>=16&&b<=31)||(a==192&&b==168);
    }
    static class Reply {
        final int status;
        final String text;
        Reply(int status,String text){this.status=status;this.text=text;}
    }
    static Reply post(String address,String path,String body) throws IOException {
        if(!allowed(address))throw new IOException("address");
        return request(address,PORT,path,body);
    }
    interface Dialer { HttpURLConnection open(URL url) throws IOException; }
    static Reply request(String address,int port,String path,String body) throws IOException {
        return request(address,port,path,body,url->(HttpURLConnection)url.openConnection(Proxy.NO_PROXY));
    }
    static Reply request(String address,int port,String path,String body,Dialer dialer) throws IOException {
        if(!("hello".equals(path)||"frame".equals(path)))throw new IOException("path");
        byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
        if(bytes.length>MAX)throw new IOException("large");
        URL url=new URL("http",address,port,"/mybill/"+path);
        HttpURLConnection c=dialer.open(url);
        try {
            c.setConnectTimeout(4500);
            c.setReadTimeout(23000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestMethod("POST");
            c.setRequestProperty("X-MyBill-Lan","1");
            c.setRequestProperty("Content-Type","application/json");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(status!=200)return new Reply(status,"");
            try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buffer=new byte[8192];
                for(int n;(n=in.read(buffer))!=-1;){
                    if(out.size()+n>MAX)throw new IOException("large");
                    out.write(buffer,0,n);
                }
                return new Reply(status,out.toString("UTF-8"));
            }
        }finally{c.disconnect();}
    }
}
