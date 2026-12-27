// Load the production BackupFiles.class with local, in-memory Android picker
// and storage stand-ins. The test cannot open a system file picker or device.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join,resolve,delimiter } from 'node:path'
import { mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync } from 'node:fs'
const tools=process.env.MYBILL_TEST_SDK??resolve('.local/android-build')
const build=readFileSync(join(tools,'latest'),'utf8').trim()
const jdk=process.env.MYBILL_JAVA_HOME??join(tools,'java',readdirSync(join(tools,'java'))[0])
const version=JSON.parse(readFileSync('package.json','utf8')).version
const apk=process.argv[2]??'release/MyBill-'+version+'-android-test.apk'
if(apk!=='--source')assert.ok(readFileSync(join(build,'verified.apk')).equals(readFileSync(apk)))
mkdirSync('.local',{recursive:true})
const base=mkdtempSync(resolve('.local','document-test-'))
const classes=apk==='--source'?base:join(build,'classes')
const framework=join(tools,'android.jar')
const mocks:Record<string,string>={
 'android.net.Uri':`public class Uri{
    private String value;
    public static Uri parse(String value){Uri u=new Uri();u.value=value;return u;}
    public String toString(){return value;}
    public String getScheme(){return value.split(":")[0];}
    public String getAuthority(){return value.split("/")[2];}
 }`,
 'android.content.Intent':`import android.net.Uri;
 public class Intent{
    public String action,type,name;
    public boolean local;
    public int flags;
    public Uri data;
    public Intent(String a){action=a;}
    public Intent addCategory(String s){return this;}
    public Intent addFlags(int v){flags|=v;return this;}
    public Intent setType(String s){type=s;return this;}
    public Intent putExtra(String s,String v){name=v;return this;}
    public Intent putExtra(String s,boolean b){if(!s.equals("android.intent.extra.LOCAL_ONLY"))throw new AssertionError();local=b;return this;}
    public Uri getData(){return data;}
    public int getFlags(){return flags;}
 }`,
 'android.content.SharedPreferences':`public interface SharedPreferences{
    boolean contains(String k);
    String getString(String k,String d);
    Editor edit();
    public interface Editor{
        boolean commit();
        Editor putString(String k,String v);
        Editor clear();
        Editor remove(String k);
    }
 }`,
 'android.app.Activity':`import android.content.*;
    public class Activity{
    public Intent picker;
    public int code;
    public ContentResolver resolver=new ContentResolver();
    public java.util.HashMap<String,String> map=new java.util.HashMap<>();
    public ContentResolver getContentResolver(){return resolver;}
    public SharedPreferences getSharedPreferences(String name,int mode){
      return new SharedPreferences(){
        public boolean contains(String k){return map.containsKey(k);}
        public String getString(String k,String d){return map.getOrDefault(k,d);}
        public Editor edit(){return new Editor(){
          public boolean commit(){return true;}
          public Editor putString(String k,String v){map.put(k,v);return this;}
          public Editor clear(){map.clear();return this;}
          public Editor remove(String k){map.remove(k);return this;}
        };}
      };
    }
    public void runOnUiThread(Runnable task){task.run();}
    public void startActivityForResult(Intent i,int c){picker=i;code=c;}
 }`,
 'android.database.Cursor':`public interface Cursor extends java.lang.AutoCloseable{
    String getString(int index);
    boolean moveToFirst();
    void close();
 }`,
 'android.content.ContentResolver':`import android.net.Uri;
 import android.database.Cursor;
 import java.io.*;
 public class ContentResolver{
    public java.util.Map<String,byte[]> files=new java.util.HashMap<>();
    public boolean corrupt,deny;
    public int grants,releases;
    public void takePersistableUriPermission(Uri tree,int flags){
        if(flags!=3)throw new AssertionError();
        if(deny)throw new SecurityException();
        grants++;
    }
    public void releasePersistableUriPermission(Uri tree,int flags){releases++;}
    public InputStream openInputStream(Uri uri){
        if(deny)throw new SecurityException();
        return new ByteArrayInputStream(files.getOrDefault(uri.toString(),new byte[0]));
    }
    public OutputStream openOutputStream(Uri uri,String mode){
        if(!mode.equals("w"))throw new AssertionError();
        return new ByteArrayOutputStream(){
            @Override public void close(){files.put(uri.toString(),corrupt?new byte[]{97}:toByteArray());}
        };
    }
    public Cursor query(Uri uri,String[] columns,String where,String[] args,String order){
        if(deny)throw new SecurityException();
        return new Cursor(){
          public String getString(int i){String v=uri.toString();return v.substring(v.lastIndexOf("/")+1);}
          public boolean moveToFirst(){return true;}
          public void close(){}
        };
    }
 }`,
 'android.provider.DocumentsContract':`import android.content.ContentResolver;
 import android.net.Uri;
 public class DocumentsContract{
    public static boolean isTreeUri(Uri uri){return uri.toString().contains("/tree/");}
    public static String getTreeDocumentId(Uri uri){return uri.toString().split("/tree/")[1].split("/document/")[0];}
    public static String getDocumentId(Uri uri){return uri.toString().split("/document/")[1];}
    public static Uri buildDocumentUriUsingTree(Uri base,String id){return Uri.parse(base.toString().split("/document/")[0]+"/document/"+id);}
    public static Uri createDocument(ContentResolver resolver,Uri parent,String mime,String filename){
      if(!mime.equals("application/octet-stream")||filename.contains("/"))throw new AssertionError();
      return Uri.parse(parent.toString()+"/"+filename);
    }
    public static boolean deleteDocument(ContentResolver resolver,Uri uri){return resolver.files.remove(uri.toString())!=null;}
 }`
}
const files=Object.entries(mocks).map(([type,body])=>{
  const cut=type.lastIndexOf('.')
  const file=join(base,type.slice(cut+1)+'.java')
  writeFileSync(file,'package '+type.slice(0,cut)+'; '+body)
  return file
})
const run=(program:string,args:string[])=>execFileSync(join(jdk,'bin',program+'.exe'),args,{windowsHide:true,stdio:'inherit'})
if(apk==='--source')run('javac',['--release','11','-encoding','UTF-8','-classpath',framework,'-d',base,'android/BackupFiles.java'])
run('javac',['--release','11','-encoding','UTF-8','-classpath',classes+delimiter+framework,'-d',base,...files,'tests/BackupProbe.java'])
run('java',['-ea','-cp',[base,classes,framework].join(delimiter),'personal.mybill.localtest.BackupProbe'])
