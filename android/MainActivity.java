package personal.mybill.localtest;

import android.app.Activity;
import android.content.Intent;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.SystemClock;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.os.Bundle;
import android.graphics.Color;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

// Using a fixed, non-routable app origin keeps IndexedDB stable across WiFi
// changes and app updates. The WebView never loads a remote document.
public final class MainActivity extends Activity {
    private static final String ROOT="https://mybill.invalid/";
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private WebView web;
    private DirectWifi direct;
    private BackupFiles files;
    private static final int SCAN_PERMISSION=217;
    private volatile long scanUntil;
    private PermissionRequest waiting;
    private boolean asking;
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().setNavigationBarColor(Color.WHITE);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        web=new WebView(this);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setSaveFormData(false);
        settings.setGeolocationEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new LocalPages());
        web.setWebChromeClient(new CameraConsent());
        direct=new DirectWifi(this,(id,status,host)->{
            if(web!=null&&!isFinishing())web.evaluateJavascript(
                "window.myBillDirectAnswer&&window.myBillDirectAnswer("+JSONObject.quote(id)+","+
                JSONObject.quote(status)+","+JSONObject.quote(host)+")",null);
        });
        web.addJavascriptInterface(new Bridge(),"MyBillLan");
        files=new BackupFiles(this,(id,status,data)->{
            if(web!=null&&!isFinishing())web.evaluateJavascript(
                "window.myBillFileResult&&window.myBillFileResult("+JSONObject.quote(id)+","+
                JSONObject.quote(status)+","+JSONObject.quote(data)+")",null);
        });
        web.addJavascriptInterface(files,"MyBillFiles");
        setContentView(web);
        web.loadUrl(ROOT);
    }
    // Only the embedded document may request VIDEO_CAPTURE. Never forward
    // a full resource list: future WebView versions can add new resource types.
    private boolean cameraOnly(PermissionRequest request){
        String origin=request.getOrigin().toString();
        String[] resources=request.getResources();
        return web!=null&&!isFinishing()&&SystemClock.elapsedRealtime()<scanUntil
            &&(ROOT.equals(origin)||"https://mybill.invalid".equals(origin))
            &&resources.length==1&&PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0]);
    }
    private void grantCamera(PermissionRequest request){
        if(cameraOnly(request)&&checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED){
            scanUntil=0;
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        }else request.deny();
    }
    private final class CameraConsent extends WebChromeClient{
        @Override public void onPermissionRequest(PermissionRequest request){
            if(!cameraOnly(request)||waiting!=null||asking){request.deny();return;}
            if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED){
                grantCamera(request);
                return;
            }
            waiting=request;
            asking=true;
            requestPermissions(new String[]{Manifest.permission.CAMERA},SCAN_PERMISSION);
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest request){
            if(waiting==request){waiting=null;scanUntil=0;}
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==DirectWifi.PERMISSION){direct.permissionResult(permissions,results);return;}
        if(code!=SCAN_PERMISSION)return;
        asking=false;
        PermissionRequest request=waiting;
        waiting=null;
        if(request==null)return;
        if(permissions.length==1&&Manifest.permission.CAMERA.equals(permissions[0])
            &&results.length==1&&results[0]==PackageManager.PERMISSION_GRANTED)grantCamera(request);
        else{scanUntil=0;request.deny();}
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data){
        super.onActivityResult(requestCode,resultCode,data);
        if(files!=null)files.result(requestCode,resultCode,data);
    }
    private void cancelCamera(){
        scanUntil=0;
        if(waiting!=null){
            PermissionRequest request=waiting;
            waiting=null;
            request.deny();
        }
    }
    @Override protected void onStart(){
        super.onStart();
        if(direct!=null)direct.foreground();
    }
    @Override protected void onStop(){
        if(web!=null&&!asking){
            cancelCamera();
            web.evaluateJavascript("window.dispatchEvent(new Event('mybillscanstop'))",null);
        }
        if(direct!=null)direct.background();
        super.onStop();
    }
    private class LocalPages extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest r){
            return !r.getUrl().toString().startsWith(ROOT);
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest r){
            String url=r.getUrl().toString();
            if("GET".equals(r.getMethod())&&url.startsWith(ROOT)){
                String file=url.substring(ROOT.length());
                if(file.isEmpty())file="index.html";
                if(file.matches("index\\.html|manifest\\.webmanifest|icon\\.svg|icon-(192|512)\\.png|apple-touch-icon\\.png|assets/index-[A-Za-z0-9_-]+\\.(css|js)")){
                    try {
                        String mime=file.endsWith(".js")?"text/javascript":file.endsWith(".css")?"text/css":
                            file.endsWith(".html")?"text/html":file.endsWith(".svg")?"image/svg+xml":
                            file.endsWith(".webmanifest")?"application/manifest+json":"image/png";
                        InputStream stream=getAssets().open("web/"+file);
                        Map<String,String> headers=new HashMap<>();
                        headers.put("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
                        headers.put("Cache-Control","no-store");
                        headers.put("X-Content-Type-Options","nosniff");
                        return new WebResourceResponse(mime,file.endsWith(".png")?null:"utf-8",200,"OK",headers,stream);
                    }catch(IOException ignored){}
                }
            }
            return new WebResourceResponse("text/plain","utf-8",403,"Blocked",new HashMap<>(),new ByteArrayInputStream(new byte[0]));
        }
    }
    public final class Bridge {
        @JavascriptInterface public void beginScan(){scanUntil=SystemClock.elapsedRealtime()+90000;}
        @JavascriptInterface public void endScan(){
            scanUntil=0;
            runOnUiThread(()->{if(scanUntil==0)cancelCamera();});
        }
        @JavascriptInterface public String directCapability(){return direct.capability();}
        @JavascriptInterface public void beginDirect(String id,String ssid,String password,String hint){
            runOnUiThread(()->{if(web!=null&&!isFinishing())direct.begin(id,ssid,password,hint);});
        }
        @JavascriptInterface public void endDirect(String id){
            if(id!=null)runOnUiThread(()->direct.end(id));
        }
        @JavascriptInterface public void postDirect(String session,String id,String host,String step,String body){
            if(session==null||!session.matches("[0-9a-f-]{36}"))return;
            dispatch(session,id,host,step,body);
        }
        @JavascriptInterface public void post(String id,String host,String step,String body){
            dispatch(null,id,host,step,body);
        }
        private void dispatch(String session,String id,String host,String step,String body){
            if(id==null||!id.matches("[0-9a-f-]{36}")||worker.isShutdown())return;
            worker.execute(()->{
                LanClient.Reply r;
                try { r=session==null?LanClient.post(host,step,body):direct.post(session,host,step,body); }
                catch(Exception ignored){ r=new LanClient.Reply(0,""); }
                final String js="window.myBillAnswer&&window.myBillAnswer("+JSONObject.quote(id)+","+r.status+","+JSONObject.quote(r.text)+")";
                runOnUiThread(()->{if(web!=null&&!isFinishing())web.evaluateJavascript(js,null);});
            });
        }
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("(()=>{const modal=[...document.querySelectorAll('dialog[open]')].pop();if(!modal)return false;modal.dispatchEvent(new Event('cancel',{cancelable:true}));return true})()",closed->{
            if(web!=null&&!"true".equals(closed)){
                if(web.canGoBack())web.goBack();else finish();
            }
        });
    }
    @Override protected void onDestroy(){
        cancelCamera();
        if(direct!=null)direct.end(null);
        worker.shutdownNow();
        if(files!=null)files.close();
        if(web!=null){web.removeJavascriptInterface("MyBillLan");web.removeJavascriptInterface("MyBillFiles");web.destroy();web=null;}
        super.onDestroy();
    }
}
