// Potionの通知領域。
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Drawing2D;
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

    public static void Resident(byte[] ico, string eventName)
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
            tray.Icon=icon; tray.Text="Potion.exe"; tray.ContextMenuStrip=menu; tray.Visible=true;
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
            timer.Start(); Console.WriteLine("ready"); Console.Out.Flush();
            try { Application.Run(context); } finally { tray.Visible=false; }
        }
    }
}
