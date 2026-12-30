using Microsoft.Web.WebView2.Core;
using System;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

internal static class Connection
{
    internal static (Uri Url, string? Proxy)? Prompt()
    {
        Console.WriteLine("承認済みの接続先を指定してください。ID・パスワードは入力しないでください。");
        Uri? url;
        while (true)
        {
            Console.Write("1. SharePoint 共有 URL（空欄で終了）> ");
            var line = Console.ReadLine()?.Trim();
            if (string.IsNullOrEmpty(line)) return null;
            url = Target(line);
            if (url != null) break;
            Console.WriteLine("https://＜テナント名＞.sharepoint.com/ で始まる URL を入力してください。");
        }

        string? proxy = null;
        while (true)
        {
            Console.Write("2. プロキシ URL（例 http://proxy.example:8090/、空欄で端末の既定）> ");
            var line = Console.ReadLine()?.Trim();
            if (line == null) return null;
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

        return (url, proxy);
    }
    internal static Uri? Target(string input) =>
        Uri.TryCreate(input.Trim(), UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0
        && uri.IdnHost.EndsWith(".sharepoint.com", StringComparison.OrdinalIgnoreCase)
        && uri.IdnHost.Split('.').Length == 3 ? uri : null;

    internal static Task<CoreWebView2Environment> Create(string? proxy)
    {
        string profile = Path.Combine(Environment.GetFolderPath(
            Environment.SpecialFolder.LocalApplicationData), "WebView2SsoTest", "Profile");
        var options = new CoreWebView2EnvironmentOptions {
            AllowSingleSignOnUsingOSPrimaryAccount = true,
            AdditionalBrowserArguments = proxy == null ? "" : "--proxy-server=" + proxy
        };
        return CoreWebView2Environment.CreateAsync(null, profile, options);
    }
}
