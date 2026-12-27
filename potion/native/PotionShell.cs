// Potionの起動演出と通知領域。描画の帰属はlicenses/animation-NOTICE.txt。
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Windows.Forms;
using System.Diagnostics;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class PotionShell
{
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr arg);
    delegate bool EnumProc(IntPtr window, IntPtr arg);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);

    static HashSet<IntPtr> Windows()
    {
        var found = new HashSet<IntPtr>();
        EnumWindows(delegate(IntPtr window, IntPtr arg) {
            var title = new StringBuilder(256); GetWindowText(window, title, title.Capacity);
            if (title.ToString() != "Potion" && !title.ToString().EndsWith(" — Potion")) return true;
            uint id; GetWindowThreadProcessId(window, out id);
            try { using (var process = Process.GetProcessById((int)id)) {
                if (process.ProcessName == "msedge") found.Add(window);
            }} catch (ArgumentException) { }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    // VBA2SRC (MIT) / OpenAI Codex (Apache-2.0) 由来の水中描画。
    // Potionのロゴと名称へ変更。licenses/animation-NOTICE.txtを参照。
    const int OceanWidth = 320, OceanHeight = 144;
    static float Sin(float x) { return (float)Math.Sin(x); }
    static float Cos(float x) { return (float)Math.Cos(x); }
    static float Exp(float x) { return (float)Math.Exp(x); }
    static float Clamp(float x) { return Math.Max(0f, Math.Min(1f, x)); }
    // 色成分は0～255に収め、明るい部分がオーバーフローで暗転するのを防ぐ。
    static byte Channel(float x) { return (byte)Math.Max(0f, Math.Min(255f, x)); }
    static float Random(ref uint seed)
    {
        // 同じ初期値から粒子を配置し、時刻を進めても位置関係が飛ばないようにする。
        seed = unchecked(seed * 1664525u + 1013904223u);
        return (float)seed / (float)uint.MaxValue;
    }
    // 粒子の中心ほど濃く、輪郭ほど薄くなる円形の光を重ねる。
    static void Glow(byte[] pixels, float x, float y, float radius, float alpha)
    {
        for (int row = (int)Math.Floor(y - radius); row <= (int)(y + radius); row++)
            for (int col = (int)Math.Floor(x - radius); col <= (int)(x + radius); col++)
            {
                float dx = col - x, dy = row - y;
                float d = (dx * dx + dy * dy) / (radius * radius);
                if (d >= 1 || col < 0 || row < 0 || col >= OceanWidth || row >= OceanHeight) continue;
                float opacity = alpha * ((1 - d) * (1 - d));
                int p = (row * OceanWidth + col) * 3;
                pixels[p] = Channel(pixels[p] + (156 - pixels[p]) * opacity);
                pixels[p + 1] = Channel(pixels[p + 1] + (207 - pixels[p + 1]) * opacity);
                pixels[p + 2] = Channel(pixels[p + 2] + (203 - pixels[p + 2]) * opacity);
            }
    }

    // ── 8. 背景：水面の波、差し込む光、漂う粒子 ────────────────────
    public static byte[] Ocean(double seconds)
    {
        byte[] pixels = new byte[OceanWidth * OceanHeight * 3];
        FillOcean(pixels, seconds);
        return pixels;
    }
    static void FillOcean(byte[] pixels, double seconds)
    {
        float t = (float)seconds;
        // 深さによる減衰と複数の波を組み合わせ、各画素の明るさを決める。
        for (int row = 0; row < OceanHeight; row++)
        {
            float y = row, ambient = Exp(-y / 81f);
            for (int col = 0; col < OceanWidth; col++)
            {
                float x = col, u = (x - 188f) / (73f + 1.14f * y);
                float beam = Math.Max(Cos(21f * u + .47f * t + Sin(8f * u - t * .3f)), 0f);
                beam = (beam * beam) * (beam * beam) * beam;
                float wave = Sin(x * .09f + y * .68f + t * .77f
                           + 1.4f * Sin(x * .046f - y * .2f - t * .35f));
                float glow = Exp(-u * u * .9f);
                float light = ambient * (.44f + .56f * glow + beam * .44f
                            + Math.Max(wave, 0f) * Exp(-y / 12f));
                int p = (row * OceanWidth + col) * 3;
                pixels[p] = Channel(3f + 44f * light);
                pixels[p + 1] = Channel(13f + 113f * light);
                pixels[p + 2] = Channel(26f + 93f * light + ambient * 13f);
            }
        }
        // 奥行きごとに速さ・半径・濃さを変えた138個の粒子を流す。
        uint seed = 61317;
        for (int i = 0; i < 138; i++)
        {
            float depth = Random(ref seed);
            float x = (Random(ref seed) * 320f + t * (1f + depth * 5f)) % 320f;
            float y = (Random(ref seed) * 144f + t * depth * 2f) % 144f;
            Glow(pixels, x, y, .7f + depth, .18f + .5f * depth);
        }
        // 左側を暗くして起動案内を読みやすくする。570成分は190画素分。
        for (int row = 0; row < OceanHeight; row++)
            for (int i = 0; i < 570; i++)
            {
                int p = row * OceanWidth * 3 + i;
                pixels[p] = Channel(pixels[p] * (.2f + .8f * Clamp((i - 240f) / 330f)));
            }
    }

    // ── 9. ピクセル描画：文字セル・ANSI・端末フォントを使わない ─────
    public sealed class Renderer : IDisposable
    {
        readonly byte[] pixels = new byte[OceanWidth * OceanHeight * 3];
        readonly byte[] bitmapPixels = new byte[OceanWidth * OceanHeight * 4];
        readonly Bitmap ocean = new Bitmap(OceanWidth, OceanHeight, PixelFormat.Format32bppPArgb);
        readonly Font titleFont = new Font("Segoe UI", 34, FontStyle.Bold, GraphicsUnit.Pixel);
        readonly Font messageFont = new Font("Yu Gothic UI", 17, FontStyle.Regular, GraphicsUnit.Pixel);
        readonly Font hintFont = new Font("Segoe UI", 13, FontStyle.Regular, GraphicsUnit.Pixel);
        readonly SolidBrush titleBrush = new SolidBrush(Color.FromArgb(234, 176, 109));
        readonly SolidBrush textBrush = new SolidBrush(Color.FromArgb(250, 239, 211));
        readonly SolidBrush hintBrush = new SolidBrush(Color.FromArgb(150, 187, 190));
        readonly StringFormat textFormat = new StringFormat(StringFormat.GenericTypographic);

        public void Draw(Graphics graphics, Size size, double seconds, Image bottle)
        {
            if (size.Width <= 0 || size.Height <= 0) return;
            FillOcean(pixels, seconds);
            for (int p = 0, q = 0; p < pixels.Length; p += 3, q += 4)
            {
                bitmapPixels[q] = pixels[p + 2]; bitmapPixels[q + 1] = pixels[p + 1];
                bitmapPixels[q + 2] = pixels[p]; bitmapPixels[q + 3] = 255;
            }
            BitmapData data = ocean.LockBits(new Rectangle(0, 0, OceanWidth, OceanHeight),
                ImageLockMode.WriteOnly, PixelFormat.Format32bppPArgb);
            try
            {
                for (int row = 0; row < OceanHeight; row++)
                    Marshal.Copy(bitmapPixels, row * OceanWidth * 4,
                        IntPtr.Add(data.Scan0, row * data.Stride), OceanWidth * 4);
            }
            finally { ocean.UnlockBits(data); }

            GraphicsState state = graphics.Save();
            try
            {
                graphics.Clear(Color.FromArgb(3, 10, 24));
                // 任意の表示サイズでも縦横比を保ち、文字やロゴを引き伸ばさない。
                float scale = Math.Min(size.Width / 800f, size.Height / 480f);
                graphics.TranslateTransform((size.Width - 800 * scale) / 2, (size.Height - 480 * scale) / 2);
                graphics.ScaleTransform(scale, scale);
                graphics.InterpolationMode = InterpolationMode.HighQualityBilinear;
                graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
                using (ImageAttributes edges = new ImageAttributes())
                {
                    edges.SetWrapMode(WrapMode.TileFlipXY);
                    graphics.DrawImage(ocean, new Rectangle(0, 0, 800, 480), 0, 0,
                        OceanWidth, OceanHeight, GraphicsUnit.Pixel, edges);
                }
                float fade = Clamp(((float)seconds - .72f) / 2f);
                fade = fade * fade * (3f - 2f * fade);
                using (var attributes = new ImageAttributes()) {
                    var matrix = new ColorMatrix(); matrix.Matrix33 = fade;
                    attributes.SetColorMatrix(matrix);
                    graphics.InterpolationMode = InterpolationMode.NearestNeighbor;
                    graphics.DrawImage(bottle, new Rectangle(510,150,180,180), 0,0,bottle.Width,bottle.Height,GraphicsUnit.Pixel,attributes);
                }
                graphics.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                graphics.DrawString("Potion", titleFont, titleBrush, 50, 190, textFormat);
                graphics.DrawString("Potionを起動しています", messageFont, textBrush, 52, 247, textFormat);
                graphics.DrawString("Esc: skip", hintFont, hintBrush, 22, 447, textFormat);
            }
            finally { graphics.Restore(state); }
        }
        public void Dispose()
        {
            ocean.Dispose(); titleFont.Dispose(); messageFont.Dispose(); hintFont.Dispose();
            titleBrush.Dispose(); textBrush.Dispose(); hintBrush.Dispose(); textFormat.Dispose();
        }
    }

    public sealed class Intro : Form
    {
        readonly Image bottle;
        readonly Renderer renderer = new Renderer();
        readonly Stopwatch clock = Stopwatch.StartNew();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        readonly bool moving = SystemInformation.IsMenuAnimationEnabled;
        int frame = -1;
        public Intro(byte[] png)
        {
            using (var stream = new MemoryStream(png)) using (var image = Image.FromStream(stream)) bottle = new Bitmap(image);
            Text = "Potion | 起動中"; AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
            var nativeHandle = Handle;
            float scale = Math.Min(DeviceDpi/96f, Math.Min((screen.Width-40)/800f,(screen.Height-80)/480f));
            ClientSize = new Size((int)(800*scale),(int)(480*scale));
            BackColor = Color.FromArgb(3,10,24); ShowInTaskbar = false;
            DoubleBuffered = true; KeyPreview = true;
            KeyDown += delegate(object sender, KeyEventArgs e) { if(e.KeyCode==Keys.Escape) Close(); };
            timer.Interval=15; timer.Tick += delegate {
                int next=(int)(clock.Elapsed.TotalSeconds*30);
                if(moving && next!=frame) { frame=next; Invalidate(); }
            }; timer.Start();
            AccessibleName="Potionを起動しています。Escで演出を閉じる";
        }
        protected override void OnPaintBackground(PaintEventArgs e) { }
        protected override void OnPaint(PaintEventArgs e) { renderer.Draw(e.Graphics,ClientSize,moving?clock.Elapsed.TotalSeconds:3,bottle); }
        protected override void Dispose(bool disposing) { if(disposing) { timer.Dispose(); renderer.Dispose(); bottle.Dispose(); } base.Dispose(disposing); }
    }

    public static void Launch(string target, byte[] png, bool preview)
    {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch(EntryPointNotFoundException) { }
        Application.EnableVisualStyles();
        using (var intro = new Intro(png))
        using (var timer = new System.Windows.Forms.Timer())
        {
            intro.ShowInTaskbar = true;
            // イベント名は起動先だけへ渡す。共有先での起動待ちで描画を止めない。
            string name = "Local\\Potion-Ready-"+Guid.NewGuid().ToString("N");
            using (var signal = new EventWaitHandle(false, EventResetMode.ManualReset, name)) {
                Process process = null; Exception failure = null; bool finished = false;
                if(!preview) {
                    var worker = new Thread(delegate() {
                        try { var start = new ProcessStartInfo(target); start.UseShellExecute=false; start.CreateNoWindow=true;
                            start.EnvironmentVariables["POTION_READY_EVENT"]=name; process=Process.Start(start);
                        } catch(Exception error) { failure=error; } finally { Volatile.Write(ref finished, true); }
                    }); worker.IsBackground=true; worker.Start();
                }
                var clock = Stopwatch.StartNew();
                timer.Interval=100; timer.Tick += delegate {
                    if(preview) return;
                    if(signal.WaitOne(0) || clock.Elapsed.TotalSeconds>120 || (Volatile.Read(ref finished) && (failure!=null || (process!=null && process.HasExited)))) intro.Close();
                }; timer.Start(); Application.Run(intro);
                // Escは演出だけを閉じる。開始要求を重ねない。
                if(!preview && !Volatile.Read(ref finished)) { while(!Volatile.Read(ref finished)) Thread.Sleep(100); }
                if(process!=null) process.Dispose();
                if(failure!=null) throw new InvalidOperationException("Potionを起動できません。配布先と実行許可を確認してください。", failure);
            }
        }
    }

    static void Send(string action)
    {
        Console.WriteLine(action);
        Console.Out.Flush();
    }

    // Windows標準のフォーカス移動、キーボード操作、読み上げを維持して描画だけ替える。
    sealed class MenuRenderer : ToolStripProfessionalRenderer
    {
        readonly Color background, foreground, hover, stroke, muted;
        readonly float scale;
        readonly Font symbols;
        readonly Icon bottle;
        public MenuRenderer(float scale, Icon bottle, Font symbols)
        {
            this.scale = scale; this.bottle = bottle; this.symbols = symbols;
            bool dark = false;
            try {
                dark = Object.Equals(0, Microsoft.Win32.Registry.GetValue(
                    @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    "AppsUseLightTheme", 1));
            } catch(System.Security.SecurityException) { }
              catch(UnauthorizedAccessException) { }
              catch(IOException) { }
            background = dark ? Color.FromArgb(40,40,42) : Color.FromArgb(250,250,251);
            foreground = dark ? Color.WhiteSmoke : Color.FromArgb(32,32,35);
            hover = dark ? Color.FromArgb(60,60,63) : Color.FromArgb(233,233,237);
            stroke = dark ? Color.FromArgb(70,70,75) : Color.FromArgb(219,219,223);
            muted = dark ? Color.Silver : Color.DimGray;
            if(SystemInformation.HighContrast) {
                background = SystemColors.Menu; foreground = SystemColors.MenuText;
                hover = SystemColors.Highlight; stroke = SystemColors.MenuText;
                muted = SystemColors.GrayText;
            }
        }

        int Px(int value) { return (int)Math.Round(value * scale); }
        public GraphicsPath Round(int width, int height, int radius)
        {
            var path = new GraphicsPath();
            int d = Px(radius*2);
            path.AddArc(0,0,d,d,180,90); path.AddArc(width-d,0,d,d,270,90);
            path.AddArc(width-d,height-d,d,d,0,90); path.AddArc(0,height-d,d,d,90,90);
            path.CloseFigure(); return path;
        }
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e)
        {
            e.Graphics.Clear(background);
        }
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using(var edge = Round(e.ToolStrip.Width-1,e.ToolStrip.Height-1,9))
            using(var pen = new Pen(stroke)) e.Graphics.DrawPath(pen,edge);
        }
        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        {
            int y = e.Item.Height/2;
            using(var pen = new Pen(stroke)) e.Graphics.DrawLine(pen,Px(8),y,e.Item.Width-Px(8),y);
        }
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            if(!e.Item.Selected || !e.Item.Enabled) return;
            var state = e.Graphics.Save();
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            e.Graphics.TranslateTransform(Px(5),0);
            using(var box = Round(e.Item.Width-2*Px(5),e.Item.Height-1,5))
            using(var brush = new SolidBrush(hover)) e.Graphics.FillPath(brush,box);
            e.Graphics.Restore(state);
        }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            bool header = e.Item is ToolStripLabel;
            int h = e.Item.Height;
            int x = Px(45) - e.Item.Bounds.X;
            Color ink = e.Item.Enabled ? foreground : muted;
            if(SystemInformation.HighContrast && e.Item.Selected) ink = SystemColors.HighlightText;
            var flags = TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine;
            if(header) {
                e.Graphics.DrawIcon(bottle,new Rectangle(x-Px(32),(h-Px(22))/2,Px(22),Px(22)));
                TextRenderer.DrawText(e.Graphics, Environment.GetEnvironmentVariable("POTION_VERSION"),
                    e.ToolStrip.Font,new Rectangle(0,0,e.ToolStrip.Width-e.Item.Bounds.X-Px(16),h),muted,flags|TextFormatFlags.Right);
            } else {
                TextRenderer.DrawText(e.Graphics,(string)e.Item.Tag,symbols,
                    new Rectangle(x-Px(35),0,Px(28),h),ink,flags|TextFormatFlags.HorizontalCenter);
            }
            TextRenderer.DrawText(e.Graphics,e.Text,e.TextFont,
                new Rectangle(x,0,e.Item.Width-x-Px(8),h),ink,flags);
        }
    }

    public sealed class TrayMenu : ContextMenuStrip
    {
        readonly Font symbols, title, text;
        readonly ToolStripMenuItem explorer;
        readonly int rowHeight, rowWidth;
        readonly MenuRenderer painter;
        public TrayMenu(Icon icon, Action reveal)
        {
            SuspendLayout();
            var handle = Handle;
            float scale = DeviceDpi/96f;
            rowHeight = (int)Math.Round(34*scale); rowWidth = (int)Math.Round(252*scale);
            text = new Font("Yu Gothic UI",14*scale,FontStyle.Regular,GraphicsUnit.Pixel);
            title = new Font("Segoe UI",15*scale,FontStyle.Bold,GraphicsUnit.Pixel);
            symbols = new Font("Segoe Fluent Icons",16*scale,GraphicsUnit.Pixel);
            if(symbols.Name!="Segoe Fluent Icons") {
                symbols.Dispose();
                symbols = new Font("Segoe MDL2 Assets",16*scale,GraphicsUnit.Pixel);
            }
            Font = text;
            ShowImageMargin = ShowCheckMargin = false;
            Padding = new Padding((int)Math.Round(5*scale));
            painter = new MenuRenderer(scale,icon,symbols);
            Renderer = painter;
            Items.Add(new ToolStripLabel("Potion") { AutoSize=false, Font=title, Size=new Size(rowWidth,rowHeight+6) });
            Items.Add(new ToolStripSeparator());
            AddAction("Potionを表示","\uE890",delegate { reveal(); });
            AddAction("新しいウィンドウ","\uE78B",delegate { Send("open"); });
            AddAction("ファイルを開く…","\uE8E5",delegate {
                using(var dialog = new OpenFileDialog()) {
                    dialog.Title = "Potion で開く";
                    dialog.RestoreDirectory = true;
                    dialog.Filter = "すべてのファイル|*.*|文書|*.md;*.markdown;*.txt;*.html;*.htm";
                    if(dialog.ShowDialog()==DialogResult.OK) Send("file:"+dialog.FileName);
                }
            });
            Items.Add(new ToolStripSeparator());
            AddAction("保存先フォルダーを開く","\uE8B7",delegate { Send("folder"); });
            AddAction("ログフォルダーを開く","\uE8A5",delegate { Send("logs"); });
            explorer = AddAction("「Potionで開く」を追加","\uE718",delegate {
                explorer.Enabled = false;
                Send(explorer.Name);
            });
            explorer.Enabled = false;
            Items.Add(new ToolStripSeparator());
            AddAction("再起動","\uE72C",delegate { Send("restart"); });
            AddAction("終了","\uE7E8",delegate { Send("quit"); });
            SizeChanged += delegate {
                using(var edge = painter.Round(Width,Height,9)) Region = new Region(edge);
            };
            ResumeLayout(true);
            AutoSize = false;
            Size = new Size(rowWidth,Items[Items.Count-1].Bounds.Bottom + (int)Math.Round(6*scale));
        }
        ToolStripMenuItem AddAction(string caption, string symbol, EventHandler click)
        {
            var item = new ToolStripMenuItem(caption,null,click) {
                Tag=symbol, AutoSize=false, Size=new Size(rowWidth,rowHeight)
            };
            Items.Add(item); return item;
        }
        public void ExplorerStatus(string action)
        {
            explorer.Name = action;
            explorer.Enabled = action!="explorer-unavailable";
            explorer.Text = action=="explorer-remove" ? "「Potionで開く」を解除" :
                            action=="explorer-update" ? "「Potionで開く」を更新" : "「Potionで開く」を追加";
            explorer.Tag = action=="explorer-remove" ? "\uE738" : action=="explorer-update" ? "\uE72C" : "\uE718";
        }
        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            if(disposing) { symbols.Dispose(); title.Dispose(); text.Dispose(); }
        }
    }

    public static void Resident(byte[] ico, byte[] png, string eventName, bool animation)
    {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch(EntryPointNotFoundException) { }
        Application.EnableVisualStyles();
        var baseline = Windows(); IntPtr owned=IntPtr.Zero;
        bool native = false;
        Action reveal = delegate {
            if (native) { Send("show"); return; }
            if(owned!=IntPtr.Zero && Windows().Contains(owned)) { ShowWindow(owned,9); SetForegroundWindow(owned); }
            else { baseline=Windows(); Send("open"); }
        };
        using(var stream = new MemoryStream(ico))
        using(var icon = new Icon(stream))
        using(var tray = new NotifyIcon())
        using(var menu = new TrayMenu(icon,reveal))
        using(var context = new ApplicationContext())
        using(var timer = new System.Windows.Forms.Timer())
        using(var show = new EventWaitHandle(false, EventResetMode.AutoReset, eventName))
        {
            var commands = new ConcurrentQueue<string>();
            Intro intro = animation ? new Intro(png) : null;
            tray.Icon=icon; tray.Text="Potion"; tray.ContextMenuStrip=menu; tray.Visible=true;
            tray.MouseClick += delegate(object sender, MouseEventArgs e) { if(e.Button==MouseButtons.Left) reveal(); };
            tray.BalloonTipClicked += delegate { reveal(); };
            var reader = new Thread(delegate() { string line; try { while((line=Console.ReadLine())!=null) commands.Enqueue(line); } catch(IOException) { } commands.Enqueue("stop"); });
            reader.IsBackground=true; reader.Start();
            timer.Interval=150; timer.Tick += delegate {
                if(show.WaitOne(0)) reveal();
                string command;
                while(commands.TryDequeue(out command)) {
                    if(command=="stop") { context.ExitThread(); break; }
                    if(command=="native") native=true;
                    if(command=="show") reveal();
                    if(command=="explorer-add" || command=="explorer-update" || command=="explorer-remove" || command=="explorer-unavailable") menu.ExplorerStatus(command);
                    if(command=="explorer-added") tray.ShowBalloonTip(4000,"Potion","ファイルの右クリックに「Potionで開く」を追加しました。Windows 11では「その他のオプションを確認」もご覧ください。",ToolTipIcon.Info);
                    if(command=="explorer-removed") tray.ShowBalloonTip(4000,"Potion","「Potionで開く」を解除しました。",ToolTipIcon.Info);
                    if(command=="explorer-error") tray.ShowBalloonTip(4000,"Potion","右クリックメニューを変更できませんでした。権限と管理設定を確認してください。",ToolTipIcon.Warning);
                    if(command=="folder-error") tray.ShowBalloonTip(4000,"Potion","フォルダーを開けませんでした。保存先を確認してください。",ToolTipIcon.Warning);
                    if(command=="file-error") tray.ShowBalloonTip(4000,"Potion","ファイルを開けませんでした。形式と保存先を確認してください。",ToolTipIcon.Warning);
                    if(command=="ready") {
                        if (!native) foreach(var window in Windows()) if(!baseline.Contains(window)) { owned=window; break; }
                        if(intro!=null) { intro.Dispose(); intro=null; }
                    }
                    if(command=="waiting") tray.ShowBalloonTip(4000,"Potion","保存を確認してから終了します。応答がない場合は画面を開いて確認してください。",ToolTipIcon.Info);
                    if(command=="restarting") tray.ShowBalloonTip(4000,"Potion","すべての画面の保存を確認してから再起動します。",ToolTipIcon.Info);
                    if(command=="cancelled") tray.ShowBalloonTip(4000,"Potion","操作を中止しました。画面で保存状態を確認してください。",ToolTipIcon.Warning);
                    if(command=="confirm-exit") {
                        var answer=MessageBox.Show("保存を確認できない画面が残っています。\n未保存の変更が失われる可能性があります。\n\n応答していない画面を含めてPotionを終了しますか？\n通常は「いいえ」を選び、画面を開いて保存を確認してください。", "Potionの終了", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
                        if(answer==DialogResult.Yes) { Console.WriteLine("force-quit"); Console.Out.Flush(); }
                    }
                }
            };
            timer.Start(); if(intro!=null) intro.Show(); Console.WriteLine("ready"); Console.Out.Flush();
            try { Application.Run(context); } finally { tray.Visible=false; if(intro!=null) intro.Dispose(); }
        }
    }
}
