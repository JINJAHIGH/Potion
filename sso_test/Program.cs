using System;
using System.Drawing;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Program : Form
{
    const string Title = "SharePoint • Windows SSO 検証";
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

        Console.WriteLine("WebView2 を起動します。検証中はこのウィンドウを閉じないでください。");
        ApplicationConfiguration.Initialize();
        Application.Run(new Program(url, proxy));
        return 0;
    }
    static Uri? Target(string input) =>
        Uri.TryCreate(input.Trim(), UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0
        && uri.IdnHost.EndsWith(".sharepoint.com", StringComparison.OrdinalIgnoreCase)
        && uri.IdnHost.Split('.').Length == 3 ? uri : null;

    Program(Uri url, string? proxy)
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
                core.NavigationStarting += (_, e) => {
                    if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) || uri.Scheme != "https")
                    {
                        e.Cancel = true;
                        status.Text = "HTTPS 以外への移動を中止しました。";
                        return;
                    }
                    status.Text = $"接続中   {uri.IdnHost}";
                };
                core.NavigationCompleted += (_, e) => {
                    if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                    status.Text = e.IsSuccess
                        ? $"{new Uri(core.Source).IdnHost}   HTTP {e.HttpStatusCode}    画面でログイン状態とアカウントを確認してください。"
                        : $"接続失敗   {e.WebErrorStatus}   HTTP {e.HttpStatusCode}";
                };
                var route = proxy == null ? "既定" : "指定あり";
                Text = $"{Title}   |   Windows SSO 設定 ON   |   プロキシ {route}   |   WebView2 {environment.BrowserVersionString}";
                status.Text = "準備完了    初回と再起動後で、サインイン操作の有無を比較してください。";
                open.Enabled = true;
                address.ReadOnly = false;
                address.Focus();
                open.PerformClick();
            }
            catch (Exception ex)
            {
                if (!IsDisposed)
                    status.Text = $"起動失敗（{ex.GetType().Name} 0x{ex.HResult:X8}）。Runtime と保存先の権限を確認してください。";
            }
        };
    }
}
