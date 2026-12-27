import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.*;
import java.nio.file.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.zip.*;

// Test-only APK. Keeps resources.arsc and the dex stored and aligned.
public final class BuildTestApk {
    private static void put(ZipOutputStream zip,ByteArrayOutputStream out,String name,byte[] data)throws Exception{
        ZipEntry e=new ZipEntry(name);
        if(name.equals("resources.arsc")||name.endsWith(".dex")){
            CRC32 crc=new CRC32();
            crc.update(data);
            e.setCrc(crc.getValue());e.setSize(data.length);e.setCompressedSize(data.length);
            e.setMethod(ZipEntry.STORED);
            int offset=out.size()+30+name.getBytes(StandardCharsets.UTF_8).length;
            int padding=(4-offset%4)%4;
            if(padding>0){
                byte[] extra=new byte[4+padding];
                extra[0]=(byte)0xfe;extra[1]=(byte)0xca;extra[2]=(byte)padding;
                e.setExtra(extra);
            }
        }
        zip.putNextEntry(e);
        zip.write(data);
        zip.closeEntry();
    }
    public static void main(String[] args)throws Exception{
        if(args.length!=5)throw new IllegalArgumentException("input, dex, keystore, password file, output");
        ByteArrayOutputStream buffer=new ByteArrayOutputStream();
        try(ZipInputStream input=new ZipInputStream(Files.newInputStream(Path.of(args[0])));
            ZipOutputStream zip=new ZipOutputStream(buffer)){
            ZipEntry file;
            while((file=input.getNextEntry())!=null)if(!file.isDirectory())put(zip,buffer,file.getName().replace('\\','/'),input.readAllBytes());
            put(zip,buffer,"classes.dex",Files.readAllBytes(Path.of(args[1])));
        }
        Path unsigned=Path.of(args[0]).resolveSibling("unsigned.apk");
        Files.write(unsigned,buffer.toByteArray());
        char[] pass=Files.readString(Path.of(args[3])).trim().toCharArray();
        KeyStore ks=KeyStore.getInstance("PKCS12");
        try(InputStream in=Files.newInputStream(Path.of(args[2]))){ks.load(in,pass);}
        PrivateKey key=(PrivateKey)ks.getKey("local-test",pass);
        X509Certificate certificate=(X509Certificate)ks.getCertificate("local-test");
        Arrays.fill(pass,'\0');
        ApkSigner.SignerConfig config=new ApkSigner.SignerConfig.Builder("local-test",key,List.of(certificate)).build();
        File file=new File(args[4]);
        new ApkSigner.Builder(List.of(config)).setInputApk(unsigned.toFile()).setOutputApk(file)
            .setMinSdkVersion(24).setV1SigningEnabled(false).setV2SigningEnabled(true).setV3SigningEnabled(true)
            .setV4SigningEnabled(false).setOtherSignersSignaturesPreserved(false).build().sign();
        ApkVerifier.Result verified=new ApkVerifier.Builder(file).build().verify();
        // Normal verification starts at minSdk 28, which prefers v3.
        ApkVerifier.Result v2=new ApkVerifier.Builder(file).setMinCheckedPlatformVersion(24)
            .setMaxCheckedPlatformVersion(27).build().verify();
        if(!verified.isVerified()||!v2.isVerified()||!v2.isVerifiedUsingV2Scheme()||!verified.isVerifiedUsingV3Scheme()||
           !verified.getSignerCertificates().get(0).equals(certificate)){
            throw new IllegalStateException("Signature verification failed: "+verified.getErrors()+" v2 "+v2.getErrors());
        }
        System.out.println("PASS Android test signature v2 and v3, signer matches this local build");
    }
}
