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

    public static void Resident(byte[] ico, byte[] png, string eventName, bool animation)
    {
        Application.EnableVisualStyles();
        using(var stream = new MemoryStream(ico))
        using(var icon = new Icon(stream))
        using(var tray = new NotifyIcon())
        using(var menu = new ContextMenuStrip())
        using(var context = new ApplicationContext())
        using(var timer = new System.Windows.Forms.Timer())
        using(var show = new EventWaitHandle(false, EventResetMode.AutoReset, eventName))
        {
            var commands = new ConcurrentQueue<string>();
            var baseline = Windows(); IntPtr owned=IntPtr.Zero;
            Intro intro = animation ? new Intro(png) : null;
            Action reveal = delegate {
                if(owned!=IntPtr.Zero && Windows().Contains(owned)) { ShowWindow(owned,9); SetForegroundWindow(owned); }
                else { baseline=Windows(); Console.WriteLine("open"); Console.Out.Flush(); }
            };
            menu.Items.Add("Potionを表示", null, delegate { reveal(); }); menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("終了", null, delegate { Console.WriteLine("quit"); Console.Out.Flush(); });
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
                    if(command=="show") reveal();
                    if(command=="ready") {
                        foreach(var window in Windows()) if(!baseline.Contains(window)) { owned=window; break; }
                        if(intro!=null) { intro.Dispose(); intro=null; }
                    }
                    if(command=="waiting") tray.ShowBalloonTip(4000,"Potion","保存を確認してから終了します。応答がない場合は画面を開いて確認してください。",ToolTipIcon.Info);
                    if(command=="cancelled") tray.ShowBalloonTip(4000,"Potion","終了を中止しました。画面で保存状態を確認してください。",ToolTipIcon.Warning);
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
