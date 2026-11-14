using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
// Prints the initial values Windows sends for display / presence power settings, plus idle time and input-desktop access.
public class DispState : Form { public static string Result = "";
  [DllImport("user32.dll")] static extern IntPtr RegisterPowerSettingNotification(IntPtr h, ref Guid g, int flags);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint f, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct LII { public uint cb; public uint t; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII p);
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PBS { public Guid g; public uint len; public uint data; }
  static readonly Guid[] guids = {
    new Guid("6FE69556-704A-47A0-8F24-C28D936FDA47"), // GUID_CONSOLE_DISPLAY_STATE 0 off 1 on 2 dim
    new Guid("2B84C20E-AD23-4DDF-93DB-05FFBD7EFCA5"), // GUID_SESSION_DISPLAY_STATUS
    new Guid("3C0F4548-C03F-4C4D-B9F2-237EDE686376"), // GUID_SESSION_USER_PRESENCE 0 present 2 inactive
    new Guid("02731015-4510-4526-99E6-E5A17EBD1AEA"), // GUID_MONITOR_POWER_ON
    new Guid("98A7F580-01F7-48AA-9C0F-44352C29E5C0"), // GUID_SYSTEM_AWAYMODE
  };
  static readonly string[] names = { "consoleDisplay", "sessionDisplay", "userPresence", "monitorPower", "awayMode" };

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  static string ProcName(uint pid) { try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return "?" + pid; } }
  static string Extra() {
    uint fp; GetWindowThreadProcessId(GetForegroundWindow(), out fp);
    int sw = GetSystemMetrics(0), sh = GetSystemMetrics(1);
    var cover = new System.Collections.Generic.List<string>();
    EnumWindows((h, l) => { if (!IsWindowVisible(h)) return true; RECT r; GetWindowRect(h, out r); int ex = GetWindowLong(h, -20);
      if (r.l <= 0 && r.t <= 0 && r.r >= sw && r.b >= sh) { uint p; GetWindowThreadProcessId(h, out p); cover.Add(ProcName(p) + (((ex & 8) != 0) ? "(top)" : "")); } return true; }, IntPtr.Zero);
    return " fg=" + ProcName(fp) + " fullscreen=[" + string.Join(",", cover) + "]";
  }
  string outp = "";
  int got = 0;
  public DispState() {
    ShowInTaskbar = false; WindowState = FormWindowState.Minimized; Opacity = 0;
    var t = new Timer { Interval = 800 }; t.Tick += (s, e) => { Done(); }; t.Start();
  }
  protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); for (int i = 0; i < guids.Length; i++) { var g = guids[i]; RegisterPowerSettingNotification(Handle, ref g, 0); } }
  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x218 && (int)m.WParam == 0x8013) {
      var p = (PBS)Marshal.PtrToStructure(m.LParam, typeof(PBS));
      for (int i = 0; i < guids.Length; i++) if (guids[i] == p.g) outp += " " + names[i] + "=" + p.data;
      got++;
    }
    base.WndProc(ref m);
  }
  void Done() {
    var l = new LII(); l.cb = (uint)Marshal.SizeOf(l); GetLastInputInfo(ref l);
    var d = OpenInputDesktop(0, false, 0x0100); // DESKTOP_SWITCHDESKTOP
    Result = ("idleMs=" + ((uint)Environment.TickCount - l.t) + " inputDesktop=" + (d != IntPtr.Zero ? "yes" : "no(locked?)") + outp + Extra());
    if (d != IntPtr.Zero) CloseDesktop(d);
    Application.ExitThread();
  }
  public static string Run() { Application.Run(new DispState()); return Result; }
}
