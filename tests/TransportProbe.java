package personal.mybill.localtest;
import java.nio.charset.StandardCharsets;

// Only the integration test uses this class. It never goes into the APK.
public final class TransportProbe {
    public static void main(String[] args)throws Exception{
        if(args.length==0){
            for(String host:new String[]{"127.0.0.1","8.8.8.8","172.32.1.1","::1","10.0.1.256","192.168.1.00","example.invalid"})
                if(LanClient.allowed(host))throw new AssertionError(host);
            for(String host:new String[]{"192.168.99.1","10.100.2.5","172.31.0.2"})
                if(!LanClient.allowed(host))throw new AssertionError(host);
            System.out.println("PASS Android private IP address limits");
            return;
        }
        if(args.length!=2)throw new AssertionError();
        LanClient.Reply answer=LanClient.request("127.0.0.1",Integer.parseInt(args[0]),args[1],
            new String(System.in.readAllBytes(),StandardCharsets.UTF_8));
        System.out.print(answer.status+"\n"+answer.text);
    }
}
