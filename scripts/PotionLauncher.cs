// 配布先に一度だけ置く。共有先の列挙も本体の起動も描画スレッドでは行わない。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Potion.exe")]
[assembly: AssemblyProduct("Potion")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal static class PotionLauncher
{
    static string Latest(string folder)
    {
        Version latest = null;
        string target = null;
        foreach (var path in Directory.EnumerateFiles(folder, "Potion_v*.exe"))
        {
            var match = Regex.Match(Path.GetFileName(path), @"^Potion_v([0-9]+\.[0-9]+\.[0-9]+)\.exe\z",
                                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            Version version;
            if (match.Success && Version.TryParse(match.Groups[1].Value, out version) &&
                (latest == null || version > latest))
            {
                latest = version;
                target = path;
            }
        }
        if (target == null) throw new FileNotFoundException("Potion_vX.Y.Z.exe が見つかりません。");
        return target;
    }

    static Process Start(string name, IntPtr splash)
    {
        string folder, localRoot;
        using (var paths = new StreamReader(typeof(PotionLauncher).Assembly.GetManifestResourceStream("paths.txt")))
        {
            folder = paths.ReadLine();
            localRoot = paths.ReadLine();
        }
        var start = new ProcessStartInfo(Latest(folder)) {
            UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = folder
        };
        var env = start.EnvironmentVariables;
        env["POTION_LAUNCHER"] = Application.ExecutablePath;
        env["POTION_READY_EVENT"] = name;
        env["POTION_SPLASH"] = splash.ToInt64().ToString();
        env["PYINSTALLER_RESET_ENVIRONMENT"] = "1";
        // 共有先にDLLやブラウザーのプロファイルを展開しない。
        if (!String.IsNullOrEmpty(localRoot) && !localRoot.StartsWith(@"\\") &&
            !localRoot.StartsWith("C:", StringComparison.OrdinalIgnoreCase))
        {
            var work = Path.Combine(localRoot, Environment.UserName, ".potion-local");
            try
            {
                if (new DriveInfo(Path.GetPathRoot(localRoot)).DriveType == DriveType.Fixed)
                {
                    Directory.CreateDirectory(work);
                    if ((File.GetAttributes(work) & FileAttributes.ReparsePoint) == 0)
                        env["POTION_LOCAL"] = env["TEMP"] = env["TMP"] = work;
                }
            }
            catch (UnauthorizedAccessException) { }
            catch (IOException) { }
        }
        return Process.Start(start);
    }

    static bool Dark()
    {
        try {
            return Object.Equals(0, Microsoft.Win32.Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", 1));
        } catch (Exception) { return false; }
    }

    static async Task Launch(Form screen, PotionIntro intro)
    {
        string name = @"Local\Potion-Start-" + Guid.NewGuid().ToString("N");
        IntPtr handle = screen.Handle;
        using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, name))
        using (var reveal = new EventWaitHandle(false, EventResetMode.ManualReset, name + "-Reveal"))
        using (var shown = new EventWaitHandle(false, EventResetMode.ManualReset, name + "-Shown"))
        using (var body = await Task.Run(() => Start(name, handle)))
        {
            // 既に常駐していれば本体は既存画面に転送して終了する。
            var elapsed = Stopwatch.StartNew();
            while (!ready.WaitOne(0))
            {
                if (body.HasExited) return;
                // 完了通知に未対応の旧版本体だけが残っていても起動画面を残さない。
                if (elapsed.Elapsed > TimeSpan.FromMinutes(3)) return;
                await Task.Delay(50);
            }
            var done = new TaskCompletionSource<bool>();
            intro.Finish(() => done.TrySetResult(true));
            await done.Task;
            reveal.Set();
            // 本体をすぐ背後に配置してから閉じる。別アプリが手前ならそのままにする。
            await Task.Run(() => shown.WaitOne(1500));
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length == 1 && args[0] == "--host")
        {
            // 画面と通知領域も同じ配布用Potion.exeで動作し、実装は版ごとの本体から受け取る。
            // 本体が用意した展開先と専用パイプだけを使い、引数からファイルを読み込まない。
            try {
                string root = Environment.GetEnvironmentVariable("POTION_HOST_ROOT");
                if (!Console.IsInputRedirected || !Path.IsPathRooted(root) ||
                    !Path.GetFileName(root).StartsWith("_MEI", StringComparison.Ordinal)) return 1;
                var assembly = Assembly.LoadFrom(Path.Combine(root, "window", "PotionWindow.exe"));
                return (int)assembly.EntryPoint.Invoke(null, null);
            } catch (Exception) { return 1; }
        }
        try
        {
            PotionFrame.EnableDpi();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
            using (var screen = new PotionFrame { Icon = icon, Text = "Potion.exe", TopMost = true })
            {
                var intro = new PotionIntro(Dark());
                screen.Controls.Add(intro);
                bool finished = false;
                screen.FormClosing += delegate(object sender, FormClosingEventArgs e) {
                    if (!finished && e.CloseReason == CloseReason.UserClosing) {
                        e.Cancel = true;
                        screen.WindowState = FormWindowState.Minimized;
                    }
                };
                Exception failure = null;
                screen.Shown += async delegate {
                    screen.TopMost = false;
                    try { await Launch(screen, intro); }
                    catch (Exception error) { failure = error; }
                    finally { finished = true; screen.Close(); }
                };
                Application.Run(screen);
                if (failure != null) throw failure;
            }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show("Potionを起動できません。リリース先と実行権限を確認してください。\n" +
                error.Message, "Potion", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
