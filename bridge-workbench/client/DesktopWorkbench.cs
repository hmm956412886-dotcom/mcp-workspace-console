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
using System.Threading;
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
    static readonly string[] WatchIgnoreSegments = {
        "\\node_modules\\", "\\.git\\objects\\", "\\.git\\logs\\", "\\dist\\", "\\build\\", "\\.state\\", "\\bin\\", "\\obj\\", "\\.next\\", "\\.venv\\", "\\__pycache__\\"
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
    readonly Dictionary<string, Func<Dictionary<string, object>, Task<object>>> desktopRoutes;
    readonly object watchLock = new object();

    FileSystemWatcher fsWatcher;
    System.Threading.Timer fsDebounce;
    string watchedRoot = "";
    string state;
    string probedUrl;
    string probeReport;
    DateTime nextProbe;
    bool currentDark;

    internal DesktopWorkbench() {
        json.MaxJsonLength = 16 * 1024 * 1024;
        Text = "Local Bridge";
        double dpiScale = GetSystemDpiScale();
        var workArea = Screen.FromPoint(Cursor.Position).WorkingArea;
        int minW = Math.Min((int)Math.Round(760 * dpiScale), Math.Max(600, workArea.Width - 40));
        int minH = Math.Min((int)Math.Round(540 * dpiScale), Math.Max(440, workArea.Height - 40));
        int initW = Math.Min(Math.Min((int)Math.Round(1120 * dpiScale), Math.Max(minW, (int)(workArea.Width * 0.80))), workArea.Width - 32);
        int initH = Math.Min(Math.Min((int)Math.Round(740 * dpiScale), Math.Max(minH, (int)(workArea.Height * 0.84))), workArea.Height - 32);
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
        desktopRoutes = BuildDesktopRoutes();
        Controls.Add(view);
        HandleCreated += delegate { ApplyWindowChrome(currentDark); };
        FormClosing += delegate { StopWatcher(); SaveWindowState(); };
        Shown += OpenWorkbench;
    }

    Dictionary<string, Func<Dictionary<string, object>, Task<object>>> BuildDesktopRoutes() {
        return new Dictionary<string, Func<Dictionary<string, object>, Task<object>>>(StringComparer.Ordinal) {
            { "GET /desktop/environment", _ => Task.FromResult<object>(new {
                firstSetup = IsFree,
                configured = File.Exists(Path.Combine(state, "settings.json")) || (IsFree && File.Exists(SettingsBackup)),
                controlReady = File.Exists(Path.Combine(state, "native-client.key")),
                startupProblem = LastStartProblem(), settingsDamaged = SettingsDamaged(), product = product
            }) },
            { "GET /desktop/projects", _ => Task.FromResult(ProjectInspector.LoadProjectsRegistry(json)) },
            { "POST /desktop/projects", body => {
                var list = new List<string>();
                object rawArr;
                if (body.TryGetValue("projects", out rawArr) && rawArr is System.Collections.IEnumerable) {
                    foreach (var item in (System.Collections.IEnumerable)rawArr)
                        if (item != null) list.Add(Convert.ToString(item));
                }
                return Task.FromResult(ProjectInspector.SaveProjectsRegistry(json, list));
            } },
            { "POST /desktop/watch", body => {
                UpdateWatcher(GetStr(body, "root"));
                return Task.FromResult<object>(new { ok = true, watching = watchedRoot });
            } },
            { "POST /desktop/fs/list", body => Task.Run(() => ProjectInspector.ListDirectory(GetStr(body, "root"), GetStr(body, "relPath"), GetBool(body, "showHidden"))) },
            { "POST /desktop/fs/read", body => Task.Run(() => ProjectInspector.ReadFile(GetStr(body, "root"), GetStr(body, "relPath"))) },
            { "POST /desktop/fs/open", body => Task.Run(() => ProjectInspector.OpenPath(GetStr(body, "path"), GetStr(body, "mode"))) },
            { "POST /desktop/git/summary", body => {
                string root = GetStr(body, "root");
                bool force = GetBool(body, "force");
                if (!String.IsNullOrWhiteSpace(root)) UpdateWatcher(root);
                return Task.Run(() => ProjectInspector.GetGitSummary(root, force));
            } },
            { "POST /desktop/git/diff", body => Task.Run(() => ProjectInspector.GetGitDiff(GetStr(body, "root"), GetStr(body, "filePath"), GetBool(body, "untracked"))) },
            { "POST /desktop/git/commit-files", body => Task.Run(() => ProjectInspector.GetCommitFiles(GetStr(body, "root"), GetStr(body, "commitHash"))) },
            { "POST /desktop/git/commit-diff", body => Task.Run(() => ProjectInspector.GetCommitFileDiff(GetStr(body, "root"), GetStr(body, "commitHash"), GetStr(body, "filePath"))) },
            { "POST /desktop/git/revert", body => Task.Run(() => ProjectInspector.RevertGitFile(GetStr(body, "root"), GetStr(body, "filePath"), GetBool(body, "untracked"))) },
            { "POST /desktop/open-url", body => {
                Uri parsed;
                if (Uri.TryCreate(GetStr(body, "url"), UriKind.Absolute, out parsed) && (parsed.Scheme == "http" || parsed.Scheme == "https")) {
                    Process.Start(new ProcessStartInfo(parsed.AbsoluteUri) { UseShellExecute = true });
                    return Task.FromResult<object>(new { ok = true });
                }
                return Task.FromResult<object>(new { ok = false, error = "无效的网址。" });
            } },
            { "POST /api/select-folder", _ => {
                Activate(); BringToFront();
                return Task.FromResult<object>(new { ok = true, path = NativeFolderPicker.Show(this, "选择文件夹") });
            } },
            { "POST /desktop/choose", _ => {
                Activate(); BringToFront();
                if (IsFree) return Task.FromResult<object>(new { ok = true, path = NativeFolderPicker.Show(this, "选择项目工作区文件夹") });
                ChooseInstance();
                return Task.FromResult<object>(new { ok = true });
            } },
            { "POST /desktop/start", _ => {
                EnsureTailscaleRunning();
                StartExistingInstance();
                return Task.FromResult<object>(new { ok = true });
            } },
            { "POST /desktop/windows-mcp-download", _ => {
                Process.Start(new ProcessStartInfo("https://pypi.org/project/windows-mcp/0.8.5/") { UseShellExecute = true });
                return Task.FromResult<object>(new { ok = true });
            } },
            { "GET /desktop/route", async _ => (object)(new { result = await ProbeRoute() }) }
        };
    }

    void UpdateWatcher(string root) {
        if (String.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) return;
        string normalized;
        try { normalized = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar); }
        catch { return; }
        lock (watchLock) {
            if (String.Equals(watchedRoot, normalized, StringComparison.OrdinalIgnoreCase) && fsWatcher != null) return;
            StopWatcherLocked();
            try {
                var w = new FileSystemWatcher(normalized) {
                    IncludeSubdirectories = true,
                    NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite | NotifyFilters.Size,
                    InternalBufferSize = 32768
                };
                FileSystemEventHandler onFs = (s, e) => OnWatchedChange(normalized, e.FullPath);
                RenamedEventHandler onRen = (s, e) => OnWatchedChange(normalized, e.FullPath);
                w.Changed += onFs; w.Created += onFs; w.Deleted += onFs; w.Renamed += onRen;
                w.EnableRaisingEvents = true;
                fsWatcher = w;
                watchedRoot = normalized;
            } catch { watchedRoot = ""; }
        }
    }

    void OnWatchedChange(string root, string fullPath) {
        if (!String.IsNullOrEmpty(fullPath)) {
            string p = fullPath.Replace('/', '\\');
            foreach (var seg in WatchIgnoreSegments) {
                if (p.IndexOf(seg, StringComparison.OrdinalIgnoreCase) >= 0) return;
            }
        }
        ProjectInspector.InvalidateCache(root);
        lock (watchLock) {
            if (fsDebounce == null) {
                fsDebounce = new System.Threading.Timer(_ => PushFsChanged(), null, 250, Timeout.Infinite);
            } else {
                try { fsDebounce.Change(250, Timeout.Infinite); } catch { }
            }
        }
    }

    void PushFsChanged() {
        string rootSnap;
        lock (watchLock) { rootSnap = watchedRoot; }
        if (String.IsNullOrEmpty(rootSnap) || IsDisposed || !IsHandleCreated) return;
        try {
            string payload = json.Serialize(new { type = "fs-changed", root = rootSnap });
            BeginInvoke((Action)(() => {
                try { if (!IsDisposed && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(payload); }
                catch { }
            }));
        } catch { }
    }

    void StopWatcher() { lock (watchLock) { StopWatcherLocked(); } }

    void StopWatcherLocked() {
        if (fsDebounce != null) { try { fsDebounce.Dispose(); } catch { } fsDebounce = null; }
        if (fsWatcher != null) { try { fsWatcher.EnableRaisingEvents = false; fsWatcher.Dispose(); } catch { } fsWatcher = null; }
        watchedRoot = "";
    }

    [DllImport("user32.dll")] static extern uint GetDpiForSystem();
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    static double GetSystemDpiScale() {
        try { uint dpi = GetDpiForSystem(); if (dpi >= 96 && dpi <= 480) return dpi / 96.0; } catch { }
        return 1.0;
    }

    void LoadWindowState(int minW, int minH) {
        try {
            if (!File.Exists(windowStateFile)) return;
            var saved = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(windowStateFile));
            if (saved == null) return;
            object rawDark, rawX, rawY, rawW, rawH, rawMax;
            if (saved.TryGetValue("dark", out rawDark)) currentDark = Convert.ToBoolean(rawDark);
            if (saved.TryGetValue("x", out rawX) && saved.TryGetValue("y", out rawY) &&
                saved.TryGetValue("width", out rawW) && saved.TryGetValue("height", out rawH)) {
                var rect = new Rectangle(Convert.ToInt32(rawX), Convert.ToInt32(rawY), Math.Max(minW, Convert.ToInt32(rawW)), Math.Max(minH, Convert.ToInt32(rawH)));
                foreach (var screen in Screen.AllScreens) {
                    var inter = Rectangle.Intersect(screen.WorkingArea, rect);
                    if (inter.Width >= 200 && inter.Height >= 150) { StartPosition = FormStartPosition.Manual; Bounds = rect; break; }
                }
            }
            if (saved.TryGetValue("maximized", out rawMax) && Convert.ToBoolean(rawMax)) WindowState = FormWindowState.Maximized;
        } catch { }
    }

    void SaveWindowState() {
        try {
            var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var dir = Path.GetDirectoryName(windowStateFile);
            if (!String.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            File.WriteAllText(windowStateFile, json.Serialize(new {
                x = bounds.X, y = bounds.Y, width = bounds.Width, height = bounds.Height,
                maximized = WindowState == FormWindowState.Maximized, dark = currentDark
            }));
        } catch { }
    }

    void ApplyWindowChrome(bool dark) {
        currentDark = dark;
        try {
            int round = 2, useDark = dark ? 1 : 0;
            int caption = dark ? 0x000E0C0C : 0x00F7F7F7;
            int border = dark ? 0x0026262A : 0x00EBEBEB;
            DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int));
            DwmSetWindowAttribute(Handle, 20, ref useDark, sizeof(int));
            DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
            DwmSetWindowAttribute(Handle, 36, ref caption, sizeof(int));
            DwmSetWindowAttribute(Handle, 34, ref border, sizeof(int));
            Color bg = dark ? Color.FromArgb(12, 12, 14) : Color.FromArgb(247, 247, 247);
            BackColor = bg;
            view.DefaultBackgroundColor = bg;
        } catch { }
    }

    void EnsureTailscaleRunning() {
        Task.Run(() => {
            try {
                string ipn = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tailscale", "tailscale-ipn.exe");
                if (!File.Exists(ipn) || Process.GetProcessesByName("tailscale-ipn").Length > 0) return;
                Process.Start(new ProcessStartInfo { FileName = ipn, UseShellExecute = true, WindowStyle = ProcessWindowStyle.Minimized });
            } catch { }
        });
    }

    static JavaScriptSerializer NewJson() {
        return new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
    }

    void PrewarmActiveProject() {
        Task.Run(() => {
            try {
                var ser = NewJson();
                string root = "";
                string settingsPath = Path.Combine(state, "settings.json");
                if (!String.IsNullOrWhiteSpace(state) && File.Exists(settingsPath)) {
                    var s = ser.Deserialize<Dictionary<string, object>>(File.ReadAllText(settingsPath));
                    root = GetStr(s, "workspace");
                }
                if (String.IsNullOrWhiteSpace(root)) {
                    var reg = ProjectInspector.LoadProjectsRegistry(ser) as Dictionary<string, object>;
                    object rawList;
                    if (reg != null && reg.TryGetValue("projects", out rawList) && rawList is System.Collections.IEnumerable) {
                        foreach (var item in (System.Collections.IEnumerable)rawList) {
                            string p = Convert.ToString(item);
                            if (!String.IsNullOrWhiteSpace(p) && Directory.Exists(p)) { root = p; break; }
                        }
                    }
                }
                if (!String.IsNullOrWhiteSpace(root) && Directory.Exists(root)) {
                    UpdateWatcher(root);
                    ProjectInspector.ListDirectory(root, "", false);
                    ProjectInspector.GetGitSummary(root, false);
                }
            } catch { }
        });
    }

    async void HandleRpcMessageAsync(Dictionary<string, object> msg) {
        object rawId;
        if (!msg.TryGetValue("id", out rawId) || rawId == null) return;
        string route = GetStr(msg, "route");
        object rawBody;
        var body = msg.TryGetValue("body", out rawBody) ? rawBody as Dictionary<string, object> : null;
        string payload;
        try {
            Func<Dictionary<string, object>, Task<object>> handler;
            if (!desktopRoutes.TryGetValue(route, out handler)) {
                payload = NewJson().Serialize(new { type = "rpc-res", id = rawId, ok = false, error = "Unknown RPC route: " + route });
            } else {
                object result = await handler(body ?? new Dictionary<string, object>());
                payload = await Task.Run(() => NewJson().Serialize(new { type = "rpc-res", id = rawId, ok = true, data = result }));
            }
        } catch (Exception ex) {
            payload = NewJson().Serialize(new { type = "rpc-res", id = rawId, ok = false, error = ex.Message });
        }
        if (IsDisposed || !IsHandleCreated) return;
        try {
            BeginInvoke((Action)(() => {
                try { if (!IsDisposed && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsJson(payload); }
                catch { }
            }));
        } catch { }
    }

    async void OpenWorkbench(object sender, EventArgs args) {
        EnsureTailscaleRunning();
        PrewarmActiveProject();
        try {
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Omni Local Bridge", "Workbench");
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
                    if (msg == null) return;
                    string msgType = GetStr(msg, "type");
                    if (msgType == "rpc") {
                        HandleRpcMessageAsync(msg);
                    } else if (msgType == "theme") {
                        bool isDark = GetBool(msg, "dark");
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
            MessageBox.Show(this, "本地界面无法启动。请检查 Microsoft Edge WebView2 Runtime。" + Environment.NewLine + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }

    CoreWebView2WebResourceResponse RawResponse(int status, byte[] bytes, string contentType) {
        return view.CoreWebView2.Environment.CreateWebResourceResponse(
            new MemoryStream(bytes), status, ((HttpStatusCode)status).ToString(),
            "Content-Type: " + contentType + "\r\nCache-Control: no-store\r\n");
    }

    static string DecodeBase64Url(string input) {
        string s = (input ?? "").Replace('-', '+').Replace('_', '/');
        if (s.Length % 4 == 2) s += "==";
        else if (s.Length % 4 == 3) s += "=";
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
                    if (uri.IsLoopback && (uri.Scheme == "http" || uri.Scheme == "https")) return;
                    args.Response = Response(403, "{}");
                    return;
                }
                if (route == "GET /") {
                    args.Response = Response(200, page, "text/html");
                    return;
                }
                if (verb == "GET" && uri.AbsolutePath.StartsWith("/desktop/preview/", StringComparison.Ordinal)) {
                    string rest = uri.AbsolutePath.Substring("/desktop/preview/".Length);
                    int slash = rest.IndexOf('/');
                    if (slash <= 0) { args.Response = Response(400, "{}"); return; }
                    string full = ProjectInspector.ResolveContainedPath(DecodeBase64Url(rest.Substring(0, slash)), Uri.UnescapeDataString(rest.Substring(slash + 1)));
                    if (Directory.Exists(full)) full = Path.Combine(full, "index.html");
                    if (!File.Exists(full)) { args.Response = Response(404, "{}"); return; }
                    byte[] raw = await Task.Run(() => File.ReadAllBytes(full));
                    args.Response = RawResponse(200, raw, ProjectInspector.GetPreviewMime(full));
                    return;
                }
                Func<Dictionary<string, object>, Task<object>> handler;
                if (desktopRoutes.TryGetValue(route, out handler)) {
                    var body = verb == "POST" ? ReadJsonPayload(args.Request.Content) : null;
                    args.Response = Response(200, json.Serialize(await handler(body)));
                    return;
                }
                if (IsFree && route == "POST /desktop/cancel-install") {
                    args.Response = Response(200, json.Serialize(await CancelInstall()));
                } else if (IsFree && route == "POST /desktop/recover-settings") {
                    args.Response = Response(200, json.Serialize(await RecoverSettings()));
                } else if (IsFree && route == "POST /desktop/install") {
                    args.Response = Response(200, json.Serialize(await RunSetup(args.Request.Content)));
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
        probedUrl = url; probeReport = result; nextProbe = DateTime.UtcNow.AddSeconds(30);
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
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
        try { SetProcessDPIAware(); } catch { }
    }

    [STAThread]
    static void Main() {
        EnablePerMonitorDpi();
        ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try { VerifyPackage(); }
        catch (Exception error) {
            MessageBox.Show(error.Message, "本地桥安装包无法打开", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        RunWorkbench();
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void RunWorkbench() { Application.Run(new DesktopWorkbench()); }
}
