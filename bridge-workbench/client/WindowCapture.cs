using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

static class WindowCaptureTool
{
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    const uint PW_RENDERFULLCONTENT = 2;
    const int DWMWA_CLOAKED = 14;

    static void EnablePerMonitorDpi()
    {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
        try { SetProcessDPIAware(); } catch { }
    }

    static bool IsCloaked(IntPtr hWnd)
    {
        int cloaked = 0;
        try { return DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0; }
        catch { return false; }
    }

    static string GetTitle(IntPtr hWnd)
    {
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return "";
        var sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString();
    }

    static string GetProcessName(uint pid)
    {
        try { using (var p = Process.GetProcessById((int)pid)) return p.ProcessName; }
        catch { return ""; }
    }

    static string GetProcessPath(uint pid)
    {
        try { using (var p = Process.GetProcessById((int)pid)) return p.MainModule != null ? p.MainModule.FileName : ""; }
        catch { return ""; }
    }

    static List<Dictionary<string, object>> ListWindows()
    {
        var fg = GetForegroundWindow();
        var list = new List<Dictionary<string, object>>();
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd) || IsCloaked(hWnd)) return true;
            string title = GetTitle(hWnd);
            if (String.IsNullOrWhiteSpace(title)) return true;
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            bool minimized = IsIconic(hWnd);
            if (!minimized && (w < 60 || h < 40)) return true;
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            list.Add(new Dictionary<string, object> {
                { "hwnd", hWnd.ToInt64() },
                { "pid", (int)pid },
                { "process", GetProcessName(pid) },
                { "title", title },
                { "width", w },
                { "height", h },
                { "minimized", minimized },
                { "active", hWnd == fg }
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }

    static Bitmap ResizeIfNeeded(Bitmap src, int maxWidth)
    {
        if (maxWidth <= 0 || src.Width <= maxWidth) return src;
        int targetW = maxWidth;
        int targetH = Math.Max(1, (int)Math.Round(src.Height * ((double)targetW / src.Width)));
        var dst = new Bitmap(targetW, targetH, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(dst))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(src, 0, 0, targetW, targetH);
        }
        src.Dispose();
        return dst;
    }

    static Bitmap CropNormalized(Bitmap src, string cropSpec)
    {
        if (String.IsNullOrWhiteSpace(cropSpec)) return src;
        var parts = cropSpec.Split(',');
        if (parts.Length != 4) return src;
        double nx, ny, nw, nh;
        if (!Double.TryParse(parts[0], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out nx) ||
            !Double.TryParse(parts[1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out ny) ||
            !Double.TryParse(parts[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out nw) ||
            !Double.TryParse(parts[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out nh))
            return src;
        nx = Math.Max(0.0, Math.Min(0.99, nx));
        ny = Math.Max(0.0, Math.Min(0.99, ny));
        nw = Math.Max(0.01, Math.Min(1.0 - nx, nw));
        nh = Math.Max(0.01, Math.Min(1.0 - ny, nh));
        var rect = new Rectangle(
            (int)Math.Round(nx * src.Width),
            (int)Math.Round(ny * src.Height),
            Math.Max(1, (int)Math.Round(nw * src.Width)),
            Math.Max(1, (int)Math.Round(nh * src.Height))
        );
        if (rect.Right > src.Width) rect.Width = src.Width - rect.X;
        if (rect.Bottom > src.Height) rect.Height = src.Height - rect.Y;
        var cropped = src.Clone(rect, PixelFormat.Format32bppArgb);
        src.Dispose();
        return cropped;
    }

    static Dictionary<string, object> ComputeVisualDiff(Bitmap current, string prevPath, string diffOutPath)
    {
        if (String.IsNullOrWhiteSpace(prevPath) || !File.Exists(prevPath)) return null;
        try
        {
            using (var prevRaw = new Bitmap(prevPath))
            using (var prev = prevRaw.Width == current.Width && prevRaw.Height == current.Height
                ? new Bitmap(prevRaw)
                : new Bitmap(prevRaw, current.Width, current.Height))
            {
                int w = current.Width, h = current.Height;
                var rect = new Rectangle(0, 0, w, h);
                var bd1 = current.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                var bd2 = prev.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                int minX = w, minY = h, maxX = -1, maxY = -1;
                long changedPixels = 0;
                int stride = bd1.Stride;
                byte[] b1 = new byte[stride * h];
                byte[] b2 = new byte[stride * h];
                Marshal.Copy(bd1.Scan0, b1, 0, b1.Length);
                Marshal.Copy(bd2.Scan0, b2, 0, b2.Length);
                current.UnlockBits(bd1);
                prev.UnlockBits(bd2);

                int step = 2; // 2px stride for ultra-fast <8ms diff scan
                long sampled = 0;
                for (int y = 0; y < h; y += step)
                {
                    int row = y * stride;
                    for (int x = 0; x < w; x += step)
                    {
                        sampled++;
                        int idx = row + x * 4;
                        int dr = Math.Abs(b1[idx + 2] - b2[idx + 2]);
                        int dg = Math.Abs(b1[idx + 1] - b2[idx + 1]);
                        int db = Math.Abs(b1[idx] - b2[idx]);
                        if (dr + dg + db > 24)
                        {
                            changedPixels++;
                            if (x < minX) minX = x;
                            if (y < minY) minY = y;
                            if (x > maxX) maxX = x;
                            if (y > maxY) maxY = y;
                        }
                    }
                }

                double pct = sampled > 0 ? Math.Round((changedPixels * 100.0) / sampled, 2) : 0.0;
                Dictionary<string, object> diffBox = null;
                string savedDiffCrop = null;

                if (changedPixels > 0 && maxX >= minX && maxY >= minY)
                {
                    int pad = 28;
                    int cx = Math.Max(0, minX - pad);
                    int cy = Math.Max(0, minY - pad);
                    int cw = Math.Min(w - cx, (maxX - minX) + pad * 2);
                    int ch = Math.Min(h - cy, (maxY - minY) + pad * 2);
                    diffBox = new Dictionary<string, object> {
                        { "x", Math.Round((double)cx / w, 4) },
                        { "y", Math.Round((double)cy / h, 4) },
                        { "w", Math.Round((double)cw / w, 4) },
                        { "h", Math.Round((double)ch / h, 4) }
                    };
                    double areaRatio = ((double)cw * ch) / ((double)w * h);
                    if (!String.IsNullOrWhiteSpace(diffOutPath) && areaRatio < 0.72 && cw >= 16 && ch >= 16)
                    {
                        using (var crop = current.Clone(new Rectangle(cx, cy, cw, ch), PixelFormat.Format32bppArgb))
                        {
                            crop.Save(diffOutPath, ImageFormat.Png);
                            savedDiffCrop = diffOutPath;
                        }
                    }
                }

                return new Dictionary<string, object> {
                    { "changed", changedPixels > 0 },
                    { "changedPercent", pct },
                    { "diffBox", diffBox },
                    { "diffCropPath", savedDiffCrop }
                };
            }
        }
        catch
        {
            return null;
        }
    }

    static string GetArg(string[] args, string flag, string defVal = "")
    {
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (String.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase)) return args[i + 1];
        }
        return defVal;
    }

    static int Main(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;
        EnablePerMonitorDpi();
        var json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

        try
        {
            if (args.Length == 0 || String.Equals(args[0], "list", StringComparison.OrdinalIgnoreCase))
            {
                Console.WriteLine(json.Serialize(new { ok = true, windows = ListWindows() }));
                return 0;
            }

            if (String.Equals(args[0], "find-process", StringComparison.OrdinalIgnoreCase))
            {
                string target = GetArg(args, "--name", "").ToLowerInvariant();
                foreach (var w in ListWindows())
                {
                    if (Convert.ToString(w["process"]).ToLowerInvariant() == target)
                    {
                        uint pid = (uint)Convert.ToInt32(w["pid"]);
                        Console.WriteLine(json.Serialize(new { ok = true, path = GetProcessPath(pid), window = w }));
                        return 0;
                    }
                }
                Console.WriteLine(json.Serialize(new { ok = false, path = "" }));
                return 0;
            }

            if (String.Equals(args[0], "capture", StringComparison.OrdinalIgnoreCase))
            {
                long hwndVal = 0;
                Int64.TryParse(GetArg(args, "--hwnd", "0"), out hwndVal);
                string procFilter = GetArg(args, "--process", "").Trim().ToLowerInvariant();
                string titleFilter = GetArg(args, "--title", "").Trim().ToLowerInvariant();
                string outPath = GetArg(args, "--out", "");
                string cropSpec = GetArg(args, "--crop", "");
                string prevPath = GetArg(args, "--prev", "");
                string diffOutPath = GetArg(args, "--diffOut", "");
                int maxWidth = 1440;
                Int32.TryParse(GetArg(args, "--maxWidth", "1440"), out maxWidth);

                IntPtr targetHwnd = new IntPtr(hwndVal);
                Dictionary<string, object> meta = null;
                if (targetHwnd == IntPtr.Zero)
                {
                    foreach (var w in ListWindows())
                    {
                        string pn = Convert.ToString(w["process"]).ToLowerInvariant();
                        string tt = Convert.ToString(w["title"]).ToLowerInvariant();
                        bool matchProc = String.IsNullOrEmpty(procFilter) || pn.Contains(procFilter);
                        bool matchTitle = String.IsNullOrEmpty(titleFilter) || tt.Contains(titleFilter);
                        if (matchProc && matchTitle && (!String.IsNullOrEmpty(procFilter) || !String.IsNullOrEmpty(titleFilter)))
                        {
                            targetHwnd = new IntPtr(Convert.ToInt64(w["hwnd"]));
                            meta = w;
                            break;
                        }
                    }
                }
                if (targetHwnd == IntPtr.Zero)
                {
                    Console.WriteLine(json.Serialize(new { ok = false, error = "Target window not found. Call window_list to see available windows." }));
                    return 1;
                }

                bool minimized = IsIconic(targetHwnd);
                RECT r;
                if (!GetWindowRect(targetHwnd, out r))
                {
                    Console.WriteLine(json.Serialize(new { ok = false, error = "Failed to read window bounds." }));
                    return 1;
                }
                int wPx = r.Right - r.Left;
                int hPx = r.Bottom - r.Top;
                uint pid;
                GetWindowThreadProcessId(targetHwnd, out pid);
                string procName = meta != null ? Convert.ToString(meta["process"]) : GetProcessName(pid);
                string winTitle = meta != null ? Convert.ToString(meta["title"]) : GetTitle(targetHwnd);

                if (minimized || wPx <= 0 || hPx <= 0)
                {
                    Console.WriteLine(json.Serialize(new {
                        ok = false,
                        minimized = true,
                        hwnd = targetHwnd.ToInt64(),
                        process = procName,
                        title = winTitle,
                        error = "Window is currently minimized (Windows DWM pauses rendering minimized windows). Keep it non-minimized (it can stay completely behind other windows) for zero-interruption capture."
                    }));
                    return 0;
                }

                Bitmap bmp = new Bitmap(wPx, hPx, PixelFormat.Format32bppArgb);
                bool captured;
                using (var g = Graphics.FromImage(bmp))
                {
                    IntPtr hdc = g.GetHdc();
                    captured = PrintWindow(targetHwnd, hdc, PW_RENDERFULLCONTENT);
                    g.ReleaseHdc(hdc);
                }
                if (!captured)
                {
                    bmp.Dispose();
                    Console.WriteLine(json.Serialize(new { ok = false, error = "PrintWindow(PW_RENDERFULLCONTENT) returned false for this window." }));
                    return 1;
                }

                bmp = CropNormalized(bmp, cropSpec);
                bmp = ResizeIfNeeded(bmp, maxWidth);
                var diff = ComputeVisualDiff(bmp, prevPath, diffOutPath);

                int finalW = bmp.Width;
                int finalH = bmp.Height;
                if (!String.IsNullOrWhiteSpace(outPath))
                {
                    var dir = Path.GetDirectoryName(outPath);
                    if (!String.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                    bmp.Save(outPath, ImageFormat.Png);
                }
                bmp.Dispose();

                Console.WriteLine(json.Serialize(new {
                    ok = true,
                    hwnd = targetHwnd.ToInt64(),
                    pid = (int)pid,
                    process = procName,
                    title = winTitle,
                    minimized = false,
                    occludedSafe = true,
                    originalWidth = wPx,
                    originalHeight = hPx,
                    width = finalW,
                    height = finalH,
                    outPath = outPath,
                    visualDiff = diff
                }));
                return 0;
            }

            Console.WriteLine(json.Serialize(new { ok = false, error = "Unknown command: " + args[0] }));
            return 1;
        }
        catch (Exception ex)
        {
            Console.WriteLine(json.Serialize(new { ok = false, error = ex.Message }));
            return 1;
        }
    }
}
