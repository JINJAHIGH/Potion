using Microsoft.Web.WebView2.Core;
using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Program : Form
{
    const string Title = "SharePoint • Windows SSO / アップロード検証";
    readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    readonly TextBox address = new() {
        Dock = DockStyle.Fill, PlaceholderText = "社内の SharePoint Online 共有 URL を貼り付けてください"
    };
    readonly Button open = new() { Text = "開く", Dock = DockStyle.Fill, Enabled = false };
    readonly Label status = new() {
        Dock = DockStyle.Top, Height = 36, TextAlign = ContentAlignment.MiddleLeft,
        Text = "WebView2 を起動しています…"
    };

    [STAThread]
    static int Main()
    {
        Console.WriteLine("SharePoint Online | Windows SSO 検証");
        Console.WriteLine("承認済みの接続先を指定してください。ID・パスワードは入力しないでください。");
        Uri? url;
        while (true)
        {
            Console.Write("1. SharePoint 共有 URL（空欄で終了）> ");
            var line = Console.ReadLine()?.Trim();
            if (string.IsNullOrEmpty(line)) return 0;
            url = Target(line);
            if (url != null) break;
            Console.WriteLine("https://＜テナント名＞.sharepoint.com/ で始まる URL を入力してください。");
        }

        string? proxy = null;
        while (true)
        {
            Console.Write("2. プロキシ URL（例 http://proxy.example:8090/、空欄で端末の既定）> ");
            var line = Console.ReadLine()?.Trim();
            if (line == null) return 0;
            if (line.Length == 0) break;
            // WebView2 に任意の追加引数や資格情報を渡さない。
            if (Regex.IsMatch(line, @"\Ahttps?://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/?\z")
                && Uri.TryCreate(line, UriKind.Absolute, out var server) && server.Port > 0)
            {
                proxy = server.GetLeftPart(UriPartial.Authority);
                break;
            }
            Console.WriteLine("HTTP または HTTPS のプロキシを入力してください。認証情報やパスは指定できません。");
        }

        var upload = Upload.Prompt();
        if (upload != null)
        {
            Console.WriteLine($"送信先 {url.IdnHost}  |  {upload.Name}（{upload.Bytes.Length:N0} バイト）");
            Console.Write("同名ファイルは確認なしで上書きします。送信しますか？ [y/N] > ");
            if (!string.Equals(Console.ReadLine()?.Trim(), "y", StringComparison.OrdinalIgnoreCase)) return 0;
        }
        Console.WriteLine("WebView2 を起動します。処理が終わるまでこの画面を閉じないでください。");
        ApplicationConfiguration.Initialize();
        using var form = new Program(url, proxy, upload);
        if (upload == null) Application.Run(form);
        else
        {
            // 最初から非表示のまま HWND とメッセージループを用意する。
            form.FormClosed += (_, _) => Application.ExitThread();
            _ = form.Handle;
            _ = form.browser.Handle;
            form.BeginInvoke(form.initialize);
            Application.Run();
        }
        if (upload != null)
        {
            if (!form.finished) Console.WriteLine("送信完了を確認できませんでした。");
            if (!Console.IsInputRedirected)
            {
                Console.Write("Enter で終了します。");
                Console.ReadLine();
            }
            return form.success ? 0 : 1;
        }
        return 0;
    }
    static Uri? Target(string input) =>
        Uri.TryCreate(input.Trim(), UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0
        && uri.IdnHost.EndsWith(".sharepoint.com", StringComparison.OrdinalIgnoreCase)
        && uri.IdnHost.Split('.').Length == 3 ? uri : null;

    readonly Action initialize;
    Program(Uri url, string? proxy, Upload? upload)
    {
        Text = Title;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1080, 740);
        MinimumSize = new Size(660, 440);
        Padding = new Padding(12);
        Font = new Font("Yu Gothic UI", 10);
        var bar = new TableLayoutPanel { Dock = DockStyle.Top, Height = 40, ColumnCount = 2 };
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        bar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 96));
        bar.Controls.Add(address);
        bar.Controls.Add(open);
        Controls.AddRange([browser, status, bar]);
        AcceptButton = open;
        address.Text = url.AbsoluteUri;
        address.ReadOnly = true;
        open.Click += (_, _) => {
            if (Target(address.Text) is not Uri target)
            {
                status.Text = "https://＜テナント名＞.sharepoint.com/ で始まる URL を指定してください。";
                return;
            }
            try { browser.CoreWebView2.Navigate(target.AbsoluteUri); }
            catch (Exception ex) { status.Text = $"移動できませんでした（0x{ex.HResult:X8}）。"; }
        };
        initialize = async () => {
            try
            {
                string profile = Path.Combine(Environment.GetFolderPath(
                    Environment.SpecialFolder.LocalApplicationData), "WebView2SsoTest", "Profile");
                var options = new CoreWebView2EnvironmentOptions {
                    AllowSingleSignOnUsingOSPrimaryAccount = true,
                    AdditionalBrowserArguments = proxy == null ? "" : "--proxy-server=" + proxy
                };
                var environment = await CoreWebView2Environment.CreateAsync(null, profile, options);
                if (IsDisposed) return;
                await browser.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                var core = browser.CoreWebView2;
                if (upload != null)
                {

                    open.Text = "再読込";
                    ConfigureUpload(core, url, upload);
                }
                core.NavigationStarting += (_, e) => {
                    if (background) return;
                    if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) || uri.Scheme != "https")
                    {
                        e.Cancel = true;
                        status.Text = "HTTPS 以外への移動を中止しました。";
                        return;
                    }
                    status.Text = $"接続中   {uri.IdnHost}";
                };
                core.NavigationCompleted += (_, e) => {
                    if (background || e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                    status.Text = e.IsSuccess
                        ? $"{new Uri(core.Source).IdnHost}   HTTP {e.HttpStatusCode}    画面でログイン状態とアカウントを確認してください。"
                        : $"接続失敗   {e.WebErrorStatus}   HTTP {e.HttpStatusCode}";
                };
                var route = proxy == null ? "既定" : "指定あり";
                Text = $"{Title}   |   Windows SSO 設定 ON   |   プロキシ {route}   |   WebView2 {environment.BrowserVersionString}";
                status.Text = "準備完了    初回と再起動後で、サインイン操作の有無を比較してください。";
                open.Enabled = true;
                address.ReadOnly = upload != null;
                address.Focus();
                core.Navigate(url.AbsoluteUri);
            }
            catch (Exception ex)
            {
                if (IsDisposed) return;
                status.Text = $"起動失敗（{ex.GetType().Name} 0x{ex.HResult:X8}）。Runtime と保存先の権限を確認してください。";
                if (upload != null) Finish(status.Text);
            }
        };
        if (upload == null) Shown += (_, _) => initialize();
    }

    bool background, finished, success;
    sealed record SavedFile(string Path, long Length, string? UniqueId, string? Created,
        string? Modified, string? Version, string? ETag, string? Link);
    SavedFile? saved;

    static void PrintFile(SavedFile file, Uri origin)
    {
        static string Display(string? value) => string.IsNullOrWhiteSpace(value)
            ? "取得なし" : Regex.Replace(value, @"\p{Cc}", "");
        Console.WriteLine($"ファイル名  {Path.GetFileName(file.Path)}");
        Console.WriteLine($"保存先      {file.Path}");
        Console.WriteLine($"サイズ      {file.Length:N0} バイト");
        Console.WriteLine($"作成日時    {Display(file.Created)}");
        Console.WriteLine($"更新日時    {Display(file.Modified)}");
        Console.WriteLine($"バージョン  {Display(file.Version)}");
        Console.WriteLine($"ファイルID  {Display(file.UniqueId)}");
        Console.WriteLine($"ETag        {Display(file.ETag)}");

        string link;
        if (!string.IsNullOrWhiteSpace(file.Link) && Uri.TryCreate(origin, file.Link, out var uri)
            && uri.GetLeftPart(UriPartial.Authority) == origin.GetLeftPart(UriPartial.Authority)
            && uri.Fragment.Length == 0 && uri.AbsolutePath != "/")
        {
            link = uri.AbsoluteUri;
            Console.WriteLine("共有リンク（既存のアクセス権）");
        }
        else
        {
            link = origin.GetLeftPart(UriPartial.Authority)
                + string.Join("/", Array.ConvertAll(file.Path.Split('/'), Uri.EscapeDataString));
            Console.WriteLine("共有リンクを取得できなかったため、ファイルの直接 URL を使用します。");
        }
        Console.WriteLine(link);
        try
        {
            Clipboard.SetText(link);
            Console.WriteLine("クリップボードにコピーしました。");
        }
        catch (Exception ex)
        {
            Console.WriteLine($"コピーできませんでした（0x{ex.HResult:X8}）。上の URL を手動でコピーしてください。");
        }
    }

    void Finish(string result)
    {
        if (finished || IsDisposed) return;
        finished = true;
        success = saved != null && result == "成功";
        Console.WriteLine(success ? "アップロード成功。保存先とサイズを確認しました。" : result);
        if (success) PrintFile(saved!, new Uri(address.Text));
        BeginInvoke(Close);
    }

    void ShowForLogin()
    {
        if (Visible || background || finished || IsDisposed) return;
        Console.WriteLine("サインインまたは接続先の確認が必要です。WebView2 を表示します。");
        Show();
        Activate();
    }

    const string Prefix = "資産管理企画部";
    void ConfigureUpload(CoreWebView2 core, Uri target, Upload file)
    {
        bool loaded = false;
        ulong navigation = 0;
        string? stable = null;
        long since = Environment.TickCount64;
        var timer = new System.Windows.Forms.Timer { Interval = 500 };
        FormClosed += (_, _) => timer.Dispose();
        Console.WriteLine("非表示でサインイン状態を確認しています。");
        core.NavigationStarting += (_, e) => {
            if (background)
            {
                e.Cancel = true;
                return;
            }
            loaded = false;
            stable = null;
            navigation = e.NavigationId;
            since = Environment.TickCount64;
        };
        core.NavigationCompleted += (_, e) => {
            if (background || navigation != e.NavigationId) return;
            loaded = e.IsSuccess && e.HttpStatusCode is >= 200 and < 300;
            since = Environment.TickCount64;
            if (!loaded && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                BeginInvoke(ShowForLogin);
        };
        timer.Tick += async (_, _) => {
            if (finished || background) return;
            try
            {
                long elapsed = Environment.TickCount64 - since;
                if (!loaded)
                {
                    if (elapsed > 60000) ShowForLogin();
                    return;
                }
                bool sameHost = Target(core.Source)?.IdnHost == target.IdnHost;
                if (!sameHost || !core.DocumentTitle.StartsWith(Prefix, StringComparison.Ordinal))
                {
                    stable = null;
                    status.Text = "サインイン後、指定された部署のフォルダ画面が表示されるまで待機します。";
                    // 自動認証の途中に表示される一時的なリダイレクトを待つ。
                    if (elapsed >= (sameHost ? 15000 : 4000)) ShowForLogin();
                    return;
                }
                if (Upload.Resolve(target, new Uri(core.Source)) is not { } destination)
                {
                    stable = null;
                    status.Text = "送信先を特定できません。対象フォルダを開いてください。";
                    if (elapsed >= 15000) ShowForLogin();
                    return;
                }
                if (stable != core.Source) { stable = core.Source; return; }
                timer.Stop();
                background = true;
                if (Visible) Hide();
                Console.WriteLine("ページの読み込み完了。現在のページで認証とフォルダを確認しています。");
                string result = await SendAsync(core, stable, destination, file)
                    .WaitAsync(TimeSpan.FromSeconds(120));
                Finish(result);
            }
            catch (TimeoutException)
            {
                Finish("タイムアウト。再試行前に送信先を確認してください。");
            }
            catch (Exception ex)
            {
                Finish($"処理を継続できませんでした（{ex.GetType().Name} 0x{ex.HResult:X8}）。再試行前に送信先を確認してください。");
            }
        };
        timer.Start();
    }

    async Task<string> SendAsync(CoreWebView2 core, string source, (string Site, string Folder) dest, Upload file)
    {
        // ページを移動せず、実行ごとに固有の受け渡し口を作る。ページ全体へのメッセージ配信は使わない。
        using var reader = new StreamReader(typeof(Program).Assembly.GetManifestResourceStream("upload.js")!);
        string key = JsonSerializer.Serialize("__sso_" + Guid.NewGuid().ToString("N"));
        var args = JsonSerializer.Serialize(new {
            site = dest.Site, folder = dest.Folder, name = file.Name, size = file.Bytes.Length
        });
        string guard = $"location.href === {JsonSerializer.Serialize(source)} && document.readyState === 'complete' && document.title.startsWith('{Prefix}')";
        const string changed = "送信対象ページの変更を検出しました。再試行前に送信先を確認してください。";
        async Task<string?> Run(string expression)
        {
            if (finished || IsDisposed || core.Source != source) return null;
            var json = await core.ExecuteScriptAsync($"({guard}) ? ({expression}) : null");
            return JsonSerializer.Deserialize<string>(json);
        }
        string entry = $"window[{key}]";
        if (await Run($"(() => {{ {reader.ReadToEnd()}\n return start({key}, {args}); }})()") != "started")
            return "フォルダ画面で送信処理を開始できませんでした。";
        bool sent = false;
        while (!finished && !IsDisposed)
        {
            await Task.Delay(200);
            string? state = await Run($"{entry}?.state");
            if (state == null) return changed;
            if (state == "pending") continue;
            if (state != "ready" || sent)
            {
                await Run($"(delete {entry}, 'done')");
                if (sent && state.StartsWith('{'))
                {
                    var info = JsonSerializer.Deserialize<SavedFile>(state);
                    if (info == null || info.Path != dest.Folder + "/" + file.Name || info.Length != file.Bytes.Length)
                        return "保存結果が一致しません。送信先を確認してください。";
                    saved = info;
                    return "成功";
                }
                return state;
            }
            Console.WriteLine($"認証・送信先確認済み。送信中 {dest.Folder}");
            const int block = 192 * 1024;
            for (int offset = 0; offset < file.Bytes.Length; offset += block)
            {
                int length = Math.Min(block, file.Bytes.Length - offset);
                string chunk = Convert.ToBase64String(file.Bytes, offset, length);
                if (await Run($"{entry}?.append('{chunk}')") != "ok") return changed;
            }
            sent = true;
            if (await Run($"{entry}?.send()") != "ok") return changed;
        }
        return changed;
    }
}
