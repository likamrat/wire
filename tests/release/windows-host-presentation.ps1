param([string]$StopFile)
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
public static class WirePresentation {
    delegate void Callback(IntPtr hook, uint type, IntPtr hwnd, int obj, int child, uint thread, uint time);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, Callback callback, uint process, uint thread, uint flags);
    [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] static extern void NotifyWinEvent(uint type, IntPtr hwnd, int obj, int child);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder name,int length);

    public static void Observe(string stopFile) {
        int shown = 0, activated = 0; bool armed = false;
        var marker = new NativeWindow(); marker.CreateHandle(new CreateParams { Parent = new IntPtr(-3) });
        Callback callback = delegate(IntPtr hook,uint type,IntPtr hwnd,int obj,int child,uint thread,uint time) {
            if (hwnd==marker.Handle) { armed=true; return; }
            if (hwnd==IntPtr.Zero || obj!=0 || child!=0) return;
            var name = new StringBuilder(128); GetClassName(hwnd,name,name.Capacity);
            if (name.ToString()=="ConsoleWindowClass" || name.ToString()=="CASCADIA_HOSTING_WINDOW_CLASS") {
                if (type==3) activated++; else shown++;
            }
        };
        var show=SetWinEventHook(0x8002,0x8002,IntPtr.Zero,callback,0,0,0);
        var focus=SetWinEventHook(3,3,IntPtr.Zero,callback,0,0,0);
        try {
            if (show==IntPtr.Zero || focus==IntPtr.Zero) throw new InvalidOperationException("Window events unavailable.");
            // Exercise the hook without showing or activating even a test window.
            NotifyWinEvent(0x8002,marker.Handle,0,0);
            var timer=Stopwatch.StartNew();
            while (!armed && timer.ElapsedMilliseconds<2000) { Application.DoEvents(); Thread.Sleep(10); }
            if (!armed) throw new InvalidOperationException("Window-event observer did not arm.");
            Console.WriteLine("armed"); Console.Out.Flush();
            while (!File.Exists(stopFile) && timer.ElapsedMilliseconds<90000) { Application.DoEvents(); Thread.Sleep(15); }
            if (!File.Exists(stopFile)) throw new TimeoutException("Window observation expired.");
            Application.DoEvents(); Console.WriteLine(shown + "," + activated);
        } finally {
            UnhookWinEvent(show); UnhookWinEvent(focus); marker.DestroyHandle(); GC.KeepAlive(callback);
        }
    }
}
'@
[WirePresentation]::Observe($StopFile)
