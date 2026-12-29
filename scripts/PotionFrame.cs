// WebView2 を収める自前のウィンドウ。Edge 本体や他の画面の枠には触れない。
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal class PotionFrame : Form
{
    const int WM_GETMINMAXINFO = 0x24, WM_DISPLAYCHANGE = 0x7E, WM_SETTINGCHANGE = 0x1A;
    const int WM_WINDOWPOSCHANGED = 0x47;
    const int WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84, WM_NCLBUTTONDOWN = 0xA1;
    const int WM_DPICHANGED = 0x2E0;
    const int HTCAPTION = 2, HTLEFT = 10, HTRIGHT = 11, HTTOP = 12, HTTOPLEFT = 13;
    const int HTTOPRIGHT = 14, HTBOTTOM = 15, HTBOTTOMLEFT = 16, HTBOTTOMRIGHT = 17;
    const int DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2;

    [StructLayout(LayoutKind.Sequential)]
    struct Limits
    {
        public Point Reserved, MaxSize, MaxPosition, MinTrack, MaxTrack;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Rect
    {
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr hwnd, int msg, IntPtr wp, IntPtr lp);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(
        IntPtr hwnd, int attribute, ref int value, int size);

    int dpi = 96;
    bool restoreMaximized, dragging, calculatingBounds, clipCorners;

    // 最初のウィンドウを作る前に呼ぶ。未対応の環境では OS の既定値を使う。
    public static void EnableDpi()
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } // Per Monitor V2
        catch (EntryPointNotFoundException) { }
    }

    // EXEのパスからのアイコン抽出はUNCに対応しない。画面と通知領域で埋め込みICOを使う。
    internal static Stream OpenAppIcon()
    {
        var stream = typeof(PotionFrame).Assembly.GetManifestResourceStream("app.ico");
        if (stream == null) throw new InvalidOperationException("埋め込みアイコンが見つかりません。");
        return stream;
    }

    public PotionFrame()
    {
        using (var stream = OpenAppIcon())
        using (var source = new Icon(stream))
        {
            var icon = (Icon)source.Clone();
            Icon = icon;
            Disposed += delegate { icon.Dispose(); };
        }
        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        Rectangle work = Screen.FromPoint(Cursor.Position).WorkingArea;
        int width = work.Width * 4 / 5, height = work.Height * 4 / 5;
        Bounds = new Rectangle(work.X + (work.Width - width) / 2,
                               work.Y + (work.Height - height) / 2, width, height);
    }

    public bool Maximized { get { return WindowState == FormWindowState.Maximized; } }

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams p = base.CreateParams;
            // 標準のサイズ変更、システムメニュー、最大化と最小化は OS に任せる。
            const int caption = 0xC00000, thickFrame = 0x40000, systemMenu = 0x80000;
            const int minBox = 0x20000, maxBox = 0x10000;
            p.Style = (p.Style & ~(caption | thickFrame)) | systemMenu | minBox | maxBox;
            // WinForms が復元サイズを計算する間だけ、非表示の枠幅の二重加算を避ける。
            if (!calculatingBounds) p.Style |= thickFrame;
            return p;
        }
    }

    int Pixels(int logical) { return (logical * dpi + 48) / 96; }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            uint value = GetDpiForWindow(Handle);
            if (value != 0) dpi = (int)value;
        }
        catch (EntryPointNotFoundException) { }
        // Region で切り抜くと Windows の影も消える。対応する環境では角丸と外側の影を
        // この画面の DWM 枠に任せる。最大化・スナップ時の形状も OS が切り替える。
        int preference = DWMWCP_ROUND;
        clipCorners = DwmSetWindowAttribute(Handle, DWMWA_WINDOW_CORNER_PREFERENCE,
                                            ref preference, sizeof(int)) != 0;
        if (!clipCorners && Region != null) Region = null;
        UpdateCorners();
    }

    // Windows 10 などで角丸の指定を受け付けない場合に限り、従来の切り抜きを使う。
    void UpdateCorners()
    {
        if (!clipCorners || !IsHandleCreated || IsDisposed || WindowState == FormWindowState.Minimized) return;
        if (Maximized) { Region = null; return; }
        int w = Width, h = Height, d = Math.Min(Pixels(20), Math.Min(w, h));
        if (d < 2) return;
        using (var path = new GraphicsPath())
        {
            path.AddArc(0, 0, d, d, 180, 90);
            path.AddArc(w - d, 0, d, d, 270, 90);
            path.AddArc(w - d, h - d, d, d, 0, 90);
            path.AddArc(0, h - d, d, d, 90, 90);
            path.CloseFigure();
            Region = new Region(path);
        }
    }

    Rectangle Fit(Rectangle bounds, Rectangle work)
    {
        int w = Math.Min(work.Width, Math.Max(bounds.Width, Pixels(420)));
        int h = Math.Min(work.Height, Math.Max(bounds.Height, Pixels(280)));
        return new Rectangle(Math.Max(work.Left, Math.Min(work.Right - w, bounds.Left)),
                             Math.Max(work.Top, Math.Min(work.Bottom - h, bounds.Top)), w, h);
    }

    void KeepVisible()
    {
        if (IsDisposed || WindowState != FormWindowState.Normal) return;
        Rectangle target = Fit(Bounds, Screen.FromRectangle(Bounds).WorkingArea);
        if (Bounds != target) Bounds = target;
    }

    protected override void OnResize(EventArgs e)
    {
        if (WindowState != FormWindowState.Minimized) restoreMaximized = Maximized;
        base.OnResize(e);
        UpdateCorners();
    }

    protected override void OnResizeEnd(EventArgs e)
    {
        base.OnResizeEnd(e);
        KeepVisible();
    }

    int EdgeAt(Point p)
    {
        int edge = Pixels(4), corner = Pixels(8);
        int right = ClientSize.Width - p.X, bottom = ClientSize.Height - p.Y;
        if (p.Y < edge) return p.X < corner ? HTTOPLEFT : right <= corner ? HTTOPRIGHT : HTTOP;
        if (bottom <= edge) return p.X < corner ? HTBOTTOMLEFT : right <= corner ? HTBOTTOMRIGHT : HTBOTTOM;
        if (p.X < edge) return HTLEFT;
        if (right <= edge) return HTRIGHT;
        return 0;
    }

    protected override void WndProc(ref Message m)
    {
        // タイトルバーと標準枠の高さを確保せず、上端から全体を描画する。
        if (m.Msg == WM_NCCALCSIZE) { m.Result = IntPtr.Zero; return; }
        if (m.Msg == WM_GETMINMAXINFO)
        {
            base.WndProc(ref m);
            Screen screen = Screen.FromHandle(m.HWnd);
            Rectangle work = screen.WorkingArea;
            Limits limits = (Limits)Marshal.PtrToStructure(m.LParam, typeof(Limits));
            limits.MaxPosition = new Point(work.X - screen.Bounds.X, work.Y - screen.Bounds.Y);
            limits.MaxSize = new Point(work.Width, work.Height);
            limits.MinTrack = new Point(Math.Min(work.Width, Pixels(420)), Math.Min(work.Height, Pixels(280)));
            Marshal.StructureToPtr(limits, m.LParam, false);
            return;
        }
        if (m.Msg == WM_NCHITTEST && !Maximized && IsHandleCreated)
        {
            int hit = EdgeAt(PointToClient(new Point(unchecked((int)m.LParam.ToInt64()))));
            if (hit != 0) { m.Result = new IntPtr(hit); return; }
        }
        if (m.Msg == WM_DPICHANGED)
        {
            dpi = (int)(m.WParam.ToInt64() & 0xffff);
            if (WindowState == FormWindowState.Normal)
            {
                Rect r = (Rect)Marshal.PtrToStructure(m.LParam, typeof(Rect));
                Bounds = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
                UpdateCorners();
            }
            m.Result = IntPtr.Zero;
            return;
        }
        bool previous = calculatingBounds;
        calculatingBounds = m.Msg == WM_WINDOWPOSCHANGED;
        try { base.WndProc(ref m); }
        finally { calculatingBounds = previous; }
        if ((m.Msg == WM_DISPLAYCHANGE || m.Msg == WM_SETTINGCHANGE) && IsHandleCreated)
            BeginInvoke(new MethodInvoker(KeepVisible));
    }

    static bool Pressed()
    {
        return GetAsyncKeyState(SystemInformation.MouseButtonsSwapped ? 2 : 1) < 0;
    }

    void StartDrag(int hit)
    {
        if (dragging || IsDisposed || !Visible || !Pressed()) return;
        if (Maximized)
        {
            if (hit != HTCAPTION) return;
            Point cursor = Cursor.Position;
            double fraction = (cursor.X - Left) / (double)Width;
            int offset = Math.Min(Pixels(32), Math.Max(0, cursor.Y - Top));
            WindowState = FormWindowState.Normal;
            Rectangle target = new Rectangle(cursor.X - (int)(Width * fraction), cursor.Y - offset, Width, Height);
            Bounds = Fit(target, Screen.FromPoint(cursor).WorkingArea);
        }
        ReleaseCapture();
        // 復元時にマウスが離されていたら、移動・リサイズのループには入らない。
        if (!Pressed()) return;
        Point p = Cursor.Position;
        dragging = true;
        try
        {
            SendMessageW(Handle, WM_NCLBUTTONDOWN, new IntPtr(hit), new IntPtr((p.X & 0xffff) | (p.Y << 16)));
        }
        finally { dragging = false; }
    }

    public void WindowAction(string action)
    {
        if (IsDisposed || Disposing) return;
        int hit;
        switch (action)
        {
            case "show":
                if (!Visible) Show();
                if (WindowState == FormWindowState.Minimized)
                    WindowState = restoreMaximized ? FormWindowState.Maximized : FormWindowState.Normal;
                KeepVisible();
                BringToFront();
                Activate();
                return;
            case "toggle":
                WindowState = Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
                KeepVisible();
                return;
            case "minimize": WindowState = FormWindowState.Minimized; return;
            case "close": BeginInvoke(new MethodInvoker(Close)); return;
            case "move": hit = HTCAPTION; break;
            case "left": hit = HTLEFT; break;
            case "right": hit = HTRIGHT; break;
            case "top": hit = HTTOP; break;
            case "bottom": hit = HTBOTTOM; break;
            case "top-left": hit = HTTOPLEFT; break;
            case "top-right": hit = HTTOPRIGHT; break;
            case "bottom-left": hit = HTBOTTOMLEFT; break;
            case "bottom-right": hit = HTBOTTOMRIGHT; break;
            default: return;
        }
        // WebView2 のメッセージ処理を抜けてから OS の移動・リサイズに入る。
        BeginInvoke(new MethodInvoker(delegate { StartDrag(hit); }));
    }
}
