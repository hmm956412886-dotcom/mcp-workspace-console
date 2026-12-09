using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;

internal static class ProjectInspector
{
    sealed class CachedGitSummary
    {
        internal string Fingerprint;
        internal object Payload;
    }

    static readonly HashSet<string> DefaultIgnoredDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        ".git", "node_modules", ".venv", "venv", "__pycache__", ".next", ".nuxt", "dist", "build", "bin", "obj", ".state"
    };

    static readonly Dictionary<string, string> ImageMimes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" },
        { ".gif", "image/gif" }, { ".webp", "image/webp" }, { ".svg", "image/svg+xml" },
        { ".ico", "image/x-icon" }, { ".bmp", "image/bmp" }
    };

    static readonly Dictionary<string, string> PreviewMimes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        { ".html", "text/html; charset=utf-8" }, { ".htm", "text/html; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" }, { ".js", "application/javascript; charset=utf-8" },
        { ".mjs", "application/javascript; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
        { ".svg", "image/svg+xml" }, { ".png", "image/png" }, { ".jpg", "image/jpeg" },
        { ".jpeg", "image/jpeg" }, { ".gif", "image/gif" }, { ".webp", "image/webp" },
        { ".ico", "image/x-icon" }, { ".woff", "font/woff" }, { ".woff2", "font/woff2" },
        { ".ttf", "font/ttf" }, { ".txt", "text/plain; charset=utf-8" }, { ".xml", "application/xml; charset=utf-8" }
    };

    static readonly string ProjectsRegistryFile = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Omni Local Bridge", "projects.json");

    // In-memory caches to avoid redundant git.exe process spawns
    static readonly ConcurrentDictionary<string, string> GitPrefixCache = new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    static readonly ConcurrentDictionary<string, string> GitDirCache = new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    static readonly ConcurrentDictionary<string, CachedGitSummary> SummaryCache = new ConcurrentDictionary<string, CachedGitSummary>(StringComparer.OrdinalIgnoreCase);
    static readonly ConcurrentDictionary<string, long> CacheGen = new ConcurrentDictionary<string, long>(StringComparer.OrdinalIgnoreCase);
    static readonly ConcurrentDictionary<string, object> CommitFilesCache = new ConcurrentDictionary<string, object>(StringComparer.OrdinalIgnoreCase);
    static readonly ConcurrentDictionary<string, object> CommitDiffCache = new ConcurrentDictionary<string, object>(StringComparer.OrdinalIgnoreCase);

    internal static void InvalidateCache(string root) {
        if (String.IsNullOrWhiteSpace(root)) return;
        try {
            string fullRoot = NormalizeRoot(root);
            CacheGen.AddOrUpdate(fullRoot, 1L, (_, v) => v + 1L);
            CachedGitSummary removed;
            SummaryCache.TryRemove(fullRoot, out removed);
        } catch { }
    }

    static string NormalizeRoot(string root) {
        return Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
    }

    static string FindGitDir(string fullRoot) {
        string cached;
        if (GitDirCache.TryGetValue(fullRoot, out cached)) return cached;
        string cur = fullRoot;
        for (int depth = 0; depth < 8 && !String.IsNullOrEmpty(cur); depth++) {
            string candidate = Path.Combine(cur, ".git");
            if (Directory.Exists(candidate)) {
                GitDirCache[fullRoot] = candidate;
                return candidate;
            }
            if (File.Exists(candidate)) {
                try {
                    string line = File.ReadAllText(candidate).Trim();
                    if (line.StartsWith("gitdir:", StringComparison.OrdinalIgnoreCase)) {
                        string resolved = Path.GetFullPath(Path.Combine(cur, line.Substring(7).Trim()));
                        GitDirCache[fullRoot] = resolved;
                        return resolved;
                    }
                } catch { }
            }
            var parent = Directory.GetParent(cur);
            cur = parent != null ? parent.FullName : null;
        }
        GitDirCache[fullRoot] = "";
        return "";
    }

    static string ComputeGitFingerprint(string fullRoot) {
        long gen;
        CacheGen.TryGetValue(fullRoot, out gen);
        string gitDir = FindGitDir(fullRoot);
        if (String.IsNullOrEmpty(gitDir)) return "nogit:" + gen;
        long headTicks = 0, indexTicks = 0, refTicks = 0;
        string headContent = "";
        try {
            string headFile = Path.Combine(gitDir, "HEAD");
            if (File.Exists(headFile)) {
                headTicks = File.GetLastWriteTimeUtc(headFile).Ticks;
                headContent = File.ReadAllText(headFile).Trim();
                if (headContent.StartsWith("ref:", StringComparison.OrdinalIgnoreCase)) {
                    string refPath = Path.Combine(gitDir, headContent.Substring(4).Trim().Replace('/', Path.DirectorySeparatorChar));
                    if (File.Exists(refPath)) refTicks = File.GetLastWriteTimeUtc(refPath).Ticks;
                }
            }
            string indexFile = Path.Combine(gitDir, "index");
            if (File.Exists(indexFile)) indexTicks = File.GetLastWriteTimeUtc(indexFile).Ticks;
        } catch { }
        return gen + "|" + headTicks + "|" + refTicks + "|" + indexTicks + "|" + headContent;
    }

    internal static object LoadProjectsRegistry(System.Web.Script.Serialization.JavaScriptSerializer json) {
        var result = new List<string>();
        try {
            if (File.Exists(ProjectsRegistryFile)) {
                var parsed = json.Deserialize<List<string>>(File.ReadAllText(ProjectsRegistryFile));
                if (parsed != null) {
                    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var p in parsed) {
                        if (String.IsNullOrWhiteSpace(p)) continue;
                        string cleaned = p.Trim().TrimEnd('\\', '/');
                        if (cleaned.Length == 2 && cleaned[1] == ':') cleaned += "\\";
                        if (seen.Add(cleaned)) result.Add(cleaned);
                    }
                }
            }
        } catch { }
        return new { ok = true, projects = result };
    }

    internal static object SaveProjectsRegistry(System.Web.Script.Serialization.JavaScriptSerializer json, IEnumerable<string> paths) {
        var result = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (paths != null) {
            foreach (var p in paths) {
                if (String.IsNullOrWhiteSpace(p)) continue;
                string cleaned = p.Trim().TrimEnd('\\', '/');
                if (cleaned.Length == 2 && cleaned[1] == ':') cleaned += "\\";
                if (seen.Add(cleaned)) result.Add(cleaned);
            }
        }
        var dir = Path.GetDirectoryName(ProjectsRegistryFile);
        if (!String.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        File.WriteAllText(ProjectsRegistryFile, json.Serialize(result));
        return new { ok = true, projects = result };
    }

    internal static string ResolveContainedPath(string root, string relPath) {
        if (String.IsNullOrWhiteSpace(root) || !Directory.Exists(root))
            throw new IOException("项目目录不存在或不可访问。");
        string fullRoot = NormalizeRoot(root);
        if (String.IsNullOrWhiteSpace(relPath)) return fullRoot;
        string cleaned = relPath.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
        string combined = Path.GetFullPath(Path.Combine(fullRoot, cleaned));
        if (!combined.Equals(fullRoot, StringComparison.OrdinalIgnoreCase) &&
            !combined.StartsWith(fullRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) {
            throw new UnauthorizedAccessException("路径超出当前项目目录范围。");
        }
        return combined;
    }

    internal static object ListDirectory(string root, string relPath, bool showHidden) {
        string fullRoot = NormalizeRoot(root);
        string target = ResolveContainedPath(fullRoot, relPath);
        if (!Directory.Exists(target)) throw new IOException("目标文件夹不存在。");

        var dirs = new List<DirectoryInfo>();
        var files = new List<FileInfo>();
        foreach (var d in new DirectoryInfo(target).GetDirectories()) {
            if (!showHidden && DefaultIgnoredDirs.Contains(d.Name)) continue;
            dirs.Add(d);
        }
        files.AddRange(new DirectoryInfo(target).GetFiles());
        dirs.Sort((a, b) => String.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));
        files.Sort((a, b) => String.Compare(a.Name, b.Name, StringComparison.OrdinalIgnoreCase));

        var entries = new List<object>(dirs.Count + files.Count);
        foreach (var d in dirs) {
            entries.Add(new { name = d.Name, relPath = MakeRelPath(fullRoot, d.FullName), isDir = true, size = 0L, modifiedAt = d.LastWriteTimeUtc.ToString("o"), ext = "" });
        }
        foreach (var f in files) {
            entries.Add(new { name = f.Name, relPath = MakeRelPath(fullRoot, f.FullName), isDir = false, size = f.Length, modifiedAt = f.LastWriteTimeUtc.ToString("o"), ext = f.Extension.ToLowerInvariant() });
        }
        return new { ok = true, root = fullRoot, relPath = MakeRelPath(fullRoot, target), entries = entries };
    }

    internal static object ReadFile(string root, string relPath) {
        string fullPath = ResolveContainedPath(root, relPath);
        if (!File.Exists(fullPath)) throw new IOException("文件不存在。");
        var info = new FileInfo(fullPath);
        string ext = info.Extension.ToLowerInvariant();
        string modified = info.LastWriteTimeUtc.ToString("o");

        string imgMime;
        if (ImageMimes.TryGetValue(ext, out imgMime)) {
            if (info.Length > 5 * 1024 * 1024) {
                return new { ok = true, kind = "binary", fullPath = fullPath, size = info.Length, modifiedAt = modified, ext = ext, message = "图片超过 5 MB，请点击「用默认程序打开」查看。" };
            }
            return new { ok = true, kind = "image", fullPath = fullPath, size = info.Length, modifiedAt = modified, ext = ext, dataUrl = "data:" + imgMime + ";base64," + Convert.ToBase64String(File.ReadAllBytes(fullPath)) };
        }

        if (info.Length > 400 * 1024) {
            return new { ok = true, kind = "binary", fullPath = fullPath, size = info.Length, modifiedAt = modified, ext = ext, message = "文件较大（" + (info.Length / 1024) + " KB），请点击「用默认程序打开」查看完整内容。" };
        }

        byte[] raw = File.ReadAllBytes(fullPath);
        int checkLen = Math.Min(raw.Length, 4096);
        for (int i = 0; i < checkLen; i++) {
            if (raw[i] == 0) {
                return new { ok = true, kind = "binary", fullPath = fullPath, size = info.Length, modifiedAt = modified, ext = ext, message = "二进制文件不支持纯文本预览，可点击「用默认程序打开」。" };
            }
        }

        string text = Encoding.UTF8.GetString(raw);
        if (text.Length > 0 && text[0] == '\uFEFF') text = text.Substring(1);
        return new {
            ok = true, kind = "text", fullPath = fullPath, size = info.Length,
            lineCount = text.Length == 0 ? 0 : text.Split('\n').Length,
            modifiedAt = modified, ext = ext, content = text
        };
    }

    internal static object OpenPath(string targetPath, string mode) {
        if (String.IsNullOrWhiteSpace(targetPath)) throw new IOException("路径不能为空。");
        string full = Path.GetFullPath(targetPath);
        bool isFile = File.Exists(full), isDir = Directory.Exists(full);
        if (!isFile && !isDir) throw new IOException("目标路径不存在：" + full);

        string op = String.IsNullOrWhiteSpace(mode) ? "default" : mode.ToLowerInvariant();
        if (op == "reveal") {
            Process.Start(new ProcessStartInfo("explorer.exe", isFile ? "/select,\"" + full + "\"" : "\"" + full + "\"") { UseShellExecute = true });
        } else if (op == "terminal") {
            string dir = isDir ? full : Path.GetDirectoryName(full);
            try { Process.Start(new ProcessStartInfo("wt.exe", "-d \"" + dir + "\"") { UseShellExecute = true }); }
            catch { Process.Start(new ProcessStartInfo("powershell.exe", "-NoExit -Command \"Set-Location -LiteralPath '" + dir.Replace("'", "''") + "'\"") { UseShellExecute = true }); }
        } else if (op == "vscode") {
            Process.Start(new ProcessStartInfo("cmd.exe", "/c code \"" + full + "\"") { UseShellExecute = false, CreateNoWindow = true });
        } else {
            Process.Start(new ProcessStartInfo(full) { UseShellExecute = true });
        }
        return new { ok = true };
    }

    internal static string GetPreviewMime(string filePath) {
        string mime;
        return PreviewMimes.TryGetValue(Path.GetExtension(filePath) ?? "", out mime) ? mime : "application/octet-stream";
    }

    static string GetGitPrefix(string fullRoot) {
        string cached;
        if (GitPrefixCache.TryGetValue(fullRoot, out cached)) return cached;
        string prefixOut, prefixErr;
        string prefix = "";
        if (RunGit(fullRoot, "rev-parse --show-prefix", out prefixOut, out prefixErr) == 0 && !String.IsNullOrWhiteSpace(prefixOut)) {
            prefix = prefixOut.Trim().Replace('\\', '/');
            if (!prefix.EndsWith("/")) prefix += "/";
        }
        GitPrefixCache[fullRoot] = prefix;
        return prefix;
    }

    static string StripGitPrefix(string path, string prefix) {
        string normalized = (path ?? "").Replace('\\', '/');
        if (!String.IsNullOrEmpty(prefix) && normalized.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) {
            return normalized.Substring(prefix.Length);
        }
        return normalized;
    }

    internal static object GetGitSummary(string root, bool force = false) {
        if (String.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) {
            return new { ok = false, isGit = false, branch = "", files = new object[0], recentFiles = new object[0], recentCommits = new object[0] };
        }
        string fullRoot = NormalizeRoot(root);
        string fp = ComputeGitFingerprint(fullRoot);

        CachedGitSummary cached;
        if (!force && SummaryCache.TryGetValue(fullRoot, out cached) && cached.Fingerprint == fp) {
            return cached.Payload;
        }

        string statusOut, statusErr;
        if (RunGit(fullRoot, "status --porcelain=v1 -uall --branch -- .", out statusOut, out statusErr) != 0) {
            object noGit = new { ok = true, isGit = false, branch = "", files = new object[0], recentFiles = CollectRecentFiles(fullRoot, 12), recentCommits = new object[0] };
            SummaryCache[fullRoot] = new CachedGitSummary { Fingerprint = fp, Payload = noGit };
            return noGit;
        }

        string gitPrefix = GetGitPrefix(fullRoot);
        string branch = "";
        var parsedRows = new List<Tuple<string, string, bool>>();
        bool hasTrackedChanges = false;
        foreach (string rawLine in statusOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)) {
            if (rawLine.StartsWith("## ")) {
                string header = rawLine.Substring(3).Trim();
                int dots = header.IndexOf("...", StringComparison.Ordinal);
                if (dots >= 0) header = header.Substring(0, dots);
                if (header.StartsWith("No commits yet on ")) header = header.Substring(18);
                else if (header.StartsWith("HEAD (no branch)")) header = "DETACHED";
                branch = header.Trim();
                continue;
            }
            if (rawLine.Length < 4) continue;
            string xy = rawLine.Substring(0, 2);
            string filePath = rawLine.Substring(3).Trim();
            if (filePath.StartsWith("\"") && filePath.EndsWith("\"") && filePath.Length >= 2)
                filePath = filePath.Substring(1, filePath.Length - 2);
            int arrow = filePath.IndexOf(" -> ", StringComparison.Ordinal);
            if (arrow >= 0) filePath = filePath.Substring(arrow + 4);
            filePath = StripGitPrefix(filePath, gitPrefix);
            if (String.IsNullOrWhiteSpace(filePath) || filePath.StartsWith("../")) continue;
            bool untracked = xy == "??";
            if (!untracked) hasTrackedChanges = true;
            parsedRows.Add(Tuple.Create(xy, filePath, untracked));
        }

        var stats = new Dictionary<string, Tuple<int, int>>(StringComparer.OrdinalIgnoreCase);
        if (hasTrackedChanges) {
            string numOut, numErr;
            RunGit(fullRoot, "diff HEAD --numstat -- .", out numOut, out numErr);
            if (String.IsNullOrWhiteSpace(numOut)) RunGit(fullRoot, "diff --numstat -- .", out numOut, out numErr);
            foreach (string rawLine in numOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)) {
                var parts = rawLine.Split('\t');
                if (parts.Length >= 3) {
                    int add, del;
                    Int32.TryParse(parts[0], out add);
                    Int32.TryParse(parts[1], out del);
                    stats[StripGitPrefix(parts[2].Trim(), gitPrefix)] = Tuple.Create(add, del);
                }
            }
        }

        var files = new List<object>(parsedRows.Count);
        foreach (var row in parsedRows) {
            string xy = row.Item1, filePath = row.Item2;
            bool untracked = row.Item3;
            string status = untracked ? "untracked" : xy.Contains("D") ? "deleted" : xy.Contains("A") ? "added" : xy.Contains("R") ? "renamed" : "modified";
            Tuple<int, int> st;
            int added = 0, deleted = 0;
            if (stats.TryGetValue(filePath, out st)) { added = st.Item1; deleted = st.Item2; }
            files.Add(new { path = filePath, code = xy.Trim(), status = status, untracked = untracked, added = added, deleted = deleted });
        }

        var recentFiles = files.Count == 0 ? CollectRecentFiles(fullRoot, 12) : new List<object>();
        var recentCommits = new List<object>();
        string logOut, logErr;
        if (RunGit(fullRoot, "log -n 8 --format=%H%x1f%h%x1f%s%x1f%cI -- .", out logOut, out logErr) == 0 && !String.IsNullOrWhiteSpace(logOut)) {
            foreach (string line in logOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)) {
                var parts = line.Split('\x1f');
                if (parts.Length >= 4) {
                    recentCommits.Add(new { hash = parts[0].Trim(), shortHash = parts[1].Trim(), subject = parts[2].Trim(), at = parts[3].Trim() });
                }
            }
        }

        object payload = new { ok = true, isGit = true, branch = branch, files = files, recentFiles = recentFiles, recentCommits = recentCommits };
        SummaryCache[fullRoot] = new CachedGitSummary { Fingerprint = fp, Payload = payload };
        return payload;
    }

    static bool IsSafeCommitHash(string hash) {
        if (String.IsNullOrWhiteSpace(hash) || hash.Length < 4 || hash.Length > 64) return false;
        foreach (char c in hash) {
            if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
        }
        return true;
    }

    internal static object GetCommitFiles(string root, string commitHash) {
        if (String.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) throw new IOException("项目目录不存在。");
        if (!IsSafeCommitHash(commitHash)) throw new IOException("无效的提交哈希。");
        string fullRoot = NormalizeRoot(root);
        string cacheKey = fullRoot + "|" + commitHash;
        object cached;
        if (CommitFilesCache.TryGetValue(cacheKey, out cached)) return cached;

        string gitPrefix = GetGitPrefix(fullRoot);
        string numOut, numErr;
        if (RunGit(fullRoot, "show --numstat --format= " + commitHash + " -- .", out numOut, out numErr) != 0)
            throw new IOException(String.IsNullOrWhiteSpace(numErr) ? "读取提交文件失败。" : numErr.Trim());

        var files = new List<object>();
        foreach (string rawLine in numOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)) {
            var parts = rawLine.Split('\t');
            if (parts.Length < 3) continue;
            int add, del;
            Int32.TryParse(parts[0], out add);
            Int32.TryParse(parts[1], out del);
            string rel = StripGitPrefix(parts[2].Trim(), gitPrefix);
            if (String.IsNullOrWhiteSpace(rel) || rel.StartsWith("../")) continue;
            files.Add(new {
                path = rel, code = "M",
                status = add > 0 && del == 0 ? "added" : del > 0 && add == 0 ? "deleted" : "modified",
                untracked = false, added = add, deleted = del
            });
        }
        object res = new { ok = true, commitHash = commitHash, files = files };
        if (CommitFilesCache.Count > 128) CommitFilesCache.Clear();
        CommitFilesCache[cacheKey] = res;
        return res;
    }

    internal static object GetCommitFileDiff(string root, string commitHash, string filePath) {
        if (String.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) throw new IOException("项目目录不存在。");
        if (!IsSafeCommitHash(commitHash)) throw new IOException("无效的提交哈希。");
        string fullRoot = NormalizeRoot(root);
        ResolveContainedPath(fullRoot, filePath);
        string cacheKey = fullRoot + "|" + commitHash + "|" + filePath;
        object cached;
        if (CommitDiffCache.TryGetValue(cacheKey, out cached)) return cached;

        string safeArg = filePath.Replace("\"", "\\\"");
        string diffOut, diffErr;
        RunGit(fullRoot, "show --format= " + commitHash + " -- \"" + safeArg + "\"", out diffOut, out diffErr);
        object res = new { ok = true, commitHash = commitHash, filePath = filePath, untracked = false, diff = diffOut };
        if (CommitDiffCache.Count > 256) CommitDiffCache.Clear();
        CommitDiffCache[cacheKey] = res;
        return res;
    }

    internal static object GetGitDiff(string root, string filePath, bool untracked) {
        string fullRoot = NormalizeRoot(root);
        string fullFile = ResolveContainedPath(fullRoot, filePath);

        if (untracked) {
            if (!File.Exists(fullFile)) return new { ok = true, filePath = filePath, untracked = true, diff = "" };
            var info = new FileInfo(fullFile);
            if (info.Length > 256 * 1024)
                return new { ok = true, filePath = filePath, untracked = true, diff = "@@ 新建文件较大（" + (info.Length / 1024) + " KB），请在文件视图查看 @@" };
            var raw = File.ReadAllBytes(fullFile);
            for (int i = 0; i < Math.Min(raw.Length, 2048); i++) {
                if (raw[i] == 0) return new { ok = true, filePath = filePath, untracked = true, diff = "@@ 新建二进制文件，不支持文本 Diff @@" };
            }
            var lines = Encoding.UTF8.GetString(raw).Replace("\r\n", "\n").Split('\n');
            int limit = Math.Min(lines.Length, 400);
            var sb = new StringBuilder();
            sb.AppendLine("--- /dev/null").AppendLine("+++ b/" + filePath).AppendLine("@@ -0,0 +1," + limit + " @@");
            for (int i = 0; i < limit; i++) sb.AppendLine("+" + lines[i]);
            if (lines.Length > limit) sb.AppendLine("@@ ... 其余 " + (lines.Length - limit) + " 行已折叠 @@");
            return new { ok = true, filePath = filePath, untracked = true, diff = sb.ToString() };
        }

        string safeArg = filePath.Replace("\"", "\\\"");
        string diffOut, diffErr;
        if (RunGit(fullRoot, "diff HEAD -- \"" + safeArg + "\"", out diffOut, out diffErr) != 0 || String.IsNullOrWhiteSpace(diffOut)) {
            RunGit(fullRoot, "diff -- \"" + safeArg + "\"", out diffOut, out diffErr);
        }
        return new { ok = true, filePath = filePath, untracked = false, diff = diffOut };
    }

    internal static object RevertGitFile(string root, string filePath, bool untracked) {
        string fullRoot = NormalizeRoot(root);
        string fullFile = ResolveContainedPath(fullRoot, filePath);
        try {
            if (untracked) {
                if (File.Exists(fullFile)) File.Delete(fullFile);
                return new { ok = true, message = "已删除未跟踪的新建文件：" + filePath };
            }
            string safeArg = filePath.Replace("\"", "\\\"");
            string stdout, stderr;
            if (RunGit(fullRoot, "restore --source=HEAD --staged --worktree -- \"" + safeArg + "\"", out stdout, out stderr) == 0) {
                return new { ok = true, message = "已撤销修改并还原文件：" + filePath };
            }
            string headOut, headErr;
            if (RunGit(fullRoot, "cat-file -e \"HEAD:./" + safeArg + "\"", out headOut, out headErr) != 0) {
                RunGit(fullRoot, "rm -f --cached -- \"" + safeArg + "\"", out stdout, out stderr);
                if (File.Exists(fullFile)) File.Delete(fullFile);
                return new { ok = true, message = "已取消暂存并删除新建文件：" + filePath };
            }
            RunGit(fullRoot, "reset HEAD -- \"" + safeArg + "\"", out stdout, out stderr);
            int code = RunGit(fullRoot, "checkout HEAD -- \"" + safeArg + "\"", out stdout, out stderr);
            if (code != 0) code = RunGit(fullRoot, "checkout -- \"" + safeArg + "\"", out stdout, out stderr);
            if (code != 0) throw new IOException(String.IsNullOrWhiteSpace(stderr) ? "撤销失败。" : stderr.Trim());
            return new { ok = true, message = "已撤销修改并还原文件：" + filePath };
        } finally {
            InvalidateCache(fullRoot);
        }
    }

    static List<object> CollectRecentFiles(string root, int maxCount) {
        var collected = new List<FileInfo>();
        try { WalkRecent(new DirectoryInfo(root), 0, 3, collected); } catch { }
        collected.Sort((a, b) => b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
        var result = new List<object>(Math.Min(maxCount, collected.Count));
        for (int i = 0; i < Math.Min(maxCount, collected.Count); i++) {
            var f = collected[i];
            result.Add(new { name = f.Name, relPath = MakeRelPath(root, f.FullName), size = f.Length, modifiedAt = f.LastWriteTimeUtc.ToString("o"), ext = f.Extension.ToLowerInvariant() });
        }
        return result;
    }

    static void WalkRecent(DirectoryInfo dir, int depth, int maxDepth, List<FileInfo> acc) {
        if (depth > maxDepth || acc.Count > 400) return;
        try {
            foreach (var f in dir.GetFiles()) { acc.Add(f); if (acc.Count > 400) return; }
            foreach (var sub in dir.GetDirectories()) {
                if (DefaultIgnoredDirs.Contains(sub.Name)) continue;
                WalkRecent(sub, depth + 1, maxDepth, acc);
            }
        } catch { }
    }

    static int RunGit(string cwd, string arguments, out string stdout, out string stderr) {
        stdout = ""; stderr = "";
        try {
            var psi = new ProcessStartInfo("git", "-c core.quotepath=false " + arguments) {
                WorkingDirectory = cwd, UseShellExecute = false, RedirectStandardOutput = true,
                RedirectStandardError = true, CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            using (var proc = Process.Start(psi)) {
                var outTask = proc.StandardOutput.ReadToEndAsync();
                var errTask = proc.StandardError.ReadToEndAsync();
                if (!proc.WaitForExit(5000)) {
                    try { proc.Kill(); } catch { }
                    stderr = "git 命令超时";
                    return -1;
                }
                stdout = outTask.Result;
                stderr = errTask.Result;
                return proc.ExitCode;
            }
        } catch (Exception ex) {
            stderr = ex.Message;
            return -1;
        }
    }

    static string MakeRelPath(string root, string full) {
        if (full.Equals(root, StringComparison.OrdinalIgnoreCase)) return "";
        string prefix = root + Path.DirectorySeparatorChar;
        return (full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? full.Substring(prefix.Length) : full).Replace('\\', '/');
    }
}
