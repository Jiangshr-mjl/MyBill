package personal.mybill.localtest;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.webkit.JavascriptInterface;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

// Only picker-returned local documents and the one selected local tree.
// Keys are transferred in memory; no key document URI is persisted. The
// WebView sees no absolute paths or content-provider URIs.
public final class BackupFiles {
    interface Listener {void done(String id,String status,String data);}
    private static final int FLAGS=Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final int MAX=48*1024*1024,KEY=16*1024,BLOCK=48*1024;
    private static final String AUTO="MyBill-\\d{4}-\\d\\d-\\d\\d-[0-9a-f]{32}\\.billbak";
    private static final String LOCAL="com.android.externalstorage.documents";
    private final Activity activity;
    private final SharedPreferences directory;
    private final ContentResolver resolver;
    private final Listener listener;
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private volatile Job active;
    private String recentKeyParent;
    private int request=1200;
    private static final class Job {
        final String id,action,token,name,sha;
        final int size,limit;
        final StringBuilder data=new StringBuilder();
        volatile String result;
        int request;
        boolean sent;
        Job(String id,String action,JSONObject args,int size){
            this.id=id;this.action=action;this.size=size;
            token=args.optString("token","");name=args.optString("name","");sha=args.optString("sha","");
            limit=action.endsWith("Key")?KEY:MAX;
        }
        boolean writing(){return action.equals("writeKey")||action.equals("export")||action.equals("write");}
    }
    BackupFiles(Activity owner,Listener listener){
        activity=owner;
        this.listener=listener;
        directory=owner.getSharedPreferences("mybill-local-backups",Activity.MODE_PRIVATE);
        resolver=owner.getContentResolver();
    }
    private static final class Failure extends IOException{
        final String reason;
        Failure(String reason){this.reason=reason;}
    }
    private static void require(boolean ok,String error)throws Failure{if(!ok)throw new Failure(error);}
    private static boolean uuid(String s){return s!=null&&s.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");}
    @JavascriptInterface public synchronized boolean start(String id,String action,String args,int size){
        if(active!=null||io.isShutdown()||!uuid(id)||args==null||args.length()>512||action==null||
           !action.matches("readKey|readBackup|writeKey|export|choose|write|load|remove|release"))return false;
        try{
            Job j=new Job(id,action,new JSONObject(args),size);
            if(size<0||size>j.limit||j.writing()!=(size>0))return false;
            if(action.equals("writeKey")&&!j.name.matches("MyBill-Recovery-[0-9a-f]{24}\\.key"))return false;
            if(action.equals("export")&&!j.name.matches("MyBill-Export-\\d{4}-\\d\\d-\\d\\d-[0-9a-f]{8}\\.billbak"))return false;
            if(action.matches("write|load|remove|release")&&(!uuid(j.token)||(!action.equals("release")&&!j.name.matches(AUTO))))return false;
            if(action.equals("remove")&&!j.sha.matches("[a-f0-9]{64}"))return false;
            active=j;return true;
        }catch(Exception e){return false;}
    }
    @JavascriptInterface public synchronized boolean append(String id,String piece){
        Job j=active;
        if(j==null||j.sent||!j.id.equals(id)||piece==null||piece.length()>BLOCK||j.data.length()+piece.length()>j.size)return false;
        for(int i=0;i<piece.length();i++)if(piece.charAt(i)<32||piece.charAt(i)>126)return false;
        j.data.append(piece);
        return true;
    }
    @JavascriptInterface public synchronized String take(String id,int offset){
        Job j=active;
        if(j==null||!j.id.equals(id)||j.result==null||offset<0||offset>=j.result.length())return "";
        return j.result.substring(offset,Math.min(offset+BLOCK,j.result.length()));
    }
    @JavascriptInterface public synchronized void finish(String id){
        if(active!=null&&active.id.equals(id))active=null;
    }
    @JavascriptInterface public synchronized void execute(String id){
        Job j=active;
        if(j==null||!j.id.equals(id)||j.sent)return;
        j.sent=true;
        if(j.size!=j.data.length()){answer(j,"failed","");return;}
        if(j.action.matches("write|load|remove|release"))dispatch(j,null,0);
        else activity.runOnUiThread(()->pick(j));
    }
    private void pick(Job j){
        if(active!=j)return;
        try{
            Intent intent;
            if(j.action.equals("choose")){
                intent=new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                intent.addFlags(FLAGS|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
            }else{
                intent=new Intent(j.writing()?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType(j.writing()?"application/octet-stream":"*/*");
                if(j.writing())intent.putExtra(Intent.EXTRA_TITLE,j.name);
            }
            intent.putExtra(Intent.EXTRA_LOCAL_ONLY,true);
            if(++request>60000)request=1200;
            j.request=request;
            activity.startActivityForResult(intent,request);
        }catch(RuntimeException e){answer(j,"failed","");}
    }
    void result(int code,int result,Intent data){
        Job j=active;
        if(j==null||j.request==0||code!=j.request)return;
        j.request=0;
        if(result!=Activity.RESULT_OK||data==null||data.getData()==null){answer(j,"cancel","");return;}
        dispatch(j,data.getData(),data.getFlags());
    }
    void close(){active=null;io.shutdownNow();}
    private void answer(Job j,String status,String data){
        activity.runOnUiThread(()->{if(active==j)listener.done(j.id,status,data);});
    }
    private void dispatch(Job j,Uri uri,int flags){
        if(io.isShutdown())return;
        io.execute(()->{
            try{
                if(active!=j)return;
                String value=perform(j,uri,flags);
                answer(j,"ok",value);
            }catch(Failure e){answer(j,e.reason,"");}
             catch(SecurityException e){answer(j,"permission","");}
             catch(Exception e){answer(j,"failed","");}
        });
    }
    private static void local(Uri uri,boolean tree)throws Failure{
        require(uri!=null&&"content".equals(uri.getScheme()),"local");
        String provider=uri.getAuthority();
        require(LOCAL.equals(provider)||(!tree&&("com.android.providers.downloads.documents".equals(provider)
            ||"com.android.providers.media.documents".equals(provider))),"local");
    }
    private String name(Uri uri)throws IOException{
        try(Cursor c=resolver.query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
            require(c!=null&&c.moveToFirst()&&c.getString(0)!=null,"missing");
            return c.getString(0);
        }
    }
    private String read(Uri uri,int max)throws IOException{
        try(InputStream stream=resolver.openInputStream(uri);ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
            require(stream!=null,"missing");
            byte[] part=new byte[32768];
            for(int n;(n=stream.read(part))!=-1;){
                require(buffer.size()+n<=max,"large");
                for(int i=0;i<n;i++)require(part[i]>=32&&part[i]<=126,"failed");
                buffer.write(part,0,n);
            }
            require(buffer.size()>0,"missing");
            return buffer.toString("US-ASCII");
        }
    }
    private static String sha(String value)throws Exception{
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.US_ASCII));
        StringBuilder hex=new StringBuilder();
        for(byte b:digest)hex.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
        return hex.toString();
    }
    private String write(Job j,Uri uri)throws Exception{
        String data=j.data.toString();
        // A save picker must return a newly created, empty file.
        try(InputStream current=resolver.openInputStream(uri)){
            require(current!=null&&current.read()==-1,"exists");
        }
        require(active==j,"cancel");
        try(OutputStream out=resolver.openOutputStream(uri,"w")){
            require(out!=null,"failed");
            out.write(data.getBytes(StandardCharsets.US_ASCII));out.flush();
        }
        String stored=read(uri,j.limit);
        require(data.equals(stored),"verify");
        return sha(stored);
    }
    private String choose(Job j,Uri tree,int flags)throws Exception{
        local(tree,true);
        require(DocumentsContract.isTreeUri(tree)&&(flags&FLAGS)==FLAGS,"permission");
        String root=DocumentsContract.getTreeDocumentId(tree);
        require(root!=null&&!root.endsWith(":")&&!root.endsWith("/"),"local");
        require(!root.equals(recentKeyParent),"separate");
        String label=name(DocumentsContract.buildDocumentUriUsingTree(tree,root));
        String token=UUID.randomUUID().toString();
        require(active==j,"cancel");
        // A process can die between a picker result and the web store commit.
        // An explicit new pick must still work after such an interruption.
        String previous=directory.getString("tree","");
        resolver.takePersistableUriPermission(tree,FLAGS);
        if(!directory.edit().clear().putString("tree",tree.toString()).putString("token",token).commit()){
            resolver.releasePersistableUriPermission(tree,FLAGS);
            throw new Failure("permission");
        }
        if(!previous.isEmpty()&&!previous.equals(tree.toString())){
            try{resolver.releasePersistableUriPermission(Uri.parse(previous),FLAGS);}catch(SecurityException ignored){}
        }
        return new JSONObject().put("token",token).put("label",label).toString();
    }
    private String perform(Job j,Uri picked,int flags)throws Exception{
        if(j.action.equals("choose"))return choose(j,picked,flags);
        if(picked!=null){
            local(picked,false);
            if(j.action.endsWith("Key")&&LOCAL.equals(picked.getAuthority())){
                // Best-effort separation for the local storage picker. Neither
                // the selected key nor its directory is saved between launches.
                String id=DocumentsContract.getDocumentId(picked);
                int slash=id.lastIndexOf('/');
                if(slash>0)recentKeyParent=id.substring(0,slash);
            }
            if(j.writing()){
                if(j.action.equals("writeKey")&&LOCAL.equals(picked.getAuthority())&&directory.contains("tree")){
                    String root=DocumentsContract.getTreeDocumentId(Uri.parse(directory.getString("tree","")));
                    require(!DocumentsContract.getDocumentId(picked).startsWith(root+"/"),"separate");
                }
                return write(j,picked);
            }
            j.result=read(picked,j.limit);
            return Integer.toString(j.result.length());
        }
        if(j.action.equals("release")&&!j.token.equals(directory.getString("token","")))return "";
        require(j.token.equals(directory.getString("token","")),"permission");
        Uri tree=Uri.parse(directory.getString("tree",""));
        local(tree,true);
        if(j.action.equals("release")){
            try{resolver.releasePersistableUriPermission(tree,FLAGS);}catch(SecurityException ignored){}
            require(directory.edit().clear().commit(),"failed");
            return "";
        }
        String root=DocumentsContract.getTreeDocumentId(tree);
        Uri parent=DocumentsContract.buildDocumentUriUsingTree(tree,root);
        if(j.action.equals("write")){
            require(!directory.contains(j.name),"exists");
            Uri child=DocumentsContract.createDocument(resolver,parent,"application/octet-stream",j.name);
            require(child!=null&&LOCAL.equals(child.getAuthority())&&DocumentsContract.isTreeUri(child)&&
                root.equals(DocumentsContract.getTreeDocumentId(child)),"failed");
            // Document IDs are provider-issued identifiers, not filenames.
            String documentId=DocumentsContract.getDocumentId(child);
            String display=name(child);
            require(!root.equals(documentId)&&(display.equals(j.name)||display.equals(j.name+".bin")),"failed");
            String checked=write(j,child);
            require(directory.edit().putString(j.name,checked).putString("id-"+j.name,documentId)
                .putString("name-"+j.name,display).commit(),"failed");
            return checked;
        }
        String hash=directory.getString(j.name,null);
        String documentId=directory.getString("id-"+j.name,null);
        require(hash!=null&&documentId!=null&&!root.equals(documentId),"missing");
        Uri doc=DocumentsContract.buildDocumentUriUsingTree(tree,documentId);
        require(name(doc).equals(directory.getString("name-"+j.name,null)),"missing");
        String stored=read(doc,MAX);
        require(hash.equals(sha(stored)),"missing");
        if(j.action.equals("load")){
            j.result=stored;
            return Integer.toString(stored.length());
        }
        require(active==j&&j.action.equals("remove")&&hash.equals(j.sha),"missing");
        require(DocumentsContract.deleteDocument(resolver,doc),"failed");
        require(directory.edit().remove(j.name).remove("id-"+j.name).remove("name-"+j.name).commit(),"failed");
        return "";
    }
}
