using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

internal sealed class TextReaderWindow : Form
{
    readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    bool done, success;

    [STAThread]
    static int Main()
    {
        Console.WriteLine("SharePoint Online | 共有リンクのテキスト表示（ファイル専用）");
        if (Connection.Prompt() is not { } input) return 0;
        ApplicationConfiguration.Initialize();
        using var window = new TextReaderWindow { Text = "SharePoint | テキスト表示", ClientSize = new Size(1000,720) };
        window.Controls.Add(window.browser);
        window.FormClosed += (_, _) => Application.ExitThread();
        _ = window.Handle;
        _ = window.browser.Handle;
        window.BeginInvoke(() => window.Start(input.Url, input.Proxy));
        Application.Run();
        if (!Console.IsInputRedirected)
        {
            Console.Write("Enter で終了します。");
            Console.ReadLine();
        }
        return window.success ? 0 : 1;
    }

    void Finish(string message)
    {
        if (done || IsDisposed) return;
        done = true;
        Console.WriteLine(message);
        BeginInvoke(Close);
    }

    async void Start(Uri url, string? proxy)
    {
        try
        {
            Console.WriteLine("非表示でサインイン状態を確認しています。");
            var environment = await Connection.Create(proxy);
            await browser.EnsureCoreWebView2Async(environment);
            var core = browser.CoreWebView2;
            bool reading = false;
            ulong current = 0;
            var timer = new System.Windows.Forms.Timer { Interval = 5000 };
            FormClosed += (_, _) => timer.Dispose();
            timer.Tick += (_, _) => {
                timer.Stop();
                if (!reading && !done) Show();
            };
            core.DownloadStarting += (_, e) => e.Cancel = true;
            core.NavigationStarting += (_, e) => {
                if (reading || !Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) || uri.Scheme != "https")
                {
                    e.Cancel = true;
                    return;
                }
                current = e.NavigationId;
                timer.Stop();
                timer.Start();
            };
            core.NavigationCompleted += async (_, e) => {
                if (reading || done || e.NavigationId != current) return;
                if (Connection.Target(core.Source)?.IdnHost != url.IdnHost) return;
                if (!e.IsSuccess) { Finish($"接続失敗 {e.WebErrorStatus}"); return; }
                if (e.HttpStatusCode == 401 || core.Source.Contains("/_forms/", StringComparison.OrdinalIgnoreCase)) return;
                timer.Stop();
                reading = true;
                Hide();
                try { await ReadFile(url).WaitAsync(TimeSpan.FromSeconds(90)); }
                catch (DecoderFallbackException) { Finish("文字コードを判定できません。"); }
                catch (TimeoutException) { Finish("本文の取得がタイムアウトしました。"); }
                catch (Exception ex) { Finish($"読み込み失敗（{ex.GetType().Name}）。"); }
            };
            // ファイルのプレビューやダウンロードを開始せず、同じホストで認証する。
            var site = Regex.Match(url.AbsolutePath, @"^/(?:\:[a-z]\:/r/)?((?:sites|teams|personal)/[^/]+)", RegexOptions.IgnoreCase);
            var alias = Regex.Match(url.AbsolutePath, @"^/:[a-z]:/s/([^/]+)/", RegexOptions.IgnoreCase);
            var root = site.Success ? site.Groups[1].Value + "/" : alias.Success ? "sites/" + alias.Groups[1].Value + "/" : "";
            core.Navigate(url.GetLeftPart(UriPartial.Authority) + "/" + root);
        }
        catch (Exception ex) { Finish($"起動失敗（0x{ex.HResult:X8}）。"); }
    }

    sealed record Info(string Name, int Length);
    async Task ReadFile(Uri url)
    {
        var core = browser.CoreWebView2;
        using var reader = new StreamReader(typeof(TextReaderWindow).Assembly.GetManifestResourceStream("read.js")!);
        string key = JsonSerializer.Serialize("__read_" + Guid.NewGuid().ToString("N"));
        string origin = JsonSerializer.Serialize(url.GetLeftPart(UriPartial.Authority));
        async Task<string> Run(string expr)
        {
            if (done || IsDisposed || Connection.Target(core.Source)?.IdnHost != url.IdnHost) throw new InvalidOperationException();
            var result = await core.ExecuteScriptAsync($"location.origin === {origin} ? ({expr}) : null");
            return JsonSerializer.Deserialize<string>(result) ?? throw new InvalidDataException();
        }
        var script = reader.ReadToEnd();
        if (await Run($"(() => {{ {script}\n return beginRead({key},{JsonSerializer.Serialize(url.AbsoluteUri)}); }})()") != "started")
            throw new InvalidDataException();
        string state;
        do {
            await Task.Delay(200);
            state = await Run($"window[{key}]?.state");
        } while (state == "pending");
        if (!state.StartsWith('{')) { Finish(Clean(state)); return; }
        var info = JsonSerializer.Deserialize<Info>(state) ?? throw new InvalidDataException();
        if (info.Length is < 0 or > 10485760) throw new InvalidDataException();
        byte[] bytes = new byte[info.Length];
        for (int i = 0; i < bytes.Length; i += 32768)
        {
            var data = Convert.FromBase64String(await Run($"window[{key}].chunk({i},32768)"));
            if (data.Length != Math.Min(32768, bytes.Length-i)) throw new InvalidDataException();
            data.CopyTo(bytes, i);
        }
        string text = Decode(bytes);
        if (text.Contains('\0') || Regex.IsMatch(text, @"^\s*(<!doctype html|<html\b)", RegexOptions.IgnoreCase))
        {
            Finish("バイナリまたは HTML のため表示しません。");
            return;
        }
        Console.OutputEncoding = new UTF8Encoding(false);
        Console.WriteLine($"{Clean(info.Name)}（{info.Length:N0} バイト）");
        Console.WriteLine("----- 本文開始 -----");
        Console.WriteLine(Clean(text));
        success = true;
        Finish("----- 本文終了 -----");
    }

    static string Clean(string text) => Regex.Replace(text, @"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]", "");

    static string Decode(byte[] bytes)
    {
        if (bytes is [0xff,0xfe,..] or [0xfe,0xff,..])
            return new UnicodeEncoding(bytes[0] == 0xfe, false, true).GetString(bytes,2,bytes.Length-2);
        try { return new UTF8Encoding(false,true).GetString(bytes).TrimStart('\uFEFF'); }
        catch (DecoderFallbackException)
        {
            Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
            return Encoding.GetEncoding(932, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback).GetString(bytes);
        }
    }
}
