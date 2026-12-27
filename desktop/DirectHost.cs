using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Windows.Devices.WiFiDirect;
using Windows.Security.Credentials;

// Child of the loopback server. It owns only one temporary group, has no
// application database or HTTP access, and never edits drivers, ICS or firewall.
internal static class DirectHost
{
    private static readonly ManualResetEvent Done = new ManualResetEvent(false);
    private static int result = 2;
#if !DIRECT_PROBE
    private static volatile bool failed;
#endif
    private static StreamWriter output;

    private static void Emit(string status)
    {
        output.WriteLine(status);
        output.Flush();
    }

    private static bool IsPrivate(byte[] bytes)
    {
        return bytes.Length == 4 && (bytes[0] == 10 ||
            (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31) ||
            (bytes[0] == 192 && bytes[1] == 168));
    }

    // Refuse an existing group and ambiguous interfaces. Do not assume the
    // ICS default address: Windows can assign a different private subnet.
    private static string Address()
    {
        var hosts = new HashSet<string>();
        foreach (NetworkInterface adapter in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (adapter.OperationalStatus != OperationalStatus.Up ||
                adapter.Description.IndexOf("Wi-Fi Direct", StringComparison.OrdinalIgnoreCase) < 0) continue;
            foreach (var address in adapter.GetIPProperties().UnicastAddresses)
                if (address.Address.AddressFamily == AddressFamily.InterNetwork &&
                    IsPrivate(address.Address.GetAddressBytes())) hosts.Add(address.Address.ToString());
        }
        if (hosts.Count > 1) throw new InvalidOperationException();
        foreach (string host in hosts) return host;
        return null;
    }

#if DIRECT_PROBE
    // Compiled only by the pipe test. No WinRT object is created in this build.
    private static void Run(string ssid, string pass)
    {
        Emit("READY 192.168.137.1");
        Done.WaitOne(615000);
        result = 0;
    }
#else
    private static void Run(string ssid, string pass)
    {
        if (Address() != null) { Emit("FAIL BUSY"); return; }
        var publisher = new WiFiDirectAdvertisementPublisher();
        publisher.StatusChanged += (sender, args) => {
            if (args.Status == WiFiDirectAdvertisementPublisherStatus.Aborted ||
                args.Status == WiFiDirectAdvertisementPublisherStatus.Stopped) failed = true;
        };
        var ad = publisher.Advertisement;
        ad.IsAutonomousGroupOwnerEnabled = true;
        var legacy = ad.LegacySettings;
        legacy.IsEnabled = true;
        legacy.Ssid = ssid;
        legacy.Passphrase = new PasswordCredential { Password = pass };
        if (Done.WaitOne(0)) return;
        var clock = Stopwatch.StartNew();
        try
        {
            publisher.Start();
            string host = null;
            while (!Done.WaitOne(host == null ? 180 : 950))
            {
                if (failed || publisher.Status == WiFiDirectAdvertisementPublisherStatus.Aborted ||
                    publisher.Status == WiFiDirectAdvertisementPublisherStatus.Stopped)
                    { Emit("FAIL RADIO"); return; }
                if (host == null)
                {
                    if (clock.ElapsedMilliseconds > 14000) { Emit("FAIL NO_IP"); return; }
                    if (publisher.Status != WiFiDirectAdvertisementPublisherStatus.Started) continue;
                    host = Address();
                    if (host == null) continue;
                    if (legacy.Ssid != ssid) { Emit("FAIL NAME"); return; }
                    Emit("READY " + host);
                }
                else if (host != Address()) { Emit("FAIL LOST"); return; }
                if (clock.ElapsedMilliseconds > 615000) return;
            }
            result = 0;
        }
        finally
        {
            try { publisher.Stop(); } catch (Exception) { }
            GC.KeepAlive(publisher);
        }
    }
#endif

    private static void Serve()
    {
        try
        {
            output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII);
            var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
            string line = input.ReadLine();
            if (line == null || line.Length > 96) return;
            Match request = Regex.Match(line, @"\AMYBILL-DIRECT-1 (DIRECT-MB-MyBill-[A-F0-9]{8}) ([A-F0-9]{24})\z");
            if (!request.Success) { Emit("FAIL INPUT"); return; }
            var end = new Thread(() => {
                try { input.Read(); } catch (IOException) { }
                finally { Done.Set(); }
            });
            end.IsBackground = true;
            end.Start();
            Run(request.Groups[1].Value, request.Groups[2].Value);
        }
        catch (Exception)
        {
            try { Emit("FAIL UNAVAILABLE"); } catch (Exception) { }
        }
    }

    public static int Start()
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return 2;
        var owner = new Thread(Serve);
        owner.SetApartmentState(ApartmentState.MTA);
        owner.Start();
        owner.Join();
        return result;
    }
}
