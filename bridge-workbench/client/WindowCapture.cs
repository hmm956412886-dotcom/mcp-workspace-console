using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

static class WindowCaptureTool
{
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    sealed class CachedFrame
    {
        public int Width;
        public int Height;
        public int Stride;
        public byte[] Pixels;
    }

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
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    const uint PW_RENDERFULLCONTENT = 2;
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
    const int DWMWA_CLOAKED = 14;
    static readonly HashSet<string> PrivateProcesses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        "1password", "bitwarden", "keepass", "keepassxc", "lastpass", "lockapp", "credentialuibroker"
    };

    static readonly Dictionary<long, CachedFrame> FrameCache = new Dictionary<long, CachedFrame>();
    static readonly ImageCodecInfo JpegCodec = FindJpegCodec();

    static ImageCodecInfo FindJpegCodec()
    {
        foreach (var c in ImageCodecInfo.GetImageEncoders())
            if (c.MimeType == "image/jpeg") return c;
        return null;
    }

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
            string procName = GetProcessName(pid);
            if (PrivateProcesses.Contains(procName)) return true;
            list.Add(new Dictionary<string, object> {
                { "hwnd", hWnd.ToInt64() },
                { "pid", (int)pid },
                { "process", procName },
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
            g.InterpolationMode = InterpolationMode.Bilinear;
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
        if (!Double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out nx) ||
            !Double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out ny) ||
            !Double.TryParse(parts[2], NumberStyles.Float, CultureInfo.InvariantCulture, out nw) ||
            !Double.TryParse(parts[3], NumberStyles.Float, CultureInfo.InvariantCulture, out nh))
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

    static byte[] EncodeBitmap(Bitmap bmp, bool usePng, int quality, out string mime)
    {
        using (var ms = new MemoryStream())
        {
            if (usePng || JpegCodec == null)
            {
                mime = "image/png";
                bmp.Save(ms, ImageFormat.Png);
            }
            else
            {
                mime = "image/jpeg";
                using (var ep = new EncoderParameters(1))
                {
                    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(40, Math.Min(95, quality)));
                    bmp.Save(ms, JpegCodec, ep);
                }
            }
            return ms.ToArray();
        }
    }

    static CachedFrame ExtractPixels(Bitmap bmp)
    {
        var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
        var bd = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        byte[] buf = new byte[bd.Stride * bmp.Height];
        Marshal.Copy(bd.Scan0, buf, 0, buf.Length);
        bmp.UnlockBits(bd);
        return new CachedFrame { Width = bmp.Width, Height = bmp.Height, Stride = bd.Stride, Pixels = buf };
    }

    static Dictionary<string, object> DiffInMemory(Bitmap currentBmp, CachedFrame cur, CachedFrame prev, bool usePng, int quality)
    {
        if (prev == null || prev.Width != cur.Width || prev.Height != cur.Height) return null;
        int w = cur.Width, h = cur.Height, stride = cur.Stride;
        byte[] b1 = cur.Pixels, b2 = prev.Pixels;
        int minX = w, minY = h, maxX = -1, maxY = -1;
        long changed = 0, sampled = 0;

        for (int y = 0; y < h; y += 2)
        {
            int row = y * stride;
            for (int x = 0; x < w; x += 2)
            {
                sampled++;
                int idx = row + x * 4;
                int delta = Math.Abs(b1[idx + 2] - b2[idx + 2]) + Math.Abs(b1[idx + 1] - b2[idx + 1]) + Math.Abs(b1[idx] - b2[idx]);
                if (delta > 24)
                {
                    changed++;
                    if (x < minX) minX = x;
                    if (y < minY) minY = y;
                    if (x > maxX) maxX = x;
                    if (y > maxY) maxY = y;
                }
            }
        }

        double pct = sampled > 0 ? Math.Round((changed * 100.0) / sampled, 2) : 0.0;
        Dictionary<string, object> diffBox = null;
        string diffImageBase64 = null;
        string diffMime = null;

        if (changed > 0 && maxX >= minX && maxY >= minY)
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
            if (areaRatio < 0.72 && cw >= 16 && ch >= 16)
            {
                using (var crop = currentBmp.Clone(new Rectangle(cx, cy, cw, ch), PixelFormat.Format32bppArgb))
                {
                    byte[] cropBytes = EncodeBitmap(crop, usePng, quality, out diffMime);
                    diffImageBase64 = Convert.ToBase64String(cropBytes);
                }
            }
        }

        return new Dictionary<string, object> {
            { "changed", changed > 0 },
            { "changedPercent", pct },
            { "diffBox", diffBox },
            { "diffImageBase64", diffImageBase64 },
            { "diffMimeType", diffMime }
        };
    }

    static string Str(Dictionary<string, object> m, string k, string defVal = "")
    {
        object v;
        return m != null && m.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : defVal;
    }

    static int IntVal(Dictionary<string, object> m, string k, int defVal)
    {
        object v;
        int n;
        if (m != null && m.TryGetValue(k, out v) && v != null && Int32.TryParse(Convert.ToString(v), out n)) return n;
        return defVal;
    }

    static long LongVal(Dictionary<string, object> m, string k, long defVal)
    {
        object v;
        long n;
        if (m != null && m.TryGetValue(k, out v) && v != null && Int64.TryParse(Convert.ToString(v), out n)) return n;
        return defVal;
    }

    static bool BoolVal(Dictionary<string, object> m, string k, bool defVal)
    {
        object v;
        if (m != null && m.TryGetValue(k, out v) && v != null) return Convert.ToBoolean(v);
        return defVal;
    }

    static object HandleRequest(Dictionary<string, object> req)
    {
        string cmd = Str(req, "cmd", "list").ToLowerInvariant();
        if (cmd == "list")
            return new { ok = true, windows = ListWindows() };

        if (cmd == "find-process")
        {
            string target = Str(req, "name").ToLowerInvariant();
            foreach (var w in ListWindows())
            {
                if (Convert.ToString(w["process"]).ToLowerInvariant() == target)
                {
                    uint pid = (uint)Convert.ToInt32(w["pid"]);
                    return new { ok = true, path = GetProcessPath(pid), window = w };
                }
            }
            return new { ok = false, path = "" };
        }

        if (cmd == "capture")
        {
            long hwndVal = LongVal(req, "hwnd", 0);
            string procFilter = Str(req, "process").Trim().ToLowerInvariant();
            string titleFilter = Str(req, "title").Trim().ToLowerInvariant();
            string cropSpec = Str(req, "crop");
            string outPath = Str(req, "outPath");
            int maxWidth = IntVal(req, "maxWidth", 1440);
            int quality = IntVal(req, "quality", 82);
            bool usePng = Str(req, "format", "jpeg").ToLowerInvariant() == "png";
            bool comparePrev = BoolVal(req, "comparePrevious", true);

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
                return new { ok = false, error = "Target window not found. Call window_list to see available windows." };

            bool minimized = IsIconic(targetHwnd);
            RECT r;
            if (!GetWindowRect(targetHwnd, out r))
                return new { ok = false, error = "Failed to read window bounds." };
            int wPx = r.Right - r.Left, hPx = r.Bottom - r.Top;
            uint pid;
            GetWindowThreadProcessId(targetHwnd, out pid);
            string procName = meta != null ? Convert.ToString(meta["process"]) : GetProcessName(pid);
            string winTitle = meta != null ? Convert.ToString(meta["title"]) : GetTitle(targetHwnd);

            if (minimized || wPx <= 0 || hPx <= 0)
            {
                return new {
                    ok = false, minimized = true, hwnd = targetHwnd.ToInt64(), process = procName, title = winTitle,
                    error = "Window is currently minimized (Windows DWM pauses rendering minimized windows). Keep it non-minimized (it can stay completely behind other windows) for zero-interruption capture."
                };
            }

            Bitmap bmp = new Bitmap(wPx, hPx, PixelFormat.Format32bppArgb);
            bool captured;
            using (var g = Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                captured = PrintWindow(targetHwnd, hdc, PW_RENDERFULLCONTENT);
                g.ReleaseHdc(hdc);
            }
            if (!captured) { bmp.Dispose(); return new { ok = false, error = "PrintWindow(PW_RENDERFULLCONTENT) failed." }; }

            // Trim invisible Windows 11 DWM drop-shadow borders so split-screen/single-window captures are pixel-clean
            RECT ext;
            if (DwmGetWindowAttribute(targetHwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out ext, Marshal.SizeOf(typeof(RECT))) == 0)
            {
                int dx = Math.Max(0, ext.Left - r.Left);
                int dy = Math.Max(0, ext.Top - r.Top);
                int dw = Math.Min(bmp.Width - dx, ext.Right - ext.Left);
                int dh = Math.Min(bmp.Height - dy, ext.Bottom - ext.Top);
                if (dw >= 60 && dh >= 40 && (dx > 0 || dy > 0 || dw < bmp.Width || dh < bmp.Height))
                {
                    var trimmed = bmp.Clone(new Rectangle(dx, dy, dw, dh), PixelFormat.Format32bppArgb);
                    bmp.Dispose();
                    bmp = trimmed;
                }
            }

            bmp = CropNormalized(bmp, cropSpec);
            bmp = ResizeIfNeeded(bmp, maxWidth);

            Dictionary<string, object> diff = null;
            if (comparePrev)
            {
                var curPixels = ExtractPixels(bmp);
                CachedFrame prevPixels;
                long key = targetHwnd.ToInt64();
                if (FrameCache.TryGetValue(key, out prevPixels))
                    diff = DiffInMemory(bmp, curPixels, prevPixels, usePng, quality);
                if (FrameCache.Count > 16) FrameCache.Clear();
                FrameCache[key] = curPixels;
            }

            string mime;
            byte[] encoded = EncodeBitmap(bmp, usePng, quality, out mime);
            int finalW = bmp.Width, finalH = bmp.Height;
            bmp.Dispose();

            if (!String.IsNullOrWhiteSpace(outPath))
            {
                var dir = Path.GetDirectoryName(outPath);
                if (!String.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.WriteAllBytes(outPath, encoded);
            }

            return new {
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
                mimeType = mime,
                imageBytes = encoded.Length,
                imageBase64 = Convert.ToBase64String(encoded),
                visualDiff = diff
            };
        }

        return new { ok = false, error = "Unknown command: " + cmd };
    }

    static int Main(string[] args)
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;
        EnablePerMonitorDpi();
        var json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };

        if (args.Length > 0 && String.Equals(args[0], "--daemon", StringComparison.OrdinalIgnoreCase))
        {
            Console.WriteLine("{\"ready\":true}");
            Console.Out.Flush();
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                if (String.IsNullOrWhiteSpace(line)) continue;
                object id = null;
                try
                {
                    var req = json.Deserialize<Dictionary<string, object>>(line);
                    if (req != null) req.TryGetValue("id", out id);
                    if (Str(req, "cmd") == "quit") break;
                    var data = HandleRequest(req);
                    Console.WriteLine(json.Serialize(new { id = id, data = data }));
                }
                catch (Exception ex)
                {
                    Console.WriteLine(json.Serialize(new { id = id, data = new { ok = false, error = ex.Message } }));
                }
                Console.Out.Flush();
            }
            return 0;
        }

        // Single-shot CLI compatibility
        var map = new Dictionary<string, object> { { "cmd", args.Length > 0 ? args[0] : "list" } };
        for (int i = 1; i < args.Length - 1; i += 2)
            map[args[i].TrimStart('-')] = args[i + 1];
        Console.WriteLine(json.Serialize(HandleRequest(map)));
        return 0;
    }
}
