// 本体同梱の画面と通知領域。どちらも親との専用パイプで操作する。
using System;
using System.IO;
using System.Text;

internal static class PotionHost
{
    [STAThread]
    public static int Main()
    {
        string name = Environment.GetEnvironmentVariable("POTION_SHOW_EVENT");
        if (String.IsNullOrEmpty(name)) return WindowSession.Main();
        // WinExeには文字コードを切り替えるコンソールがない。専用パイプだけをUTF-8で開く。
        var utf8 = new UTF8Encoding(false);
        Console.SetIn(new StreamReader(Console.OpenStandardInput(), utf8));
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true });
        var root = Path.GetDirectoryName(typeof(PotionHost).Assembly.Location);
        PotionShell.Resident(File.ReadAllBytes(Path.Combine(root, @"..\..\potion\web\favicon.ico")), name);
        return 0;
    }
}
