using Microsoft.Web.WebView2.Core;
using System;
using System.Drawing;
using System.IO;
using System.Text;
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
            Console.Write("指定した共有リンクのフォルダに自動送信します。続行しますか？ [y/N] > ");
            if (!string.Equals(Console.ReadLine()?.Trim(), "y", StringComparison.OrdinalIgnoreCase)) return 0;
        }
        Console.WriteLine("WebView2 を起動します。処理が終わるまでこの画面を閉じないでください。");
        ApplicationConfiguration.Initialize();
        using var form = new Program(url, proxy, upload);
        Application.Run(form);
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
        Shown += async (_, _) => {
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
                    ConfigureUpload(core, environment, url, upload);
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
                if (!IsDisposed)
                    status.Text = $"起動失敗（{ex.GetType().Name} 0x{ex.HResult:X8}）。Runtime と保存先の権限を確認してください。";
            }
        };
    }

    bool background, finished, success;

    void Finish(string result)
    {
        if (finished) return;
        finished = true;
        success = result == "成功";
        Console.WriteLine(success ? "アップロード成功。保存先とサイズを確認しました。" : result);
        BeginInvoke(Close);
    }

    void ConfigureUpload(CoreWebView2 core, CoreWebView2Environment environment, Uri target, Upload file)
    {
        // 認証画面のスクリプトにファイルを渡さず、専用のローカル文書で同一オリジンの REST を実行する。
        string worker = target.GetLeftPart(UriPartial.Authority) + "/_sso_test_" + Guid.NewGuid().ToString("N");
        using var reader = new StreamReader(typeof(Program).Assembly.GetManifestResourceStream("upload.js")!);
        byte[] html = Encoding.UTF8.GetBytes("<!doctype html><meta charset=utf-8><script>" +
            reader.ReadToEnd() + "</script>");
        bool loaded = false, served = false, sent = false;
        ulong navigation = 0;
        string? stable = null;
        string site = "", folder = "";
        var timer = new System.Windows.Forms.Timer { Interval = 500 };
        FormClosed += (_, _) => timer.Dispose();
        core.AddWebResourceRequestedFilter(worker, CoreWebView2WebResourceContext.Document);
        core.WebResourceRequested += (_, e) => {
            if (background && !served && e.Request.Uri == worker)
            {
                served = true;
                e.Response = environment.CreateWebResourceResponse(new MemoryStream(html), 200, "OK",
                    "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'");
            }
        };
        core.NavigationStarting += (_, e) => {
            if (background)
            {
                if (e.Uri != worker || served) e.Cancel = true;
                return;
            }
            loaded = false;
            stable = null;
            navigation = e.NavigationId;
        };
        core.NavigationCompleted += (_, e) => {
            if (!background)
            {
                if (navigation == e.NavigationId)
                    loaded = e.IsSuccess && e.HttpStatusCode is >= 200 and < 300;
                return;
            }
            if (!e.IsSuccess || !served || core.Source != worker)
            {
                Finish("バックグラウンド画面を準備できませんでした。");
                return;
            }
            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { site, folder, name = file.Name, size = file.Bytes.Length }));
        };
        core.WebMessageReceived += (_, e) => {
            if (!background || !served || finished || e.Source != worker || core.Source != worker) return;
            string result;
            try { result = e.TryGetWebMessageAsString(); }
            catch (ArgumentException) { Finish("応答を確認できませんでした。"); return; }
            if (result == "ready" && !sent)
            {
                sent = true;
                Console.WriteLine($"認証・送信先確認済み。送信中 {folder}");
                core.PostWebMessageAsString(Convert.ToBase64String(file.Bytes));
            }
            else Finish(result);
        };
        timer.Tick += (_, _) => {
            try
            {
                if (background)
                {
                    timer.Stop();
                    Finish("タイムアウト。再試行前に送信先を確認してください。");
                    return;
                }
                if (!loaded) return;
                if (!core.DocumentTitle.StartsWith("資産管理企画部", StringComparison.Ordinal)
                    || Target(core.Source) is not Uri page || page.IdnHost != target.IdnHost)
                {
                    stable = null;
                    status.Text = "サインイン後、指定された部署のフォルダ画面が表示されるまで待機します。";
                    return;
                }
                if (Upload.Resolve(target, page) is not { } destination)
                {
                    stable = null;
                    status.Text = "送信先を特定できません。対象フォルダを開いてください（id または RootFolder が必要です）。";
                    return;
                }
                // SharePoint の画面遷移後にタイトルと URL が揃うまで待つ。
                if (stable != core.Source) { stable = core.Source; return; }
                (site, folder) = destination;
                background = true;
                timer.Interval = 120000;
                Hide();
                Console.WriteLine("ページの読み込み完了。バックグラウンドで認証とフォルダを確認しています。");
                core.Navigate(worker);
            }
            catch (Exception ex)
            {
                timer.Stop();
                Finish($"処理を継続できませんでした（0x{ex.HResult:X8}）。");
            }
        };
        timer.Start();
    }
}
