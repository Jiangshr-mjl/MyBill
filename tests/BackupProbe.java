package personal.mybill.localtest;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class BackupProbe {
    static final String base="content://com.android.externalstorage.documents";
    static final String tree=base+"/tree/primary:Documents/Backup";
    static final String key=base+"/document/primary:Keys/Test.key";
    static final String file="MyBill-2026-12-26-0123456789abcdeffedcba9876543210.billbak";
    static final String sample="TEST".repeat(54000);
    static final Activity owner=new Activity();
    static final ArrayBlockingQueue<String[]> results=new ArrayBlockingQueue<>(5);
    static BackupFiles start(){return new BackupFiles(owner,(id,status,data)->results.add(new String[]{id,status,data}));}
    static BackupFiles files=start();
    static String run(String action,JSONObject args,String body,String pick,int flags,String expect)throws Exception{
        String id=UUID.randomUUID().toString();
        assert files.start(id,action,args.toString(),body.length());
        assert !files.start(id,action,args.toString(),body.length());
        assert !files.append("other","abc");
        for(int i=0;i<body.length();i+=49152)assert files.append(id,body.substring(i,Math.min(body.length(),i+49152)));
        files.execute(id);
        if(pick!=null){
            Intent intent=owner.picker;
            assert intent.local;
            assert intent.action.equals("android.intent.action."+(action.equals("choose")?"OPEN_DOCUMENT_TREE":
                body.isEmpty()?"OPEN_DOCUMENT":"CREATE_DOCUMENT"));
            intent.data=Uri.parse(pick);
            intent.flags=flags;
            files.result(owner.code+1,-1,intent);
            assert results.isEmpty();
            files.result(owner.code,pick.isEmpty()?0:-1,intent);
        }
        String[] received=results.poll(6,TimeUnit.SECONDS);
        assert received!=null:"missing reply: "+action;
        assert received[0].equals(id)&&received[1].equals(expect):action+" expected "+expect+" got "+received[1];
        String value=received[2];
        if(expect.equals("ok")&&action.matches("load|readKey|readBackup")){
            int length=Integer.parseInt(value);
            StringBuilder data=new StringBuilder();
            for(int i=0;i<length;i+=49152)data.append(files.take(id,i));
            value=data.toString();
            assert value.length()==length;
            assert files.take("not-the-job",0).isEmpty();
        }
        files.finish(id);
        assert files.take(id,0).isEmpty();
        return value;
    }
    public static void main(String[] args)throws Exception{
        try{
            JSONObject empty=new JSONObject();
            String id=UUID.randomUUID().toString();
            assert !files.start(id,"readKey","{}",1);
            assert !files.start(id,"write","{}",100);
            assert !files.start(id,"writeKey","{}",50000);
            run("readBackup",empty,"","",0,"cancel");
            run("readKey",empty,"","content://other-provider/document/test.key",0,"local");
            run("choose",empty,"",tree,1,"permission");
            run("choose",empty,"",base+"/tree/primary:",3,"local");
            assert owner.resolver.grants==0&&owner.map.size()==0;
            String name="MyBill-Recovery-111122223333444455556666.key";
            JSONObject keyArgs=new JSONObject().put("name",name);
            String recovery="{\"synthetic\":\"independent\"}";
            run("writeKey",keyArgs,recovery,key,0,"ok");
            run("writeKey",keyArgs,recovery,key,0,"exists");
            assert run("readKey",empty,"",key,0,"ok").equals(recovery);
            run("choose",empty,"",base+"/tree/primary:Keys",3,"separate");
            assert owner.map.size()==0;
            System.out.println("PASS F1 system picker cancellation, local-only, no root/cloud, one-time key, no overwrites");
            String token=new JSONObject(run("choose",empty,"",tree,3,"ok")).getString("token");
            assert owner.resolver.grants==1;
            run("writeKey",keyArgs,recovery,base+"/document/primary:Documents/Backup/k.key",0,"separate");
            JSONObject meta=new JSONObject().put("name",file).put("token",token);
            assert !files.start(id,"write",new JSONObject().put("token",token).put("name","../"+file).toString(),1);
            String sha=run("write",meta,sample,null,0,"ok");
            assert sha.length()==64;
            assert !owner.map.toString().contains("synthetic");
            files.close();files=start();
            assert run("load",meta,"",null,0,"ok").equals(sample);
            assert owner.resolver.grants==1;
            run("write",meta,sample,null,0,"exists");
            owner.resolver.deny=true;
            run("load",meta,"",null,0,"permission");
            owner.resolver.deny=false;
            System.out.println("PASS F2 saved folder only, 216000 ASCII bytes via chunked bridge, reopen, denial, no persisted private key");
            meta.put("sha","0".repeat(64));
            run("remove",meta,"",null,0,"missing");
            meta.put("sha",sha);
            String ref=tree+"/document/primary:Documents/Backup/"+file;
            byte[] original=owner.resolver.files.get(ref);
            owner.resolver.files.put(ref,new byte[]{116});
            run("remove",meta,"",null,0,"missing");
            assert owner.resolver.files.containsKey(ref);
            owner.resolver.files.put(ref,original);
            run("remove",meta,"",null,0,"ok");
            assert !owner.resolver.files.containsKey(ref);
            owner.resolver.corrupt=true;
            run("write",meta,sample,null,0,"verify");
            assert !owner.map.containsKey(file);
            run("release",meta,"",null,0,"ok");
            run("load",meta,"",null,0,"permission");
            assert owner.map.size()==0&&owner.resolver.releases==1;
            assert owner.resolver.files.containsKey(key);
            run("choose",empty,"",tree,3,"ok");
            run("choose",empty,"",tree+"2",3,"ok");
            assert owner.resolver.releases==2;
            System.out.println("PASS F3 modified files not retired, failed write never indexed, folder revocation, interrupted picker recovery");
        }finally{files.close();}
    }
}
