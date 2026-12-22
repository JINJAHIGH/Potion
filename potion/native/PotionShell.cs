// Potion用に作成した起動演出と通知領域。ブラウザのプロセスは終了しない。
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

    public sealed class Intro : Form
    {
        Image bottle;
        Font heading = new Font("Segoe UI", 27, FontStyle.Bold);
        Font caption = new Font("Yu Gothic UI", 10);
        Stopwatch clock = Stopwatch.StartNew();
        System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        bool moving;
        public Intro(byte[] png)
        {
            using (var stream = new MemoryStream(png)) using (var image = Image.FromStream(stream)) bottle = new Bitmap(image);
            Text = "Potion 起動中"; FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen; ClientSize = new Size(440, 240);
            BackColor = Color.FromArgb(25, 22, 35); ShowInTaskbar = false; TopMost = true;
            DoubleBuffered = true; KeyPreview = true;
            moving = SystemInformation.IsMenuAnimationEnabled;
            KeyDown += delegate(object sender, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Close(); };
            timer.Interval = 33; timer.Tick += delegate { Invalidate(); }; timer.Start();
            AccessibleName = "Potionを起動しています。Escで演出を閉じる";
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e); var g = e.Graphics;
            float scale = DeviceDpi / 96f; g.ScaleTransform(scale, scale);
            double t = moving ? clock.Elapsed.TotalSeconds : 0;
            using (var brush = new LinearGradientBrush(new Rectangle(0,0,440,240), Color.FromArgb(36,29,51), Color.FromArgb(23,25,38), 35f)) g.FillRectangle(brush, 0,0,440,240);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var glow = new SolidBrush(Color.FromArgb(22,172,125,241))) g.FillEllipse(glow, 28,47,142,142);
            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(bottle, new Rectangle(51, (int)(66+Math.Sin(t*1.7)*4), 96,96));
            using (var text = new SolidBrush(Color.FromArgb(243,237,252))) g.DrawString("Potion", heading, text, 179,66);
            using (var text = new SolidBrush(Color.FromArgb(190,180,207))) g.DrawString("ノートを開いています", caption, text, 183,121);
            for (int n=0;n<3;n++) using(var dot = new SolidBrush(Color.FromArgb((int)(100+100*(.5+.5*Math.Sin(t*3-n))),172,125,241))) g.FillEllipse(dot,185+n*14,157,5,5);
            using(var line = new SolidBrush(Color.FromArgb(65,53,84))) g.FillRectangle(line,32,207,376,2);
            using(var line = new SolidBrush(Color.FromArgb(167,119,231))) g.FillRectangle(line,32+(int)((Math.Sin(t*.9)+1)*138),207,100,2);
        }
        protected override void Dispose(bool disposing) { if(disposing) { timer.Dispose(); bottle.Dispose(); heading.Dispose(); caption.Dispose(); } base.Dispose(disposing); }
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
