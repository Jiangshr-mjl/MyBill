using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("MyBill")]
[assembly: AssemblyProduct("MyBill")]
[assembly: AssemblyDescription("MyBill 本地账本")]
[assembly: AssemblyVersion("0.6.0.0")]
[assembly: AssemblyFileVersion("0.6.0.0")]

internal static class MyBill
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private const string Title = "MyBill · 本地账本";
    private static int port = 4174;
    private static string caption = Title;
    private static string hostArguments = "server\\windows.ts";
    private static string browserArguments = "";
    private static string browserName;
    private static string node;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string windowClass, string text);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    private static string BrowserPath(string browser)
    {
        string tail = browser == "chrome" ? @"Google\Chrome\Application\chrome.exe" : @"Microsoft\Edge\Application\msedge.exe";
        foreach (Environment.SpecialFolder folder in new [] {
            Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles,
            Environment.SpecialFolder.LocalApplicationData })
        {
            string dir = Environment.GetFolderPath(folder);
            if (dir.Length == 0) continue;
            string file = Path.Combine(dir, tail);
            if (File.Exists(file)) return file;
        }
        return null;
    }

    private static string NodePath()
    {
        string drive = Path.GetPathRoot(Root);
        string[] wellKnown = {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs"),
            Path.Combine(drive, "Program Files", "nodejs")
        };
        string paths = String.Join(";",wellKnown) + ";" + Environment.GetEnvironmentVariable("PATH");
        foreach (string raw in paths.Split(';'))
        {
            string dir = raw.Trim().Trim('"');
            if (dir.Length < 3 || dir[1] != ':' || dir[2] != '\\') continue;
            try
            {
                string file = Path.Combine(dir, "node.exe");
                if (!File.Exists(file)) continue;
                FileVersionInfo info = FileVersionInfo.GetVersionInfo(file);
                if (info.FileMajorPart > 24 || (info.FileMajorPart == 24 && info.FileMinorPart >= 13)) return file;
            }
            catch (Exception) { }
        }
        return null;
    }

    // Restrict activation to the fixed app caption and the requested browser.
    // Never open, search or copy a browser profile.
    private static IntPtr Locate()
    {
        IntPtr window = FindWindow("Chrome_WidgetWin_1", caption);
        if (window == IntPtr.Zero) return window;
        uint pid;
        GetWindowThreadProcessId(window, out pid);
        try
        {
            using (Process browser = Process.GetProcessById((int)pid))
                if (String.Equals(browser.ProcessName, browserName, StringComparison.OrdinalIgnoreCase)) return window;
        }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        return IntPtr.Zero;
    }

    private static void Reveal(IntPtr window)
    {
        if (IsIconic(window)) ShowWindowAsync(window, 9); // SW_RESTORE
        SetForegroundWindow(window);
    }

    private static int Error(int code, string message)
    {
#if WINDOW_TEST
        File.AppendAllText(Path.Combine(Root,"window-test.log"),code+" "+message+Environment.NewLine);
#else
        MessageBox.Show(message, "MyBill", MessageBoxButtons.OK, MessageBoxIcon.Information);
#endif
        return code;
    }

    private static int Open(string browser)
    {
        var options = new ProcessStartInfo(node,hostArguments);
        options.WorkingDirectory = Root;
        options.UseShellExecute = false;
        options.CreateNoWindow = true;
        options.WindowStyle = ProcessWindowStyle.Hidden;
        options.RedirectStandardInput = true;
        options.RedirectStandardOutput = true;
        options.RedirectStandardError = true;
        using (Process host = Process.Start(options))
        {
            try
            {
                host.BeginErrorReadLine();
                var message = host.StandardOutput.ReadLineAsync();
                if (!message.Wait(12000))
                    return Error(11, "启动用时过长，请稍后重试。");
                if (message.Result == "MyBill/1 busy")
                    return Error(12, "本机端口 4174 正在使用。若之前用命令窗口启动了 MyBill，请先关闭那个启动窗口，再双击桌面图标。");
                if (message.Result != "MyBill/1 ready " + port)
                    return Error(13, "无法启动本机服务。请检查 MyBill 文件夹是否完整，以及 Node.js 版本是否为 24.13 或更新。");
                IntPtr window = Locate();
                if (window == IntPtr.Zero)
                {
                    // Edge and Chrome may hand off to a running browser. Follow
                    // the top-level app window, never the life of the browser.
                    var view = new ProcessStartInfo(browser, browserArguments + "--app=http://127.0.0.1:" + port + "/?desktop");
                    view.WorkingDirectory = Root;
                    view.UseShellExecute = false;
                    using (Process opened = Process.Start(view))
                    {
                        var start = Stopwatch.StartNew();
                        while (start.ElapsedMilliseconds < 30000 && !host.HasExited)
                        {
                            window = Locate();
                            if (window != IntPtr.Zero) break;
                            Thread.Sleep(125);
                        }
#if WINDOW_TEST
                        if (window == IntPtr.Zero && !opened.HasExited)
                            File.AppendAllText(Path.Combine(Root,"window-test.log"), "Test window: "+opened.MainWindowTitle+Environment.NewLine);
#endif
                    }
                }
                if (window == IntPtr.Zero)
                    return Error(14, "未检测到账本窗口。请确认浏览器已经完成首次设置，再双击 MyBill。");
                Reveal(window);
                uint owner;
                GetWindowThreadProcessId(window, out owner);
                while (IsWindow(window))
                {
                    uint current;
                    GetWindowThreadProcessId(window, out current);
                    if (current != owner) break;
                    if (host.WaitForExit(350))
                        return Error(15,"本机服务已停止，已保存的记录仍在当前浏览器中。请重新双击 MyBill。");
                }
                return 0;
            }
            finally
            {
                // Closing the pipe lets the child release both the local HTTP
                // listener and any explicitly enabled receiver. Never kill a browser.
                try { host.StandardInput.Close(); } catch (IOException) { }
                if (!host.WaitForExit(4000) && !host.HasExited)
                    try { host.Kill(); } catch (InvalidOperationException) { }
            }
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--direct-host")
        {
            try { return DirectHost.Start(); } catch (Exception) { return 2; }
        }
        try
        {
            string requested = args.Length > 0 ? args[0] : "--edge";
#if WINDOW_TEST
            // This branch is compiled only into the temporary test executable.
            if (args.Length != 2 || !Int32.TryParse(args[1],out port) || port < 10240 || port > 65535) return 2;
            caption += " · " + port;
            hostArguments += " --test " + port;
            string profile = Path.Combine(Root, "test-profile-" + port);
            browserArguments = "--user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check --disable-sync --disable-extensions --disable-background-networking --disable-component-update --disable-default-apps ";
#else
            if (args.Length > 1) return 2;
#endif
            if (requested != "--edge" && requested != "--chrome") return 2;
            string browser = BrowserPath(requested.Substring(2));
            if (browser == null && args.Length == 0) browser = BrowserPath("chrome");
            if (browser == null) return Error(8, "找不到指定的 Edge 或 Chrome 浏览器。请使用之前记账的浏览器。");
            browserName = Path.GetFileNameWithoutExtension(browser);
            using (var gate = new Mutex(false, @"Local\MyBill.Window." + port))
            {
                var wait = Stopwatch.StartNew();
                while (true)
                {
                    try { if (gate.WaitOne(100)) break; } catch (AbandonedMutexException) { break; }
                    IntPtr window = Locate();
                    if (window != IntPtr.Zero) { Reveal(window); return 0; }
                    if (wait.ElapsedMilliseconds > 6000)
                        return Error(9,"另一个 MyBill 窗口正在启动或已在其他浏览器打开，请稍候。");
                }
                try
                {
                    if (!File.Exists(Path.Combine(Root,@"server\windows.ts")) || !File.Exists(Path.Combine(Root,@"dist\index.html")))
                        return Error(7, "请先完整解压 MyBill，保留同目录中的程序文件。放到桌面时请选择“发送到桌面快捷方式”。");
                    node = NodePath();
                    if (node == null) return Error(10,"MyBill 需要本机安装 Node.js 24.13 或更新版本。安装后可直接双击桌面图标。");
                    return Open(browser);
                }
                finally { gate.ReleaseMutex(); }
            }
        }
        catch (Exception)
        {
            return Error(16,"MyBill 启动失败。请检查本机浏览器、Node.js 和程序文件，保留原浏览器中的数据。");
        }
    }
}
