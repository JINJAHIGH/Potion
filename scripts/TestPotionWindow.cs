// テスト専用Main。配布用ホストには含めない。表示中の他アプリへは入力を送らない。
using System;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class TestPotionWindow
{
    const int DWMWA_NCRENDERING_ENABLED = 1, DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2;
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(
        IntPtr hwnd, int attribute, out int value, int size);

    static string step = "startup";
    static int result = 1;

    static void Check(bool success)
    {
        if (!success) throw new InvalidOperationException();
    }

    static async Task Wait(PotionWindow window, string condition)
    {
        var elapsed = Stopwatch.StartNew();
        while (elapsed.ElapsedMilliseconds < 20000)
        {
            if (await window.View.CoreWebView2.ExecuteScriptAsync("!!(" + condition + ")") == "true") return;
            await Task.Delay(60);
        }
        throw new TimeoutException();
    }

    static async Task Ready(PotionWindow window)
    {
        await Wait(window, @"window===top && location.hostname==='127.0.0.1' && window.chrome?.webview &&
            !document.getElementById('opening') && window.noteEditor?.isEditable &&
            document.querySelector('#status')?.textContent.match(/^(未入力|保存済み)$/) &&
            document.querySelector('#tab-bar.integrated') && !document.querySelector('#window-controls').hidden");
    }

    static async Task Frame(PotionWindow window, bool maximized)
    {
        await Wait(window, @"document.querySelector('#tab-bar').getBoundingClientRect().top===0 &&
            document.querySelector('#window-controls').classList.contains('maximized')===" +
            (maximized ? "true" : "false"));
        Check(window.Visible && window.Enabled && window.View.Enabled && window.Maximized == maximized);
        int offset = window.View.PointToScreen(Point.Empty).Y - window.Bounds.Top;
        Console.WriteLine("FRAME {0} top={1} size={2}x{3}", step, offset, window.Width, window.Height);
        Check(offset == 0 && window.View.Size == window.ClientSize);
        var shape = window.Region;
        int preference, enabled;
        if (DwmGetWindowAttribute(window.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, out preference, sizeof(int)) == 0)
        {
            // 実際の影の濃さはOS設定による。ここでは影を遮る切り抜きがなく、枠が有効なことを確認。
            Check(shape == null && preference == DWMWCP_ROUND);
            if (!maximized)
                Check(DwmGetWindowAttribute(window.Handle, DWMWA_NCRENDERING_ENABLED, out enabled, sizeof(int)) == 0 &&
                    enabled != 0);
        }
        else if (maximized) Check(shape == null);
        else
        {
            int right = window.Width - 1, bottom = window.Height - 1;
            Check(shape != null && !shape.IsVisible(0, 0) && !shape.IsVisible(right, 0) &&
                !shape.IsVisible(0, bottom) && !shape.IsVisible(right, bottom));
            Check(shape.IsVisible(right / 2, 0) && shape.IsVisible(right, bottom / 2) &&
                shape.IsVisible(right / 2, bottom) && shape.IsVisible(0, bottom / 2));
        }
    }

    static async Task Click(PotionWindow window, string id)
    {
        // 実際に前面へ描画されたボタンの中央がクリック範囲に含まれることも調べる。
        var script = @"(()=>{const b=document.getElementById('" + id + @"'),r=b.getBoundingClientRect();
            if(!b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) || b.disabled)return false;
            b.click();return true})()";
        Check(await window.View.CoreWebView2.ExecuteScriptAsync(script) == "true");
    }

    static async Task Edit(PotionWindow window, int number)
    {
        string script = @"(()=>{const n=" + number + @";
            const auto=document.getElementById('auto-save');
            if(auto.checked)auto.click();
            return noteEditor.commands.setContent({type:'doc',content:[
                {type:'pageTitle',content:[{type:'text',text:'試験'+n}]},
                {type:'paragraph',content:[{type:'text',text:'本文'+n}]}]})})()";
        Check(await window.View.CoreWebView2.ExecuteScriptAsync(script) == "true");
        await Wait(window, "document.getElementById('status').textContent==='未保存の変更'");
    }

    static void Shortcut(PotionWindow window, Keys letter)
    {
        // WinFormsのキーイベントだけを模擬する。OSの物理キー入力は対象外。
        var down = typeof(Control).GetMethod("OnKeyDown", BindingFlags.Instance | BindingFlags.NonPublic);
        var up = typeof(Control).GetMethod("OnKeyUp", BindingFlags.Instance | BindingFlags.NonPublic);
        var key = new KeyEventArgs(Keys.Control | letter);
        down.Invoke(window.View, new object[] { key });
        Check(key.Handled && key.SuppressKeyPress);
        up.Invoke(window.View, new object[] { new KeyEventArgs(Keys.Control | letter) });
    }

    static async Task Close(PotionWindow window)
    {
        await Click(window, "window-close");
        var elapsed = Stopwatch.StartNew();
        while (!window.IsDisposed && elapsed.ElapsedMilliseconds < 30000) await Task.Delay(60);
        Check(window.IsDisposed);
    }

    static async Task CheckRows(PotionWindow window, bool maximized)
    {
        await Frame(window, maximized);
        string minimum = maximized ? "1" : "2";
        await Wait(window, @"(()=>{
            const list=document.getElementById('tabs'), area=list.getBoundingClientRect();
            const tabs=[...list.querySelectorAll('.document-tab')];
            const counts=new Map();
            for(const tab of tabs){
                if(Math.abs(tab.offsetWidth-tabs[0].offsetWidth)>1)return false;
                counts.set(tab.offsetTop,(counts.get(tab.offsetTop)||0)+1);
            }
            const rows=counts.size;
            const current=list.querySelector('[aria-selected=true]')?.getBoundingClientRect();
            return tabs.length===5 && rows>=" + minimum + @" && rows<=2 && current &&
                list.scrollHeight===list.clientHeight && (rows===1 || [...counts.values()].join()==='3,2') &&
                current.left>=area.left-1 && current.right<=area.right+1 &&
                current.top>=area.top-1 && current.bottom<=area.bottom+1 &&
                list.clientHeight<=2*tabs[0].offsetHeight+4;
        })()");
    }

    static async Task MultipleRows(PotionWindow window)
    {
        step = "multiple-rows";
        // 画面の広さによらず2行に折り返す幅を作る。
        window.Width = Math.Min(window.Width, 760);
        for (int n = 3; n <= 5; n++)
        {
            await Click(window, "new-tab");
            await Wait(window, "document.querySelectorAll('.document-tab').length===" + n);
            await Edit(window, n);
        }
        Rectangle original = window.Bounds;
        await CheckRows(window, false);
        step = "multiple-rows-maximize";
        await Click(window, "window-maximize");
        await CheckRows(window, true);
        step = "multiple-rows-restore";
        await Click(window, "window-maximize");
        await CheckRows(window, false);
        Check(window.Bounds == original);
        Console.WriteLine("PASS two tab rows and selected tab visible after restore");
    }

    static async Task Detach(PotionWindow parent)
    {
        step = "detach";
        // 実際の右クリックメニューから、ローカルURLのwindow.openとタブ移動を通す。
        Check(await parent.View.CoreWebView2.ExecuteScriptAsync(@"(()=>{
            const tab=document.querySelector('#tabs [aria-selected=true]').closest('.document-tab');
            tab.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
            document.querySelector('#tab-window-menu button').click();
            return true;
        })()") == "true");
        var elapsed = Stopwatch.StartNew();
        PotionWindow child = null;
        while (elapsed.ElapsedMilliseconds < 15000 && child == null)
        {
            await Task.Delay(75);
            foreach (Form form in Application.OpenForms)
            {
                var candidate = form as PotionWindow;
                if (candidate != null && candidate.Popup && candidate != parent &&
                    candidate.View.CoreWebView2 != null) child = candidate;
            }
        }
        Check(child != null && child.Handle != parent.Handle);
        step = "detached-tab-ready";
        await Ready(child);
        step = "detached-received";
        await Wait(child, "document.querySelector('#editor').textContent.includes('本文5') && " +
            "document.querySelectorAll('.document-tab').length===1");
        await Frame(child, false);
        await Wait(parent, "document.querySelectorAll('.document-tab').length===4 && " +
            "!document.querySelector('#editor').textContent.includes('本文5')");
        step = "detached-tab-close";
        await Close(child);
        await Ready(parent);
        await Wait(parent, "document.querySelectorAll('.document-tab').length===4");
        await Frame(parent, false);
        Console.WriteLine("PASS detached window received tab and closed independently");
    }

    static void IntroDrag(PotionFrame splash)
    {
        // マウスイベントから移動要求までを検査する。OSのカーソルは動かさない。
        step = "intro-drag";
        int left = splash.Left;
        using (var intro = new PotionIntro(false, () => splash.Left += 32))
        {
            splash.Controls.Add(intro);
            Action<string, MouseButtons, int> mouse = (name, button, x) =>
                typeof(Control).GetMethod("OnMouse" + name, BindingFlags.Instance | BindingFlags.NonPublic)
                    .Invoke(intro, new object[] { new MouseEventArgs(button, 1, x, 30, 0) });
            int far = 30 + SystemInformation.DragSize.Width;
            mouse("Down", MouseButtons.Right, 30);
            mouse("Move", MouseButtons.Right, far);
            mouse("Up", MouseButtons.Right, far);
            mouse("Down", MouseButtons.Left, 30);
            mouse("Move", MouseButtons.Left, 30);
            mouse("Up", MouseButtons.Left, 30);
            mouse("Move", MouseButtons.Left, far);
            Check(splash.Left == left);
            mouse("Down", MouseButtons.Left, 30);
            mouse("Move", MouseButtons.Left, far);
            mouse("Move", MouseButtons.Left, far + 10);
            mouse("Up", MouseButtons.Left, far + 10);
            Check(splash.Left == left + 32);
        }
        Console.WriteLine("PASS simulated launcher click and drag");
    }

    static async Task<PotionWindow> ReopenFromIntro(WindowSession session, string url)
    {
        string name = @"Local\Potion-Test-" + Guid.NewGuid().ToString("N");
        using (var splash = new PotionFrame())
        using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, name))
        using (var reveal = new EventWaitHandle(false, EventResetMode.ManualReset, name + "-Reveal"))
        using (var shown = new EventWaitHandle(false, EventResetMode.ManualReset, name + "-Shown"))
        {
            splash.Show();
            Environment.SetEnvironmentVariable("POTION_SPLASH", splash.Handle.ToInt64().ToString());
            try
            {
                var window = await session.Open(url.Replace("/#", "/?intro=1#"), false, name);
                Check(await Task.Run(() => ready.WaitOne(20000)));
                IntroDrag(splash);
                step = "intro-reveal";
                reveal.Set();
                Check(await Task.Run(() => shown.WaitOne(5000)));
                Check(window.Visible && window.Bounds == splash.Bounds);
                Console.WriteLine("PASS editor inherited moved launcher bounds");
                return window;
            }
            finally { Environment.SetEnvironmentVariable("POTION_SPLASH", null); }
        }
    }

    static async Task Run(WindowSession session, string url)
    {
        var window = await session.Start(url);
        await Ready(window);
        Rectangle original = window.Bounds;
        await Frame(window, false);
        for (int i = 1; i <= 3; i++)
        {
            step = "maximize-" + i;
            await Click(window, "window-maximize");
            await Frame(window, true);
            step = "restore-" + i;
            await Click(window, "window-maximize");
            await Frame(window, false);
            Check(window.Bounds == original);
        }
        Console.WriteLine("PASS maximize and restore with " +
            (window.Region == null ? "native DWM frame" : "fallback rounded region"));
        step = "Ctrl+K";
        Shortcut(window, Keys.K);
        await Wait(window, "document.querySelector('#page-search[open]') && document.activeElement.id==='search'");
        await window.View.CoreWebView2.ExecuteScriptAsync("document.getElementById('page-search').close()");
        Console.WriteLine("PASS native Ctrl+K opens page search");
        // 未入力のタブは切替時に破棄されるため、最初のタブにも文章を入れる。
        step = "initial-edit";
        await Edit(window, 0);
        step = "new-tab";
        await Click(window, "new-tab");
        await Wait(window, "document.querySelectorAll('.document-tab').length===2");
        step = "edit-tab";
        await Edit(window, 2);
        step = "Ctrl+W";
        Shortcut(window, Keys.W);
        await Wait(window, "document.querySelectorAll('.document-tab').length===1 && " +
            "document.querySelector('#editor').textContent.includes('本文0')");
        Console.WriteLine("PASS native Ctrl+W event");
        step = "edit-window";
        await Edit(window, 1);
        step = "window-close";
        await Close(window);
        step = "reopen";
        window = await ReopenFromIntro(session, url);
        await Ready(window);
        await Frame(window, false);
        await Wait(window, "document.querySelector('#editor').textContent.includes('本文1')");
        step = "reopen-closed-tab";
        await Wait(window, "document.querySelector('#pages .page-row[title=\"試験2\"]')");
        await window.View.CoreWebView2.ExecuteScriptAsync(
            "document.querySelector('#pages .page-row[title=\"試験2\"]').click()");
        await Wait(window, "document.querySelector('#editor').textContent.includes('本文2')");
        Console.WriteLine("PASS window close and reopen");
        await MultipleRows(window);
        await Detach(window);
        step = "close-other-tabs";
        Check(await window.View.CoreWebView2.ExecuteScriptAsync(@"(()=>{
            const tab=document.querySelector('#tabs .document-tab');
            tab.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
            const others=[...document.querySelectorAll('#tab-window-menu button')].find(b=>b.textContent==='他のタブを閉じる');
            if(!others || others.disabled)return false;
            others.click();return true;
        })()") == "true");
        await Wait(window, "document.querySelectorAll('#tabs .document-tab').length===1 && " +
            "document.querySelector('#editor .page-title').textContent==='試験1'");
        step = "add-favorite";
        await Click(window, "page-favorite");
        await Wait(window, "document.querySelector('#favorites .page-row')?.textContent==='試験1'");
        Console.WriteLine("PASS native tab menu and favorite");
        step = "parent-close";
        await Close(window);
    }

    [STAThread]
    static int Main()
    {
        PotionFrame.EnableDpi();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var url = Console.ReadLine();
        var profile = Encoding.UTF8.GetString(Convert.FromBase64String(Console.ReadLine()));
        using (var session = new WindowSession(url, profile))
        using (var starter = new Control())
        {
            starter.CreateControl();
            starter.BeginInvoke(new Action(async delegate
            {
                try { await Run(session, url); result = 0; }
                catch (Exception ex) { Console.WriteLine("FAIL " + step + " " + ex.GetType().Name); }
                finally { session.Stop(); }
            }));
            Application.Run(session);
        }
        return result;
    }
}
