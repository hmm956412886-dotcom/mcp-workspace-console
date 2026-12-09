using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class DesktopWorkbench : Form
{
    const string Address = "https://omni-workbench.local/";
    static readonly HashSet<string> Allowed = new HashSet<string> {
        "GET /api/status", "GET /api/audit", "GET /api/memory", "GET /api/snapshots",
        "POST /api/owner", "POST /api/select-folder", "POST /api/settings", "POST /api/pause", "POST /api/desktop-tools",
        "POST /api/rollback", "POST /api/license", "POST /api/restart", "POST /api/shutdown"
    };
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    readonly HttpClient local = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) {
        Timeout = TimeSpan.FromSeconds(45), MaxResponseContentBufferSize = 8 * 1024 * 1024
    };
    readonly string binding = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Omni.instance");
    readonly string windowStateFile = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Omni Local Bridge", "window-state.json");
    readonly string product;
    readonly string page;
    string state;
    string probedUrl;
    string probeReport;
    DateTime nextProbe;
    bool currentDark;

    internal DesktopWorkbench() {
        Text = "Local Bridge";
        double dpiScale = GetSystemDpiScale();
        var workArea = Screen.FromPoint(Cursor.Position).WorkingArea;
        int minW = Math.Min((int)Math.Round(760 * dpiScale), Math.Max(600, workArea.Width - 40));
        int minH = Math.Min((int)Math.Round(540 * dpiScale), Math.Max(440, workArea.Height - 40));
        int initW = Math.Min((int)Math.Round(1120 * dpiScale), Math.Max(minW, (int)(workArea.Width * 0.80)));
        int initH = Math.Min((int)Math.Round(740 * dpiScale), Math.Max(minH, (int)(workArea.Height * 0.84)));
        initW = Math.Min(initW, workArea.Width - 32);
        initH = Math.Min(initH, workArea.Height - 32);
        MinimumSize = new Size(minW, minH);
        Size = new Size(initW, initH);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.Sizable;
        ShowIcon = false;
        LoadWindowState(minW, minH);
        Color initBg = currentDark ? Color.FromArgb(12, 12, 14) : Color.FromArgb(247, 247, 247);
        BackColor = initBg;
        view.DefaultBackgroundColor = initBg;
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        string manifest = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "package.json");
        product = File.Exists(manifest)
            ? Convert.ToString(json.Deserialize<Dictionary<string, object>>(File.ReadAllText(manifest))["name"])
            : "omni-local-bridge";
        state = IsFree ? Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".state") :
            File.Exists(binding) ? File.ReadAllText(binding).Trim() : "";
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Workbench.html"))
        using (var reader = new StreamReader(stream)) page = reader.ReadToEnd();
        Controls.Add(view);
        HandleCreated += delegate { ApplyWindowChrome(currentDark); };
        FormClosing += delegate { SaveWindowState(); };
        Shown += OpenWorkbench;
    }

    [DllImport("user32.dll")] static extern uint GetDpiForSystem();
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    static double GetSystemDpiScale() {
        try {
            uint dpi = GetDpiForSystem();
            if (dpi >= 96 && dpi <= 480) return dpi / 96.0;
        } catch { }
        return 1.0;
    }

    void LoadWindowState(int minW, int minH) {
        try {
            if (!File.Exists(windowStateFile)) return;
            var saved = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(windowStateFile));
            if (saved == null) return;
            object rawDark;
            if (saved.TryGetValue("dark", out rawDark)) currentDark = Convert.ToBoolean(rawDark);
            object rawX, rawY, rawW, rawH;
            if (saved.TryGetValue("x", out rawX) && saved.TryGetValue("y", out rawY) &&
                saved.TryGetValue("width", out rawW) && saved.TryGetValue("height", out rawH)) {
                int x = Convert.ToInt32(rawX);
                int y = Convert.ToInt32(rawY);
                int w = Math.Max(minW, Convert.ToInt32(rawW));
                int h = Math.Max(minH, Convert.ToInt32(rawH));
                var rect = new Rectangle(x, y, w, h);
                bool visibleOnAnyScreen = false;
                foreach (var screen in Screen.AllScreens) {
                    var inter = Rectangle.Intersect(screen.WorkingArea, rect);
                    if (inter.Width >= 200 && inter.Height >= 150) {
                        visibleOnAnyScreen = true;
                        break;
                    }
                }
                if (visibleOnAnyScreen) {
                    StartPosition = FormStartPosition.Manual;
                    Bounds = rect;
                }
            }
            object rawMax;
            if (saved.TryGetValue("maximized", out rawMax) && Convert.ToBoolean(rawMax)) {
                WindowState = FormWindowState.Maximized;
            }
        } catch { }
    }

    void SaveWindowState() {
        try {
            var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var dir = Path.GetDirectoryName(windowStateFile);
            if (!String.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(windowStateFile, json.Serialize(new {
                x = bounds.X,
                y = bounds.Y,
                width = bounds.Width,
                height = bounds.Height,
                maximized = WindowState == FormWindowState.Maximized,
                dark = currentDark
            }));
        } catch { }
    }

    void ApplyWindowChrome(bool dark) {
        currentDark = dark;
        try {
            int round = 2; // DWMWCP_ROUND (Windows 11 native rounded corners)
            DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int));
            int useDark = dark ? 1 : 0;
            DwmSetWindowAttribute(Handle, 20, ref useDark, sizeof(int));
            // COLORREF is 0x00BBGGRR: Light #F7F7F7, Dark #0C0C0E
            int caption = dark ? 0x000E0C0C : 0x00F7F7F7;
            DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            // Hide redundant caption text in the title bar while preserving "Local Bridge" in Taskbar / Alt+Tab
            DwmSetWindowAttribute(Handle, 36, ref caption, sizeof(int));
            int border = dark ? 0x0026262A : 0x00EBEBEB;
            DwmSetWindowAttribute(Handle, 34, ref border, sizeof(int));
            Color bg = dark ? Color.FromArgb(12, 12, 14) : Color.FromArgb(247, 247, 247);
            BackColor = bg;
            view.DefaultBackgroundColor = bg;
        } catch { }
    }

    // Silently wake Tailscale client/service on startup if installed & not running (never modifies Tailscale config)
    void EnsureTailscaleRunning() {
        Task.Run(() => {
            try {
                string ipn = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tailscale", "tailscale-ipn.exe");
                if (!File.Exists(ipn)) return;
                if (Process.GetProcessesByName("tailscale-ipn").Length > 0) return;
                Process.Start(new ProcessStartInfo {
                    FileName = ipn,
                    UseShellExecute = true,
                    WindowStyle = ProcessWindowStyle.Minimized
                });
            } catch { }
        });
    }

    async void OpenWorkbench(object sender, EventArgs args) {
        EnsureTailscaleRunning();
        try {
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Omni Local Bridge", "Workbench");
            await view.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, profile));
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.NavigationStarting += (s, e) => { if (e.Uri != Address) e.Cancel = true; };
            web.FrameNavigationStarting += (s, e) => {
                string u = e.Uri ?? "";
                bool okFrame = u == "about:blank" || u == "about:srcdoc" ||
                    u.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase) ||
                    u.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase) ||
                    u.StartsWith(Address, StringComparison.OrdinalIgnoreCase);
                if (!okFrame) e.Cancel = true;
            };
            web.NewWindowRequested += (s, e) => e.Handled = true;
            web.DownloadStarting += (s, e) => e.Cancel = true;
            web.PermissionRequested += (s, e) => e.State = CoreWebView2PermissionState.Deny;
            web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            web.WebResourceRequested += Dispatch;
            web.WebMessageReceived += (s, e) => {
                try {
                    var msg = json.Deserialize<Dictionary<string, object>>(e.TryGetWebMessageAsString());
                    if (msg != null && Convert.ToString(msg["type"]) == "theme") {
                        bool isDark = Convert.ToBoolean(msg["dark"]);
                        BeginInvoke((Action)(() => ApplyWindowChrome(isDark)));
                    }
                } catch { }
            };
            web.Navigate(Address);
            if (IsFree && File.Exists(SettingsFile)) {
                try { StartExistingInstance(); }
                catch (Exception error) { File.WriteAllText(StartLog, error.ToString()); }
            }
        } catch (Exception error) {
            MessageBox.Show(this, "本地界面无法启动。请检查 Microsoft Edge WebView2 Runtime。" +
                Environment.NewLine + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }



    CoreWebView2WebResourceResponse RawResponse(int status, byte[] bytes, string contentType) {
        string headers = "Content-Type: " + contentType + "\r\nCache-Control: no-store\r\n";
        return view.CoreWebView2.Environment.CreateWebResourceResponse(
            new MemoryStream(bytes), status, ((HttpStatusCode)status).ToString(), headers);
    }

    static string DecodeBase64Url(string input) {
        string s = (input ?? "").Replace('-', '+').Replace('_', '/');
        switch (s.Length % 4) {
            case 2: s += "=="; break;
            case 3: s += "="; break;
        }
        return Encoding.UTF8.GetString(Convert.FromBase64String(s));
    }

    CoreWebView2WebResourceResponse Response(int status, string body, string type = "application/json") {
        string headers = "Content-Type: " + type + "; charset=utf-8\r\nCache-Control: no-store\r\n" +
            "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
            "connect-src 'self'; img-src data: https://omni-workbench.local; font-src data:; " +
            "frame-src http://127.0.0.1:* http://localhost:* https://omni-workbench.local blob: data:; " +
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
        return view.CoreWebView2.Environment.CreateWebResourceResponse(
            new MemoryStream(Encoding.UTF8.GetBytes(body)), status, ((HttpStatusCode)status).ToString(), headers);
    }

    Dictionary<string, object> ReadJsonPayload(Stream input) {
        byte[] raw = ReadRequestBody(input, 65536);
        if (raw.Length == 0) return new Dictionary<string, object>();
        return json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(raw)) ?? new Dictionary<string, object>();
    }

    static string GetStr(Dictionary<string, object> map, string key) {
        object val;
        return map != null && map.TryGetValue(key, out val) && val != null ? Convert.ToString(val) : "";
    }

    static bool GetBool(Dictionary<string, object> map, string key) {
        object val;
        return map != null && map.TryGetValue(key, out val) && val != null && Convert.ToBoolean(val);
    }

    async void Dispatch(object sender, CoreWebView2WebResourceRequestedEventArgs args) {
        using (var pending = args.GetDeferral()) {
            try {
                var uri = new Uri(args.Request.Uri);
                string verb = args.Request.Method;
                string route = verb + " " + uri.AbsolutePath;
                if (uri.GetLeftPart(UriPartial.Authority) + "/" != Address) {
                    // Allow localhost/127.0.0.1 subresources inside the built-in Preview iframe
                    if (uri.IsLoopback && (uri.Scheme == "http" || uri.Scheme == "https")) return;
                    args.Response = Response(403, "{}");
                } else if (route == "GET /") {
                    args.Response = Response(200, page, "text/html");
                } else if (verb == "GET" && uri.AbsolutePath.StartsWith("/desktop/preview/", StringComparison.Ordinal)) {
                    string rest = uri.AbsolutePath.Substring("/desktop/preview/".Length);
                    int slash = rest.IndexOf('/');
                    if (slash <= 0) {
                        args.Response = Response(400, "{}");
                    } else {
                        string rootPath = DecodeBase64Url(rest.Substring(0, slash));
                        string relPath = Uri.UnescapeDataString(rest.Substring(slash + 1));
                        string full = ProjectInspector.ResolveContainedPath(rootPath, relPath);
                        if (Directory.Exists(full)) full = Path.Combine(full, "index.html");
                        if (!File.Exists(full)) {
                            args.Response = Response(404, "{}");
                        } else {
                            byte[] raw = await Task.Run(() => File.ReadAllBytes(full));
                            args.Response = RawResponse(200, raw, ProjectInspector.GetPreviewMime(full));
                        }
                    }
                } else if (route == "GET /desktop/environment") {
                    args.Response = Response(200, json.Serialize(new {
                        firstSetup = IsFree, configured = File.Exists(Path.Combine(state, "settings.json")) || (IsFree && File.Exists(SettingsBackup)),
                        controlReady = File.Exists(Path.Combine(state, "native-client.key")),
                        startupProblem = LastStartProblem(), settingsDamaged = SettingsDamaged(), product = product
                    }));
                } else if (route == "GET /desktop/projects") {
                    args.Response = Response(200, json.Serialize(ProjectInspector.LoadProjectsRegistry(json)));
                } else if (route == "POST /desktop/projects") {
                    var body = ReadJsonPayload(args.Request.Content);
                    var list = new List<string>();
                    object rawArr;
                    if (body.TryGetValue("projects", out rawArr) && rawArr is System.Collections.IEnumerable) {
                        foreach (var item in (System.Collections.IEnumerable)rawArr) {
                            if (item != null) list.Add(Convert.ToString(item));
                        }
                    }
                    args.Response = Response(200, json.Serialize(ProjectInspector.SaveProjectsRegistry(json, list)));
                } else if (route == "POST /desktop/fs/list") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    string rel = GetStr(body, "relPath");
                    bool showHidden = GetBool(body, "showHidden");
                    var res = await Task.Run(() => ProjectInspector.ListDirectory(root, rel, showHidden));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/fs/read") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    string rel = GetStr(body, "relPath");
                    var res = await Task.Run(() => ProjectInspector.ReadFile(root, rel));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/fs/open") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string targetPath = GetStr(body, "path");
                    string mode = GetStr(body, "mode");
                    var res = await Task.Run(() => ProjectInspector.OpenPath(targetPath, mode));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/git/summary") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    var res = await Task.Run(() => ProjectInspector.GetGitSummary(root));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/git/diff") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    string filePath = GetStr(body, "filePath");
                    bool untracked = GetBool(body, "untracked");
                    var res = await Task.Run(() => ProjectInspector.GetGitDiff(root, filePath, untracked));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/git/commit-files") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    string commitHash = GetStr(body, "commitHash");
                    var res = await Task.Run(() => ProjectInspector.GetCommitFiles(root, commitHash));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/git/commit-diff") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    string commitHash = GetStr(body, "commitHash");
                    string filePath = GetStr(body, "filePath");
                    var res = await Task.Run(() => ProjectInspector.GetCommitFileDiff(root, commitHash, filePath));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/git/revert") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string root = GetStr(body, "root");
                    string filePath = GetStr(body, "filePath");
                    bool untracked = GetBool(body, "untracked");
                    var res = await Task.Run(() => ProjectInspector.RevertGitFile(root, filePath, untracked));
                    args.Response = Response(200, json.Serialize(res));
                } else if (route == "POST /desktop/open-url") {
                    var body = ReadJsonPayload(args.Request.Content);
                    string targetUrl = GetStr(body, "url");
                    Uri parsed;
                    if (Uri.TryCreate(targetUrl, UriKind.Absolute, out parsed) &&
                        (parsed.Scheme == "http" || parsed.Scheme == "https")) {
                        Process.Start(new ProcessStartInfo(parsed.AbsoluteUri) { UseShellExecute = true });
                        args.Response = Response(200, json.Serialize(new { ok = true }));
                    } else {
                        args.Response = Response(400, json.Serialize(new { ok = false, error = "无效的网址。" }));
                    }
                } else if (IsFree && route == "POST /desktop/cancel-install") {
                    args.Response = Response(200, json.Serialize(await CancelInstall()));
                } else if (IsFree && route == "POST /desktop/recover-settings") {
                    args.Response = Response(200, json.Serialize(await RecoverSettings()));
                } else if (IsFree && route == "POST /desktop/install") {
                    args.Response = Response(200, json.Serialize(await RunSetup(args.Request.Content)));
                } else if (route == "POST /api/select-folder") {
                    Activate();
                    BringToFront();
                    string picked = NativeFolderPicker.Show(this, "选择文件夹");
                    args.Response = Response(200, json.Serialize(new { ok = true, path = picked }));
                } else if (route == "POST /desktop/choose") {
                    Activate();
                    BringToFront();
                    if (IsFree) {
                        args.Response = Response(200, json.Serialize(new { ok = true, path = NativeFolderPicker.Show(this, "选择项目工作区文件夹") }));
                        return;
                    }
                    ChooseInstance();
                    args.Response = Response(200, json.Serialize(new { ok = true }));
                } else if (route == "POST /desktop/start") { EnsureTailscaleRunning();
                    StartExistingInstance();
                    args.Response = Response(200, json.Serialize(new { ok = true }));
                } else if (route == "POST /desktop/windows-mcp-download") {
                    Process.Start(new ProcessStartInfo("https://pypi.org/project/windows-mcp/0.8.5/") { UseShellExecute = true });
                    args.Response = Response(200, json.Serialize(new { ok = true }));
                } else if (route == "GET /desktop/route") {
                    args.Response = Response(200, json.Serialize(new { result = await ProbeRoute() }));
                } else if (Allowed.Contains(route)) {
                    using (var response = await Forward(uri.PathAndQuery, verb, args.Request.Content)) {
                        args.Response = Response((int)response.StatusCode, await response.Content.ReadAsStringAsync());
                    }
                } else {
                    args.Response = Response(404, "{}");
                }
            } catch (Exception error) {
                args.Response = Response(503, json.Serialize(new { ok = false, error = error.Message }));
            }
        }
    }

    async Task<HttpResponseMessage> Forward(string path, string method, Stream input) {
        if (String.IsNullOrWhiteSpace(state) || !File.Exists(Path.Combine(state, "settings.json")))
            throw new IOException("请在「安装与配置」选择已有 Omni 实例目录。");
        string keyPath = Path.Combine(state, "native-client.key");
        if (!File.Exists(keyPath)) throw new IOException("实例尚未准备本机控制凭据。请检查服务版本和启动状态。");
        var settings = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(state, "settings.json")));
        object configured;
        int standard = product == "gpt-local-bridge" ? 3132 : product == "gemini-local-bridge" ? 3136 : 3140;
        int fromEnvironment;
        if (IsFree && Int32.TryParse(Environment.GetEnvironmentVariable("CONSOLE_PORT"), out fromEnvironment)) standard = fromEnvironment;
        int port = settings.TryGetValue("consolePort", out configured) ? Convert.ToInt32(configured) : standard;
        if (port < 1024 || port > 65535) throw new IOException("实例控制端口无效。");
        using (var outbound = new HttpRequestMessage(new HttpMethod(method), "http://127.0.0.1:" + port + path)) {
            outbound.Headers.Add(IsFree ? "x-console-session" : "x-native-key", File.ReadAllText(keyPath).Trim());
            if (method == "POST") {
                byte[] body = ReadRequestBody(input, 65536);
                outbound.Content = new ByteArrayContent(body.Length == 0 ? Encoding.UTF8.GetBytes("{}") : body);
                outbound.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
            }
            return await local.SendAsync(outbound);
        }
    }

    static byte[] ReadRequestBody(Stream input, int limit) {
        if (input == null) return new byte[0];
        var buffer = new byte[4096];
        using (var body = new MemoryStream()) {
            // The WebView2 request stream only accepts a zero destination offset.
            int read;
            while ((read = input.Read(buffer, 0, buffer.Length)) > 0) {
                if (body.Length + read > limit) throw new IOException("请求过大。");
                body.Write(buffer, 0, read);
            }
            return body.ToArray();
        }
    }

    void ChooseInstance() {
        using (var picker = new FolderBrowserDialog { Description = "选择 Omni 实例的安装目录或其 .state 目录" }) {
            if (picker.ShowDialog(this) != DialogResult.OK) return;
            var selected = picker.SelectedPath;
            if (!File.Exists(Path.Combine(selected, "settings.json"))) selected = Path.Combine(selected, ".state");
            if (!File.Exists(Path.Combine(selected, "settings.json")) || !File.Exists(Path.Combine(selected, "owner-password.txt")))
                throw new IOException("所选目录没有可识别的 Omni 实例数据。");
            File.WriteAllText(binding, selected);
            state = selected;
            probedUrl = null;
        }
    }

    void StartExistingInstance() { StartFreeService(); }

    async Task<string> ProbeRoute() {
        Dictionary<string, object> status;
        using (var response = await Forward("/api/status", "GET", null)) {
            if (!response.IsSuccessStatusCode) throw new IOException("本机工作台无法读取服务状态。");
            status = json.Deserialize<Dictionary<string, object>>(await response.Content.ReadAsStringAsync());
        }
        string url = Convert.ToString(status["mcpUrl"]);
        if (new Uri(url).IsLoopback) return "仅本机运行，尚未启用公网入口。";
        if (url == probedUrl && DateTime.UtcNow < nextProbe) return probeReport;
        string result = await Task.Run(() => RouteCheck.Check(url, product, Convert.ToInt32(status["bridgePort"])));
        probedUrl = url;
        probeReport = result;
        nextProbe = DateTime.UtcNow.AddSeconds(30);
        return result;
    }
}

static class BridgeProgram
{
    static void VerifyPackage() {
#if GPT_FREE
        const string expectedProduct = "gpt-local-bridge";
#elif GEMINI_FREE
        const string expectedProduct = "gemini-local-bridge";
#else
        throw new IOException("请按 README 选择产品后重新编译。");
#endif
#if GPT_FREE || GEMINI_FREE
        const string expectedVersion = "1.0.2";
        string root = AppDomain.CurrentDomain.BaseDirectory;
        foreach (string item in new[] { "package.json", "package-lock.json", "WebView2Loader.dll",
                 "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
                 @"scripts\installer.ps1", @"scripts\start-configured.ps1", @"src\server.mjs" }) {
            if (!File.Exists(Path.Combine(root, item)))
                throw new IOException("安装包缺少 " + item + "。请完整解压对应 ZIP，再打开客户端。");
        }
        var reader = new JavaScriptSerializer();
        foreach (string item in new[] { "package.json", "package-lock.json" }) {
            Dictionary<string, object> manifest;
            try { manifest = reader.Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(root, item))); }
            catch (ArgumentException) { throw new IOException("安装包清单损坏。请重新下载并完整解压对应 ZIP。"); }
            object foundProduct, foundVersion;
            if (manifest == null || !manifest.TryGetValue("name", out foundProduct) ||
                !manifest.TryGetValue("version", out foundVersion) ||
                !String.Equals(Convert.ToString(foundProduct), expectedProduct, StringComparison.Ordinal) ||
                !String.Equals(Convert.ToString(foundVersion), expectedVersion, StringComparison.Ordinal)) {
                throw new IOException("客户端与安装文件的产品或版本不同。请完整解压对应 ZIP 到新文件夹，再打开客户端。");
            }
        }
#endif
    }

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static void EnablePerMonitorDpi() {
        try {
            // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch { }
        try { SetProcessDPIAware(); } catch { }
    }

    [STAThread]
    static void Main() {
        EnablePerMonitorDpi();
        ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try {
            VerifyPackage();
        } catch (Exception error) {
            MessageBox.Show(error.Message, "本地桥安装包无法打开", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        RunWorkbench();
    }


    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void RunWorkbench() {
        Application.Run(new DesktopWorkbench());
    }
}
