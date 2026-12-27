// Windows からの .md / potion:// 起動専用。既存の画面へはパスか共有IDだけを渡す。
using System;
using System.Diagnostics;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class PotionOpen
{
    private static bool Forward(string mapping, string value)
    {
        try
        {
            using (var map = MemoryMappedFile.OpenExisting(mapping, MemoryMappedFileRights.ReadWrite))
            using (var view = map.CreateViewAccessor(0, 128 * 1024, MemoryMappedFileAccess.ReadWrite))
            using (var mutex = Mutex.OpenExisting(mapping + "-Lock"))
            {
                try
                {
                    if (!mutex.WaitOne(2000)) throw new TimeoutException();
                }
                catch (AbandonedMutexException) { }
                try
                {
                    if (view.ReadByte(0) != 1) return false;
                    var data = Encoding.UTF8.GetBytes(value + "\n\0");
                    int end = 1, count = 0;
                    while (end < view.Capacity && view.ReadByte(end) != 0)
                        if (view.ReadByte(end++) == 10) count++;
                    if (count >= 32 || end + data.Length > view.Capacity)
                        throw new InvalidOperationException();
                    view.WriteArray(end, data, 0, data.Length);
                    return true;
                }
                finally { mutex.ReleaseMutex(); }
            }
        }
        catch (FileNotFoundException) { return false; }
        catch (WaitHandleCannotBeOpenedException) { return false; }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length != 2 || Regex.IsMatch(args[1], "[\"\\x00-\\x1f]")) return 2;
        bool link = args[0] == "link";
        string value = args[1];
        if (link)
        {
            if (!Regex.IsMatch(value, @"\Apotion://open/POT-[a-f0-9]{32}(-[a-f0-9]{32})?/?\z",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return 2;
        }
        else if (args[0] != "md" || !Regex.IsMatch(value, @"\A([a-zA-Z]:\\|\\\\)") ||
                 !value.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) return 2;
        try
        {
            using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Jinjahigh\Potion\Capabilities"))
            {
                string exe = (string)key.GetValue("Executable");
                string mapping = (string)key.GetValue("Queue");
                if (!Regex.IsMatch(mapping, @"\ALocal\\Potion-Show-[a-f0-9]{32}-Files\z")) return 2;
                if (Forward(mapping, value)) return 0;
                // 本体が未起動の場合だけ、登録したEXEを直接起動する。
                var start = new ProcessStartInfo(exe, (link ? "--open-link " : "-- ") + "\"" + value + "\"");
                start.UseShellExecute = false;
                start.CreateNoWindow = true;
                using (Process.Start(start)) { }
                return 0;
            }
        }
        catch (Exception)
        {
            MessageBox.Show("Potion を開けませんでした。設定から起動先を再登録してください。", "Potion");
            return 1;
        }
    }
}
