// Python側の保管庫とループバックサーバーを使う、Potion専用のWindows画面。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Potion")]
[assembly: System.Reflection.AssemblyProduct("Potion")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal sealed class WindowSession : ApplicationContext
{
    private readonly List<PotionWindow> windows = new List<PotionWindow>();
    private readonly Control dispatch = new Control();
    private readonly string home;
    private readonly string profile;
    private readonly string origin;
    private bool stopping;
    internal CoreWebView2Environment Environment { get; private set; }

    internal WindowSession(string url, string folder)
    {
        var target = new Uri(url);
        if (target.Scheme != "http" || target.Host != "127.0.0.1" || target.UserInfo != "" ||
            target.AbsolutePath != "/" || target.Fragment.Length < 20 || !Path.IsPathRooted(folder))
            throw new ArgumentException();
        origin = target.GetLeftPart(UriPartial.Authority);
        home = origin + "/" + target.Fragment;
        profile = folder;
        dispatch.CreateControl();
    }

    internal bool Local(string value)
    {
        Uri u;
        return Uri.TryCreate(value, UriKind.Absolute, out u) && u.UserInfo == "" &&
            u.Scheme == "http" && u.GetLeftPart(UriPartial.Authority) == origin && u.AbsolutePath == "/";
    }

    internal async Task<PotionWindow> Open(string url, bool popup, string intro = null)
    {
        if (stopping || windows.Count >= 32 || !Local(url)) throw new InvalidOperationException();
        var window = new PotionWindow(this, popup);
        windows.Add(window);
        window.FormClosed += delegate { windows.Remove(window); };
        window.Activated += delegate { windows.Remove(window); windows.Add(window); };
        try
        {
            if (String.IsNullOrEmpty(intro)) window.Show();
            else window.Prepare(intro);
            await window.Initialize();
            if (!popup) window.View.CoreWebView2.Navigate(url);
            return window;
        }
        catch
        {
            window.Finish();
            throw;
        }
    }

    internal async Task<PotionWindow> Start(string url)
    {
        var loader = System.Environment.GetEnvironmentVariable("POTION_WEBVIEW2_LOADER");
        if (String.IsNullOrEmpty(loader)) loader = Path.GetDirectoryName(typeof(WindowSession).Assembly.Location);
        CoreWebView2Environment.SetLoaderDllFolderPath(loader);
        Environment = await CoreWebView2Environment.CreateAsync(null, profile);
        return await Open(url, false, System.Environment.GetEnvironmentVariable("POTION_READY_EVENT"));
    }

    internal void Stop()
    {
        if (stopping) return;
        stopping = true;
        foreach (var window in windows.ToArray()) window.Finish();
        dispatch.Dispose();
        ExitThread();
    }

    private async void Command(string action)
    {
        if (stopping) return;
        if (action == "stop") { Stop(); return; }
        if (action != "show" && action != "open") return;
        try
        {
            var current = windows.LastOrDefault(w => !w.Popup && !w.IsDisposed);
            if (action == "show" && current != null) current.WindowAction("show");
            else await Open(home, false);
        }
        catch { Reply("open-failed"); }
    }

    private void Listen()
    {
        try
        {
            string line;
            while ((line = Console.ReadLine()) != null)
                dispatch.BeginInvoke(new Action<string>(Command), line);
        }
        catch (IOException) { }
        catch (InvalidOperationException) { return; }
        // 本体が終了した場合だけ、このセッションのウィンドウをすべて閉じる。
        try { dispatch.BeginInvoke(new Action(Stop)); }
        catch (InvalidOperationException) { }
    }

    private static void Reply(string status)
    {
        try { Console.WriteLine(status); Console.Out.Flush(); }
        catch (IOException) { }
    }

    [STAThread]
    public static int Main()
    {
        PotionFrame.EnableDpi();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            // 起動URLは引数・環境変数・ログに残さず、親の専用パイプから受け取る。
            var url = Console.ReadLine();
            var folder = Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine()));
            using (var session = new WindowSession(url, folder))
            {
                session.dispatch.BeginInvoke(new Action(async delegate
                {
                    try
                    {
                        await session.Start(url);
                        Reply("ready");
                        new Thread(session.Listen) { IsBackground = true }.Start();
                    }
                    catch { Reply("failed"); session.Stop(); }
                }));
                Application.Run(session);
            }
            return 0;
        }
        catch { Reply("failed"); return 1; }
    }
}

internal sealed class PotionWindow : PotionFrame
{
    private readonly WindowSession session;
    internal readonly WebView2 View = new WebView2();
    internal readonly bool Popup;
    private bool loaded, finished, held, searchHeld;
    private string intro;
    private bool revealing;

    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [StructLayout(LayoutKind.Sequential)]
    private struct ScreenRect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out ScreenRect rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);

    protected override bool ShowWithoutActivation { get { return revealing; } }

    internal async void Prepare(string name)
    {
        intro = name;
        // 非表示でもWebView2の初期化に必要な親ハンドルを用意する。
        CreateHandle();
        // 初回のスクリプトが失敗した場合にも、エラーを隠したままにしない。
        await Task.Delay(90000);
        if (intro != null && !IsDisposed) Reveal();
    }

    private async void Reveal()
    {
        if (intro == null || finished) return;
        string name = intro;
        intro = null;
        EventWaitHandle ready, reveal, shown;
        if (!EventWaitHandle.TryOpenExisting(name, out ready)) { Show(); return; }
        using (ready)
        {
            if (!EventWaitHandle.TryOpenExisting(name + "-Reveal", out reveal)) { Show(); return; }
            using (reveal)
            {
                ready.Set();
                await Task.Run(() => reveal.WaitOne(6000));
            }
        }
        if (finished || IsDisposed) return;
        long value;
        long.TryParse(Environment.GetEnvironmentVariable("POTION_SPLASH"), out value);
        var splash = new IntPtr(value);
        ScreenRect rect;
        // 起動画面の直下に置く。読み込み中に切り替えたアプリの前には出さない。
        revealing = true;
        Opacity = 0;
        if (IsIconic(splash)) WindowState = FormWindowState.Minimized;
        else if (GetWindowRect(splash, out rect))
            Bounds = Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
        Show();
        const uint noMoveSizeActivate = 0x0001 | 0x0002 | 0x0010;
        if (!SetWindowPos(Handle, splash, 0, 0, 0, 0, noMoveSizeActivate))
            SetWindowPos(Handle, new IntPtr(1), 0, 0, 0, 0, noMoveSizeActivate);
        Opacity = 1;
        revealing = false;
        if (EventWaitHandle.TryOpenExisting(name + "-Shown", out shown))
            using (shown) shown.Set();
    }

    internal PotionWindow(WindowSession owner, bool popup)
    {
        session = owner;
        Popup = popup;
        Text = "Potion.exe";
        View.Dock = DockStyle.Fill;
        View.Margin = Padding.Empty;
        Controls.Add(View);
        Resize += delegate { State(); };
        Activated += delegate { State(); };
        View.KeyDown += delegate(object sender, KeyEventArgs e)
        {
            if (e.KeyData == (Keys.Control | Keys.K))
            {
                e.Handled = e.SuppressKeyPress = true;
                if (!searchHeld) Post("{\"type\":\"search-page\"}");
                searchHeld = true;
                return;
            }
            if (!e.Control || e.Shift || e.KeyCode != Keys.W) return;
            e.Handled = e.SuppressKeyPress = true;
            if (!held) Post("{\"type\":\"close-tab\"}");
            held = true;
        };
        View.KeyUp += delegate(object sender, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.W) held = false;
            if (e.KeyCode == Keys.K) searchHeld = false;
        };
        Deactivate += delegate { held = searchHeld = false; };
    }

    internal async Task Initialize()
    {
        await View.EnsureCoreWebView2Async(session.Environment);
        var core = View.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.IsWebMessageEnabled = true;
        core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (!session.Local(e.Uri)) e.Cancel = true;
        };
        core.DocumentTitleChanged += delegate {
            if (IsDisposed) return;
            string title = core.DocumentTitle;
            Text = title.EndsWith(" — Potion", StringComparison.Ordinal) ? title + ".exe" : "Potion.exe";
        };
        core.WebMessageReceived += Message;
        core.NewWindowRequested += NewWindow;
        core.WindowCloseRequested += delegate { if (!IsDisposed) BeginInvoke(new Action(Close)); };
        core.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess && session.Local(core.Source)) {
                if (Visible && Form.ActiveForm == this) View.Focus();
                State();
            }
            else if (intro != null) Reveal();
        };
    }

    private void Post(string json)
    {
        if (IsDisposed || finished || View.IsDisposed || View.CoreWebView2 == null) return;
        try
        {
            if (session.Local(View.CoreWebView2.Source)) View.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch (InvalidOperationException) { }
        catch (System.Runtime.InteropServices.COMException) { }
    }

    private void State()
    {
        Post("{\"type\":\"window\",\"maximized\":" + (Maximized ? "true" : "false") + "}");
    }

    private void Message(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!session.Local(e.Source) || !session.Local(View.CoreWebView2.Source)) return;
        string action;
        try { action = e.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        switch (action)
        {
            case "editor-ready": Reveal(); return;
            case "state": loaded = true; State(); return;
            case "closed": BeginInvoke(new Action(Finish)); return;
            case "move": case "top": case "top-left": case "top-right":
            case "bottom": case "bottom-left": case "bottom-right": case "left": case "right":
            case "toggle": case "minimize": case "close":
                // WebView2のコールバック中にWindowsの移動ループへ入らない。
                BeginInvoke(new Action(delegate
                {
                    if (IsDisposed || finished) return;
                    WindowAction(action);
                    State();
                }));
                break;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!finished && loaded)
        {
            e.Cancel = true;
            Post("{\"type\":\"request-close\"}");
        }
        base.OnFormClosing(e);
    }

    internal void Finish()
    {
        if (finished || IsDisposed) return;
        finished = true;
        Close();
    }

    private async void NewWindow(object sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        using (var wait = e.GetDeferral())
        {
            e.Handled = true;
            Form child = null;
            try
            {
                if (session.Local(e.Uri))
                {
                    var window = await session.Open(e.Uri, true);
                    child = window;
                    e.NewWindow = window.View.CoreWebView2;
                }
                else if (e.Uri == "about:blank" || e.Uri == "")
                {
                    // 図の別画面だけは通常のウィンドウ枠を使う。親ページへ戻せるよう同じ環境で開く。
                    var view = new WebView2 { Dock = DockStyle.Fill };
                    var form = new Form { Text = "図の編集 — Potion", Icon = Icon, Width = 1100, Height = 760 };
                    child = form;
                    form.Controls.Add(view);
                    form.Show(this);
                    await view.EnsureCoreWebView2Async(session.Environment);
                    var core = view.CoreWebView2;
                    core.Settings.AreHostObjectsAllowed = core.Settings.IsWebMessageEnabled = false;
                    core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs a)
                        { a.Cancel = a.Uri != "about:blank"; };
                    core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs a)
                        { a.Handled = true; };
                    core.WindowCloseRequested += delegate { if (!form.IsDisposed) form.BeginInvoke(new Action(form.Close)); };
                    e.NewWindow = core;
                }
                else
                {
                    Uri target;
                    if (e.IsUserInitiated && Uri.TryCreate(e.Uri, UriKind.Absolute, out target) &&
                        (target.Scheme == "http" || target.Scheme == "https" || target.Scheme == "mailto"))
                        Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
                }
            }
            catch { if (child != null) child.Dispose(); }
        }
    }
}
