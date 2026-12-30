using System;
using System.IO;
using System.Text.RegularExpressions;
using System.Web;

internal record Upload(string Name, byte[] Bytes)
{
    const int Limit = 10 * 1024 * 1024;

    internal static Upload? Prompt()
    {
        while (true)
        {
            Console.Write("3. 送信するファイルのフルパス（10 MiB 以下、空欄で SSO 確認のみ）> ");
            var path = Console.ReadLine()?.Trim().Trim('"');
            if (string.IsNullOrWhiteSpace(path)) return null;
            try
            {
                if (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\.\") ||
                    path.StartsWith(@"\\?\") || Path.GetFileName(path).IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                    throw new IOException();
                using var stream = File.OpenRead(path);
                if (stream.Length > Limit)
                {
                    Console.WriteLine("上限を超えています。小さいファイルを指定してください。");
                    continue;
                }
                var bytes = new byte[(int)stream.Length];
                stream.ReadExactly(bytes);
                return new Upload(Path.GetFileName(path), bytes);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
            {
                Console.WriteLine("読み取れません。ファイルのフルパスとアクセス権を確認してください。");
            }
        }
    }

    // 共有リンクの識別子やビュー名をフォルダ名として扱わない。
    internal static (string Site, string Folder)? Resolve(Uri target, Uri page)
    {
        if (page.GetLeftPart(UriPartial.Authority) != target.GetLeftPart(UriPartial.Authority)) return null;
        string path = page.GetComponents(UriComponents.Path | UriComponents.KeepDelimiter, UriFormat.Unescaped);
        var match = Regex.Match(path, @"^/(sites|teams)/[^/]+(?=/)", RegexOptions.IgnoreCase);
        if (!match.Success) return null;
        string site = match.Value;
        var original = Uri.UnescapeDataString(target.AbsolutePath);
        var expected = Regex.Match(original, @"^/(?:[:][f][:]/r/)?(sites|teams)/([^/]+)", RegexOptions.IgnoreCase);
        if (expected.Success && !site.Equals("/" + expected.Groups[1].Value + "/" + expected.Groups[2].Value,
                                            StringComparison.OrdinalIgnoreCase)) return null;
        var alias = Regex.Match(original, @"^/:f:/[st]/([^/]+)/", RegexOptions.IgnoreCase);
        if (alias.Success && !site.EndsWith("/" + alias.Groups[1].Value, StringComparison.OrdinalIgnoreCase))
            return null;
        var requested = HttpUtility.ParseQueryString(target.Query);
        var specified = requested["id"] ?? requested["RootFolder"];
        var query = HttpUtility.ParseQueryString(page.Query);
        var folder = query["id"] ?? query["RootFolder"];
        if (folder == null && !path.EndsWith(".aspx", StringComparison.OrdinalIgnoreCase)
            && !path.Contains("/_layouts/", StringComparison.OrdinalIgnoreCase))
            folder = path;
        folder = folder?.TrimEnd('/');
        if (folder == null || !folder.StartsWith(site + "/", StringComparison.OrdinalIgnoreCase)
            || folder.Contains('\\') || Regex.IsMatch(folder, @"[\x00-\x1f]|//|/\.{1,2}(/|$)")) return null;
        if (specified != null && !folder.Equals(specified.TrimEnd('/'), StringComparison.OrdinalIgnoreCase)) return null;
        return (site, folder);
    }
}
