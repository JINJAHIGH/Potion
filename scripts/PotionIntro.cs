// 本体の進捗に依存せず、既存の起動演出と同じ原画で雫を注ぎ続ける。
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed class PotionIntro : Control
{
    const int Interval = 330, Impact = 1100, Rise = 130, TravelStart = 360, TravelTime = 460;
    static readonly Point[] Slots = {
        new Point(-176, -94), new Point(176, -94), new Point(-94, -153),
        new Point(94, -153), new Point(0, -178)
    };
    static readonly Color[] Colors = {
        Color.FromArgb(65, 136, 233), Color.FromArgb(236, 97, 126), Color.FromArgb(40, 184, 143),
        Color.FromArgb(241, 154, 57), Color.FromArgb(151, 102, 219)
    };
    readonly Stopwatch clock = new Stopwatch();
    readonly Timer timer = new Timer { Interval = 16 };
    readonly Bitmap icon;
    readonly bool reduced;
    Rectangle stage;
    long last = long.MaxValue;
    Action completed;

    long Closing(long now) { return completed == null ? -1 : now - last * Interval - Impact - Rise; }

    [DllImport("user32.dll")]
    static extern bool SystemParametersInfoW(uint action, uint param, out bool enabled, uint flags);

    internal PotionIntro(bool dark, Action moveWindow)
    {
        Dock = DockStyle.Fill;
        DoubleBuffered = ResizeRedraw = true;
        BackColor = dark ? Color.Black : Color.White;
        using (var stream = typeof(PotionIntro).Assembly.GetManifestResourceStream("potion.png"))
        using (var image = new Bitmap(stream))
            icon = new Bitmap(image);
        bool enabled;
        reduced = SystemParametersInfoW(0x1042, 0, out enabled, 0) && !enabled; // SPI_GETCLIENTAREAANIMATION
        // 最大化中もクリックだけで通常サイズに戻らないよう、ドラッグ開始を待つ。
        Rectangle click = Rectangle.Empty;
        MouseDown += delegate(object sender, MouseEventArgs e) {
            if (e.Button != MouseButtons.Left) return;
            Size size = SystemInformation.DragSize;
            click = new Rectangle(e.X - size.Width / 2, e.Y - size.Height / 2, size.Width, size.Height);
        };
        MouseUp += delegate { click = Rectangle.Empty; };
        MouseCaptureChanged += delegate { click = Rectangle.Empty; };
        MouseMove += delegate(object sender, MouseEventArgs e) {
            if (e.Button != MouseButtons.Left || click.IsEmpty || click.Contains(e.Location)) return;
            click = Rectangle.Empty;
            moveWindow();
        };
        timer.Tick += delegate {
            long closing = Closing(clock.ElapsedMilliseconds);
            if (closing >= TravelStart + TravelTime)
            {
                timer.Stop();
                completed();
                return;
            }
            // サイドバーへ移動するまでは画面中央だけを更新する。
            if (closing < TravelStart && !stage.IsEmpty) Invalidate(stage);
            else Invalidate();
        };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if (!reduced) { clock.Start(); timer.Start(); }
    }

    internal void Finish(Action callback)
    {
        if (reduced) { callback(); return; }
        // 登場済みのファイルまでを使い切る。最小化中も描画を待たずに完了できる。
        last = clock.ElapsedMilliseconds / Interval;
        completed = callback;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { timer.Dispose(); icon.Dispose(); }
        base.Dispose(disposing);
    }

    static float Phase(long time, int start, int duration)
    {
        return Math.Max(0, Math.Min(1, (time - start) / (float)duration));
    }

    static float Smooth(float p) { return p * p * (3 - 2 * p); }
    static float Pop(float p) { return 1 + (p - 1) * (p - 1) * (2.8f * p - 1); }

    // 待機が長引いても空に戻さず、満杯に近づくほど一滴ごとの上昇幅を小さくする。
    static float Surface(long count) { return 9 + 45 * (float)Math.Pow(.81, count); }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        long now = clock.ElapsedMilliseconds;
        long closing = Closing(now);
        float fit = Math.Min(g.DpiX / 96, Math.Min(Width / 480f, Height / 400f));
        if (fit <= 0) return;
        stage = Rectangle.Ceiling(new RectangleF(Width / 2f - 240 * fit, Height / 2f - 200 * fit,
            480 * fit, 400 * fit));
        g.InterpolationMode = InterpolationMode.NearestNeighbor;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        if (reduced)
        {
            g.TranslateTransform(Width / 2f, Height / 2f);
            g.ScaleTransform(fit, fit);
            g.DrawImage(icon, -72, -72, 144, 144);
            return;
        }
        // 栓を閉めてからサイドバーのロゴ位置へ収める。
        float travel = Smooth(Phase(closing, TravelStart, TravelTime));
        float size = fit * (Pop(Phase(now, 0, 360)) * (1 - travel) + 32f / 144 * travel);
        if (size <= 0) return;
        g.TranslateTransform(Width / 2f * (1 - travel) + 34 * fit * travel,
            (Height / 2f + 70 * fit) * (1 - travel) + 33 * fit * travel -
            48 * fit * (float)Math.Sin(Math.PI * travel));
        g.ScaleTransform(size, size);

        long hit = Math.Max(0, Math.Min(last, (now - Impact) / Interval));
        long elapsed = now - Impact - hit * Interval;
        float level = Surface(hit);
        level += (Surface(hit + 1) - level) * Smooth(Phase(elapsed, 0, Rise));
        level += (9 - level) * Smooth(Phase(closing, 0, 260));
        float ripple = (float)Math.Sin(Math.PI * Phase(elapsed, 0, 220));
        Bottle(g, level, ripple, closing);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        for (long i = Math.Max(0, (now - Impact) / Interval); i <= Math.Min(last, now / Interval); ++i)
            Ingredient(g, i, now - i * Interval);
    }

    void Bottle(Graphics g, float level, float ripple, long closing)
    {
        g.DrawImage(icon, new Rectangle(-72, -36, 144, 108), 0, 12, 48, 36, GraphicsUnit.Pixel);
        // 16pxの原画のうち液体の5行だけを覆い、ガラスの輪郭・光沢は残す。
        using (var cover = new SolidBrush(BackColor))
        {
            for (int y = 9; y < level; y += 9)
            {
                int left = y == 36 ? -36 : -27;
                int right = y == 9 || y == 45 ? 27 : 36;
                g.FillRectangle(cover, left, y, right - left, Math.Min(9, (int)Math.Round(level) - y));
            }
        }
        // 満杯になった後も、着水した位置に短い波紋を残す。
        if (ripple > 0)
        {
            int width = (int)Math.Round(18 * ripple);
            using (var glint = new SolidBrush(Color.FromArgb(223, 190, 247)))
                g.FillRectangle(glint, -width, (int)Math.Round(level) - 3, width * 2, 3);
        }
        if (closing < 0) return;
        float close = Phase(closing, 0, 270);
        double bounce = 6 * Math.Sin(Math.PI * Phase(closing, 270, 135));
        int top = -72 - (int)Math.Round(126 * (1 - close * close) + bounce);
        g.DrawImage(icon, new Rectangle(-72, top, 144, 36), 0, 0, 48, 12, GraphicsUnit.Pixel);
        float burst = Phase(closing, 260, 300);
        if (burst <= 0 || burst >= 1) return;
        float radius = 10 * (float)Math.Sin(Math.PI * burst);
        using (var gold = new SolidBrush(Color.FromArgb(239, 184, 73)))
        foreach (var p in new[] { new Point(-62, -51), new Point(66, -29), new Point(42, -75) })
        {
            float x = p.X * (.85f + .35f * burst), y = p.Y - 16 * burst;
            g.FillRectangle(gold, x - radius, y - 2, 2 * radius, 4);
            g.FillRectangle(gold, x - 2, y - radius, 4, 2 * radius);
        }
    }

    static void Ingredient(Graphics g, long index, long time)
    {
        if (time <= 0 || time >= Impact) return;
        var slot = Slots[index % Slots.Length];
        int kind = (int)((index + index / Slots.Length) % Colors.Length);
        float morph = Smooth(Phase(time, 440, 230)), fall = Phase(time, 650, Impact - 650);
        float size = Pop(Phase(time, 0, 260)) * (1 - .45f * fall * fall) * (1 - Phase(time, Impact - 45, 45));
        var state = g.Save();
        g.TranslateTransform(slot.X * (1 - Smooth(Math.Min(1, fall * 1.7f))),
            slot.Y + (Surface(index) - slot.Y) * fall * fall);
        g.RotateTransform(slot.X * .08f * (1 - morph));
        g.ScaleTransform(size, size);
        using (var ink = new SolidBrush(Colors[kind]))
        using (var stroke = new Pen(Color.White, 3) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
        {
            if (morph < 1)
            {
                var paper = g.Save();
                g.ScaleTransform(1 - morph, 1 - morph);
                Paper(g, kind, ink, stroke);
                g.Restore(paper);
            }
            if (morph > 0)
            {
                g.ScaleTransform(morph, morph);
                using (var drop = new GraphicsPath())
                {
                    drop.AddBezier(0, -18, -3, -10, -12, -3, -12, 4);
                    drop.AddArc(-12, -8, 24, 24, 180, -180);
                    drop.AddBezier(12, 4, 12, -3, 3, -10, 0, -18);
                    g.FillPath(ink, drop);
                }
                g.DrawBezier(stroke, -6, 2, -7, 5, -7, 7, -4, 9);
            }
        }
        g.Restore(state);
    }

    static void Paper(Graphics g, int kind, Brush ink, Pen pen)
    {
        using (var paper = new GraphicsPath())
        {
            paper.AddLine(-15, -25, 6, -25);
            paper.AddLine(6, -25, 21, -10);
            paper.AddArc(9, 13, 12, 12, 0, 90);
            paper.AddArc(-21, 13, 12, 12, 90, 90);
            paper.AddArc(-21, -25, 12, 12, 180, 90);
            g.FillPath(ink, paper);
        }
        using (var fold = new SolidBrush(Color.FromArgb(128, Color.White)))
            g.FillPolygon(fold, new[] { new Point(6, -25), new Point(21, -10), new Point(6, -10) });
        switch (kind)
        {
            case 0:
                g.DrawLine(pen, -10, -6, 2, -6); g.DrawLine(pen, -10, 2, 10, 2); g.DrawLine(pen, -10, 10, 6, 10);
                break;
            case 1:
                g.DrawLines(pen, new[] { new Point(1, -7), new Point(-11, -7), new Point(-11, 11), new Point(10, 11), new Point(10, -2) });
                g.DrawLines(pen, new[] { new Point(-11, 11), new Point(-3, 2), new Point(2, 7), new Point(6, 3), new Point(10, 8) });
                break;
            case 2:
                g.DrawRectangle(pen, -10, -6, 20, 18); g.DrawLine(pen, -3, -6, -3, 12);
                g.DrawLine(pen, -10, 0, 10, 0); g.DrawLine(pen, -10, 6, 10, 6);
                break;
            case 3:
                g.DrawLine(pen, -10, 10, -10, 4); g.DrawLine(pen, -2, 10, -2, -6); g.DrawLine(pen, 6, 10, 6, 0);
                break;
            case 4:
                g.DrawLines(pen, new[] { new Point(-6, -4), new Point(-13, 3), new Point(-6, 10) });
                g.DrawLines(pen, new[] { new Point(6, -4), new Point(13, 3), new Point(6, 10) });
                g.DrawLine(pen, 2, -8, -2, 14);
                break;
        }
    }
}
