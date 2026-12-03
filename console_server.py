from __future__ import annotations

import datetime as dt
import http.server
import json
import mimetypes
import os
import posixpath
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
UI_DIST_DIR = BASE_DIR / "console-ui" / "dist"
PROJECTS_FILE = BASE_DIR / "projects.json"
LOGS_ROOT = BASE_DIR / "logs"
CLOUDFLARED_EXE = BASE_DIR / "cloudflared.exe"
VENV_PYTHON = BASE_DIR / ".venv" / "Scripts" / "python.exe"
SERVE_SCRIPT = BASE_DIR / "serve-workspace.py"
DEFAULT_PASS_FILE = BASE_DIR / "oauth-password.txt"
DEFAULT_SECRET_FILE = BASE_DIR / "oauth-token-secret.txt"

CONSOLE_HOST = "127.0.0.1"
CONSOLE_PORT = int(os.environ.get("MCP_CONSOLE_PORT", "8760"))
BASE_MCP_PORT = 8765
ALLOWED_ORIGINS_FOR_MCP = (
    "https://gemini.google.com,"
    "https://www.gemini.google.com,"
    "https://oauth-redirect.googleusercontent.com"
)

SESSION_TOKEN = secrets.token_urlsafe(32)
STATE_LOCK = threading.RLock()

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
DETACHED_PROCESS = getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
CREATE_NEW_PROCESS_GROUP = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
WIN_DETACH_FLAGS = CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP

TOOL_CATALOG: list[dict[str, Any]] = [
    {"id": "read_file", "label": "读取文件", "group": "read", "risk": "low", "desc": "按行读取工作区内的文本文件内容"},
    {"id": "list_dir", "label": "列出目录", "group": "read", "risk": "low", "desc": "查看工作区目录结构"},
    {"id": "list_files", "label": "检索文件列表", "group": "read", "risk": "low", "desc": "按路径或通配符查找文件"},
    {"id": "search_text", "label": "全文搜索", "group": "read", "risk": "low", "desc": "在工作区代码与文档中搜索关键字或正则"},
    {"id": "view_image", "label": "查看图片", "group": "read", "risk": "low", "desc": "读取工作区内的本地图片供模型查看"},
    {"id": "apply_patch", "label": "补丁修改", "group": "write", "risk": "medium", "desc": "以补丁方式修改工作区文件"},
    {"id": "apply_changes", "label": "批量修改", "group": "write", "risk": "medium", "desc": "创建、编辑或更新工作区内的文件"},
    {"id": "git_status", "label": "Git 状态", "group": "git", "risk": "low", "desc": "查看仓库工作区改动状态"},
    {"id": "git_diff", "label": "Git Diff", "group": "git", "risk": "low", "desc": "查看文件差异"},
    {"id": "git_log", "label": "Git 历史", "group": "git", "risk": "low", "desc": "查看提交记录"},
    {"id": "git_show", "label": "Git Show", "group": "git", "risk": "low", "desc": "查看单个提交详情"},
    {"id": "git_blame", "label": "Git Blame", "group": "git", "risk": "low", "desc": "查看文件逐行提交归属"},
    {"id": "exec_command", "label": "执行命令", "group": "exec", "risk": "high", "desc": "在项目目录内运行终端命令（Windows 无内核级目录隔离，请按需开启）"},
    {"id": "write_stdin", "label": "命令交互输入", "group": "exec", "risk": "high", "desc": "向正在运行的终端命令发送标准输入"},
    {"id": "read_output", "label": "读取命令输出", "group": "exec", "risk": "medium", "desc": "读取后台命令会话的输出"},
    {"id": "kill_command", "label": "终止命令", "group": "exec", "risk": "medium", "desc": "终止由 MCP 启动的命令进程"},
    {"id": "check_exec_environment", "label": "检查执行环境", "group": "exec", "risk": "low", "desc": "查看可用 shell 与执行环境信息"},
]
VALID_TOOL_IDS = {t["id"] for t in TOOL_CATALOG}
DEFAULT_TOOLS = [
    "read_file", "list_dir", "list_files", "search_text",
    "view_image", "apply_patch", "apply_changes",
]

def _now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).astimezone().isoformat(timespec="seconds")

def _read_or_create_text(path: Path, generator) -> str:
    if path.exists():
        val = path.read_text(encoding="utf-8").strip()
        if val:
            return val
    val = generator()
    path.write_text(val + "\n", encoding="utf-8")
    return val

def _get_default_password() -> str:
    return _read_or_create_text(DEFAULT_PASS_FILE, lambda: secrets.token_urlsafe(18))

def _get_token_secret() -> str:
    return _read_or_create_text(DEFAULT_SECRET_FILE, lambda: secrets.token_hex(32))

def _is_port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.35)
        return s.connect_ex(("127.0.0.1", port)) == 0

def _pid_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    try:
        res = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"],
            capture_output=True, text=True, timeout=3, creationflags=CREATE_NO_WINDOW,
        )
        return f'"{pid}"' in res.stdout
    except Exception:
        return False

def _kill_pid_tree(pid: int | None) -> None:
    if not pid or pid <= 0:
        return
    try:
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            capture_output=True, text=True, timeout=6, creationflags=CREATE_NO_WINDOW,
        )
    except Exception:
        pass

def _find_legacy_running_instance() -> dict[str, Any] | None:
    if not _is_port_open(8765):
        return None
    ps = (
        "Get-CimInstance Win32_Process | "
        "Where-Object { $_.Name -match '^cloudflared' -or ($_.CommandLine -and $_.CommandLine -match 'serve-workspace\\.py') } | "
        "Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress"
    )
    try:
        out = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command", ps],
            capture_output=True, text=True, timeout=6, creationflags=CREATE_NO_WINDOW,
        ).stdout.strip()
        if not out:
            return None
        parsed = json.loads(out)
        items = parsed if isinstance(parsed, list) else [parsed]
        tunnel_pid = None
        server_pid = None
        for item in items:
            name = str(item.get("Name", "")).lower()
            cmd = str(item.get("CommandLine", ""))
            pid = int(item.get("ProcessId", 0))
            if "cloudflared" in name and "8765" in cmd:
                tunnel_pid = pid
            elif "python" in name and "serve-workspace.py" in cmd and ".venv" in cmd:
                server_pid = pid
        tunnel_url = None
        legacy_err = BASE_DIR / "tunnel.stderr.log"
        if legacy_err.exists():
            txt = legacy_err.read_text(encoding="utf-8", errors="replace")
            matches = re.findall(r"https://[a-z0-9-]+\.trycloudflare\.com", txt, re.I)
            if matches:
                tunnel_url = matches[-1]
        if tunnel_pid and server_pid and tunnel_url:
            return {
                "tunnel_pid": tunnel_pid,
                "server_pid": server_pid,
                "tunnel_url": tunnel_url,
                "mcp_url": f"{tunnel_url}/mcp",
                "legacy_logs": True,
            }
    except Exception:
        pass
    return None

def _save_state(data: dict[str, Any]) -> None:
    tmp = PROJECTS_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, PROJECTS_FILE)

def _load_state() -> dict[str, Any]:
    with STATE_LOCK:
        if PROJECTS_FILE.exists():
            try:
                data = json.loads(PROJECTS_FILE.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("projects"), list):
                    return data
            except Exception:
                pass
        default_path = Path(r"D:\个人作品集网站")
        projects: list[dict[str, Any]] = []
        if default_path.exists():
            legacy = _find_legacy_running_instance()
            projects.append({
                "id": "portfolio-main",
                "name": "个人作品集网站",
                "path": str(default_path),
                "port": BASE_MCP_PORT,
                "allowed_tools": list(DEFAULT_TOOLS),
                "active_tools": list(DEFAULT_TOOLS) if legacy else [],
                "oauth_password": _get_default_password(),
                "status": "running" if legacy else "stopped",
                "server_pid": legacy["server_pid"] if legacy else None,
                "tunnel_pid": legacy["tunnel_pid"] if legacy else None,
                "tunnel_url": legacy["tunnel_url"] if legacy else None,
                "mcp_url": legacy["mcp_url"] if legacy else None,
                "legacy_logs": bool(legacy),
                "last_error": None,
                "started_at": _now_iso() if legacy else None,
                "created_at": _now_iso(),
            })
        data = {"version": 1, "projects": projects}
        _save_state(data)
        return data

def _reconcile_project(proj: dict[str, Any]) -> bool:
    changed = False
    status = proj.get("status", "stopped")
    server_alive = _pid_alive(proj.get("server_pid"))
    tunnel_alive = _pid_alive(proj.get("tunnel_pid"))
    port_open = _is_port_open(int(proj.get("port", BASE_MCP_PORT)))
    if status == "running":
        if not (server_alive or port_open) or not tunnel_alive:
            proj["status"] = "error" if (server_alive or tunnel_alive) else "stopped"
            if proj["status"] == "error":
                proj["last_error"] = "后台隧道或 MCP 进程已异常退出，请重新启动"
            if not server_alive:
                proj["server_pid"] = None
            if not tunnel_alive:
                proj["tunnel_pid"] = None
            if proj["status"] == "stopped":
                proj["tunnel_url"] = None
                proj["mcp_url"] = None
            changed = True
    elif status != "starting":
        if server_alive and tunnel_alive and port_open and proj.get("mcp_url"):
            proj["status"] = "running"
            proj["last_error"] = None
            changed = True
    return changed

def _allocate_port(projects: list[dict[str, Any]]) -> int:
    used = {int(p.get("port", 0)) for p in projects}
    port = BASE_MCP_PORT
    while port in used or _is_port_open(port):
        port += 1
    return port

def _log_paths_for(proj: dict[str, Any]) -> tuple[Path, Path, Path, Path]:
    if proj.get("legacy_logs"):
        return (
            BASE_DIR / "mcp-server.stdout.log",
            BASE_DIR / "mcp-server.stderr.log",
            BASE_DIR / "tunnel.stdout.log",
            BASE_DIR / "tunnel.stderr.log",
        )
    pdir = LOGS_ROOT / proj["id"]
    pdir.mkdir(parents=True, exist_ok=True)
    return (
        pdir / "mcp-server.stdout.log",
        pdir / "mcp-server.stderr.log",
        pdir / "tunnel.stdout.log",
        pdir / "tunnel.stderr.log",
    )

def _http_probe(url: str, *, method: str = "GET", body: bytes | None = None, headers: dict[str, str] | None = None, timeout: float = 8.0) -> tuple[int, dict[str, str], str]:
    req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        hdrs = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
        txt = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
        return exc.code, hdrs, txt

def _run_public_health_check(origin: str) -> dict[str, Any]:
    origin = origin.rstrip("/")
    checks: dict[str, Any] = {}
    all_ok = True
    try:
        st, _, txt = _http_probe(f"{origin}/.well-known/oauth-protected-resource/mcp")
        parsed = json.loads(txt) if st == 200 else {}
        ok = st == 200 and parsed.get("resource") == f"{origin}/mcp"
        checks["protected_resource"] = {"ok": ok, "status": st}
        all_ok = all_ok and ok
    except Exception as exc:
        checks["protected_resource"] = {"ok": False, "error": str(exc)}
        all_ok = False
    try:
        st, _, txt = _http_probe(f"{origin}/.well-known/oauth-authorization-server")
        parsed = json.loads(txt) if st == 200 else {}
        ok = st == 200 and parsed.get("issuer") == origin
        checks["authorization_server"] = {"ok": ok, "status": st}
        all_ok = all_ok and ok
    except Exception as exc:
        checks["authorization_server"] = {"ok": False, "error": str(exc)}
        all_ok = False
    try:
        payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}).encode("utf-8")
        st, hdrs, _ = _http_probe(
            f"{origin}/mcp", method="POST", body=payload,
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )
        www_auth = hdrs.get("www-authenticate", "")
        ok = st == 401 and "bearer" in www_auth.lower()
        checks["mcp_auth_guard"] = {"ok": ok, "status": st}
        all_ok = all_ok and ok
    except Exception as exc:
        checks["mcp_auth_guard"] = {"ok": False, "error": str(exc)}
        all_ok = False
    return {"ok": all_ok, "checked_at": _now_iso(), "checks": checks}

def _start_project(proj_id: str) -> dict[str, Any]:
    with STATE_LOCK:
        state = _load_state()
        proj = next((p for p in state["projects"] if p["id"] == proj_id), None)
        if not proj:
            raise KeyError("项目不存在")
        workspace = Path(proj["path"])
        if not workspace.exists() or not workspace.is_dir():
            raise ValueError(f"项目目录不存在: {workspace}")
        _kill_pid_tree(proj.get("server_pid"))
        _kill_pid_tree(proj.get("tunnel_pid"))
        proj["server_pid"] = None
        proj["tunnel_pid"] = None
        proj["tunnel_url"] = None
        proj["mcp_url"] = None
        proj["legacy_logs"] = False
        proj["last_error"] = None
        proj["status"] = "starting"
        port = int(proj["port"])
        if _is_port_open(port):
            time.sleep(0.6)
        if _is_port_open(port):
            port = _allocate_port(state["projects"])
            proj["port"] = port
        allowed_tools = [t for t in proj.get("allowed_tools", DEFAULT_TOOLS) if t in VALID_TOOL_IDS] or list(DEFAULT_TOOLS)
        oauth_password = proj.get("oauth_password") or _get_default_password()
        proj["oauth_password"] = oauth_password
        _save_state(state)
        srv_out_path, srv_err_path, tun_out_path, tun_err_path = _log_paths_for(proj)
    for p in (srv_out_path, srv_err_path, tun_out_path, tun_err_path):
        p.write_text("", encoding="utf-8")
    tun_proc = None
    tunnel_url = None
    registered = False
    for attempt in range(3):
        if attempt > 0:
            tun_out_path.write_text("", encoding="utf-8")
            tun_err_path.write_text("", encoding="utf-8")
            time.sleep(2.5 * attempt)
        with open(tun_out_path, "ab") as tout, open(tun_err_path, "ab") as terr:
            tun_proc = subprocess.Popen(
                [str(CLOUDFLARED_EXE), "tunnel", "--url", f"http://127.0.0.1:{port}", "--protocol", "http2", "--no-autoupdate"],
                cwd=str(BASE_DIR), stdin=subprocess.DEVNULL, stdout=tout, stderr=terr,
                creationflags=WIN_DETACH_FLAGS, close_fds=True,
            )
        deadline = time.time() + 25.0
        while time.time() < deadline:
            if not _pid_alive(tun_proc.pid):
                break
            txt = tun_err_path.read_text(encoding="utf-8", errors="replace")
            m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", txt, re.I)
            if m:
                tunnel_url = m.group(0)
                if "Registered tunnel connection" in txt:
                    registered = True
                    break
            time.sleep(0.45)
        if tunnel_url:
            break
        _kill_pid_tree(tun_proc.pid)
        err_txt = tun_err_path.read_text(encoding="utf-8", errors="replace")
        if "429" not in err_txt:
            break
    if not tunnel_url:
        _kill_pid_tree(tun_proc.pid)
        err_tail = tun_err_path.read_text(encoding="utf-8", errors="replace")[-600:]
        with STATE_LOCK:
            state = _load_state()
            p = next((x for x in state["projects"] if x["id"] == proj_id), None)
            if p:
                p["status"] = "error"
                p["last_error"] = f"Cloudflare 隧道启动失败: {err_tail.strip() or '未获取到公网域名'}"
                _save_state(state)
        raise RuntimeError("Cloudflare 隧道启动失败，请查看隧道日志")
    env = os.environ.copy()
    env.update({
        "PYTHONUNBUFFERED": "1",
        "CODING_TOOLS_MCP_SERVER_URL": tunnel_url,
        "CODING_TOOLS_MCP_OAUTH_PASSWORD": oauth_password,
        "CODING_TOOLS_MCP_OAUTH_TOKEN_SECRET": _get_token_secret(),
        "CODING_TOOLS_MCP_TELEMETRY": "off",
        "CODING_TOOLS_MCP_OAUTH_TOKEN_TTL": "604800",
        "CODING_TOOLS_MCP_ALLOWED_ORIGINS": ALLOWED_ORIGINS_FOR_MCP,
        "CODING_TOOLS_MCP_ALLOWED_TOOLS": ",".join(allowed_tools),
    })
    with open(srv_out_path, "ab") as sout, open(srv_err_path, "ab") as serr:
        srv_proc = subprocess.Popen(
            [
                str(VENV_PYTHON), str(SERVE_SCRIPT), "--oauth-mode",
                "--host", "127.0.0.1", "--port", str(port),
                "--permission-mode", "safe", "--shell-env-inherit", "none",
                "--enable-view-image", "--workspace", str(workspace),
            ],
            cwd=str(workspace), env=env, stdin=subprocess.DEVNULL, stdout=sout, stderr=serr,
            creationflags=WIN_DETACH_FLAGS, close_fds=True,
        )
    listening = False
    srv_deadline = time.time() + 10.0
    while time.time() < srv_deadline:
        if _is_port_open(port):
            listening = True
            break
        if not _pid_alive(srv_proc.pid):
            break
        time.sleep(0.3)
    if not listening:
        _kill_pid_tree(srv_proc.pid)
        _kill_pid_tree(tun_proc.pid)
        err_tail = srv_err_path.read_text(encoding="utf-8", errors="replace")[-600:]
        with STATE_LOCK:
            state = _load_state()
            p = next((x for x in state["projects"] if x["id"] == proj_id), None)
            if p:
                p["status"] = "error"
                p["last_error"] = f"本地 MCP 服务启动失败: {err_tail.strip() or '端口未监听'}"
                _save_state(state)
        raise RuntimeError("本地 MCP 服务启动失败，请查看 MCP 日志")
    if not registered:
        time.sleep(1.5)
    health = _run_public_health_check(tunnel_url)
    if not health["ok"]:
        time.sleep(2.0)
        health = _run_public_health_check(tunnel_url)
    with STATE_LOCK:
        state = _load_state()
        p = next((x for x in state["projects"] if x["id"] == proj_id), None)
        if not p:
            raise KeyError("项目不存在")
        p["status"] = "running"
        p["server_pid"] = srv_proc.pid
        p["tunnel_pid"] = tun_proc.pid
        p["tunnel_url"] = tunnel_url
        p["mcp_url"] = f"{tunnel_url}/mcp"
        p["active_tools"] = list(allowed_tools)
        p["last_error"] = None
        p["started_at"] = _now_iso()
        p["last_health"] = health
        _save_state(state)
        return dict(p)

def _stop_project(proj_id: str) -> dict[str, Any]:
    with STATE_LOCK:
        state = _load_state()
        p = next((x for x in state["projects"] if x["id"] == proj_id), None)
        if not p:
            raise KeyError("项目不存在")
        _kill_pid_tree(p.get("server_pid"))
        _kill_pid_tree(p.get("tunnel_pid"))
        p["status"] = "stopped"
        p["server_pid"] = None
        p["tunnel_pid"] = None
        p["tunnel_url"] = None
        p["mcp_url"] = None
        p["active_tools"] = []
        p["last_error"] = None
        p["last_health"] = None
        _save_state(state)
        return dict(p)

def _pick_folder_windows(initial_dir: str | None = None) -> str | None:
    safe_init = (initial_dir or "D:\\").replace("'", "''")
    ps_script = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$owner = New-Object System.Windows.Forms.Form; "
        "$owner.TopMost = $true; "
        "$dlg = New-Object System.Windows.Forms.FolderBrowserDialog; "
        "$dlg.Description = '选择项目目录'; "
        "$dlg.ShowNewFolderButton = $true; "
        f"if (Test-Path '{safe_init}') {{ $dlg.SelectedPath = '{safe_init}' }}; "
        "$res = $dlg.ShowDialog($owner); "
        "$owner.Dispose(); "
        "if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }"
    )
    proc = subprocess.run(
        ["powershell.exe", "-NoProfile", "-STA", "-Command", ps_script],
        capture_output=True, text=True, timeout=120, creationflags=CREATE_NO_WINDOW,
    )
    chosen = proc.stdout.strip()
    return chosen or None

def _read_tail(path: Path, max_lines: int = 120) -> list[str]:
    if not path.exists():
        return []
    try:
        return path.read_text(encoding="utf-8", errors="replace").splitlines()[-max_lines:]
    except Exception:
        return []

class ConsoleHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _is_valid_local_request(self, *, require_token: bool) -> bool:
        host = (self.headers.get("Host") or "").strip().lower()
        if host not in {f"127.0.0.1:{CONSOLE_PORT}", f"localhost:{CONSOLE_PORT}"}:
            return False
        origin = (self.headers.get("Origin") or "").strip().lower()
        if origin and origin not in {f"http://127.0.0.1:{CONSOLE_PORT}", f"http://localhost:{CONSOLE_PORT}"}:
            return False
        if require_token:
            tok = self.headers.get("X-Console-Token") or ""
            if not secrets.compare_digest(tok, SESSION_TOKEN):
                return False
        return True

    def _send_bytes(self, data: bytes, content_type: str, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _send_json(self, payload: Any, status: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(raw, "application/json; charset=utf-8", status=status)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or "0")
        if length > 262_144:
            raise ValueError("请求体过大")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("请求体必须是 JSON 对象")
        return data

    def _serve_static(self, req_path: str) -> None:
        if not UI_DIST_DIR.exists():
            self._send_bytes(
                b"<h1>Console UI not built yet</h1><p>Run npm run build in console-ui.</p>",
                "text/html; charset=utf-8", status=503,
            )
            return
        clean = posixpath.normpath(req_path).lstrip("/")
        if clean in {"", "."} or clean.startswith(".."):
            target = UI_DIST_DIR / "index.html"
        else:
            candidate = (UI_DIST_DIR / clean).resolve()
            if str(candidate).startswith(str(UI_DIST_DIR.resolve())) and candidate.is_file():
                target = candidate
            else:
                target = UI_DIST_DIR / "index.html"
        if target.name == "index.html":
            html = target.read_text(encoding="utf-8")
            meta_tag = f'<meta name="console-token" content="{SESSION_TOKEN}" />'
            if "</head>" in html:
                html = html.replace("</head>", f"  {meta_tag}\n  </head>", 1)
            else:
                html = meta_tag + html
            self._send_bytes(html.encode("utf-8"), "text/html; charset=utf-8")
            return
        ctype, _ = mimetypes.guess_type(str(target))
        self._send_bytes(target.read_bytes(), ctype or "application/octet-stream")

    def do_GET(self) -> None:
        if not self._is_valid_local_request(require_token=False):
            self._send_json({"error": "Forbidden host"}, status=403)
            return
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        if path == "/api/state":
            with STATE_LOCK:
                state = _load_state()
                dirty = False
                for p in state["projects"]:
                    if _reconcile_project(p):
                        dirty = True
                if dirty:
                    _save_state(state)
                projects = [dict(p) for p in state["projects"]]
            self._send_json({
                "console_port": CONSOLE_PORT,
                "projects": projects,
                "tool_catalog": TOOL_CATALOG,
                "default_tools": DEFAULT_TOOLS,
            })
            return
        m_logs = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]+)/logs", path)
        if m_logs:
            proj_id = m_logs.group(1)
            qs = urllib.parse.parse_qs(parsed.query)
            tail = min(max(int((qs.get("tail") or ["120"])[0]), 20), 500)
            with STATE_LOCK:
                state = _load_state()
                proj = next((p for p in state["projects"] if p["id"] == proj_id), None)
                if not proj:
                    self._send_json({"error": "项目不存在"}, status=404)
                    return
                _, srv_err, _, tun_err = _log_paths_for(proj)
            self._send_json({
                "mcp_logs": _read_tail(srv_err, tail),
                "tunnel_logs": _read_tail(tun_err, tail),
            })
            return
        self._serve_static(path)

    def do_POST(self) -> None:
        if not self._is_valid_local_request(require_token=True):
            self._send_json({"error": "Unauthorized local request"}, status=403)
            return
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/pick-folder":
            try:
                body = self._read_json()
                chosen = _pick_folder_windows(body.get("initial_dir"))
                self._send_json({"path": chosen, "cancelled": chosen is None})
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)
            return
        if path == "/api/projects":
            try:
                body = self._read_json()
                mode = body.get("mode", "existing")
                name = str(body.get("name") or "").strip()
                enable_exec = bool(body.get("enable_exec", False))
                raw_tools = body.get("allowed_tools")
                if mode == "create":
                    parent_raw = str(body.get("parent_path") or "").strip()
                    if not parent_raw or not name:
                        self._send_json({"error": "请选择父目录并填写新项目名称"}, status=400)
                        return
                    if any(ch in name for ch in '<>:"/\\|?*'):
                        self._send_json({"error": "项目名称包含非法路径字符"}, status=400)
                        return
                    parent = Path(parent_raw).expanduser().resolve()
                    if not parent.exists() or not parent.is_dir():
                        self._send_json({"error": f"父目录不存在: {parent}"}, status=400)
                        return
                    target = parent / name
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    path_raw = str(body.get("path") or "").strip()
                    if not path_raw:
                        self._send_json({"error": "请填写或选择项目目录"}, status=400)
                        return
                    target = Path(path_raw).expanduser().resolve()
                    if not target.exists() or not target.is_dir():
                        self._send_json({"error": f"目录不存在: {target}"}, status=400)
                        return
                    if not name:
                        name = target.name or str(target)
                if isinstance(raw_tools, list) and raw_tools:
                    tools = [t for t in raw_tools if t in VALID_TOOL_IDS]
                else:
                    tools = list(DEFAULT_TOOLS)
                    if enable_exec:
                        for t in ("exec_command", "write_stdin", "read_output", "kill_command", "check_exec_environment"):
                            if t not in tools:
                                tools.append(t)
                with STATE_LOCK:
                    state = _load_state()
                    norm_target = str(target).lower()
                    if any(str(Path(p["path"]).resolve()).lower() == norm_target for p in state["projects"]):
                        self._send_json({"error": "该目录已经在项目列表中"}, status=409)
                        return
                    port = _allocate_port(state["projects"])
                    proj = {
                        "id": f"proj-{uuid.uuid4().hex[:8]}",
                        "name": name,
                        "path": str(target),
                        "port": port,
                        "allowed_tools": tools,
                        "active_tools": [],
                        "oauth_password": _get_default_password(),
                        "status": "stopped",
                        "server_pid": None,
                        "tunnel_pid": None,
                        "tunnel_url": None,
                        "mcp_url": None,
                        "legacy_logs": False,
                        "last_error": None,
                        "started_at": None,
                        "created_at": _now_iso(),
                    }
                    state["projects"].append(proj)
                    _save_state(state)
                self._send_json({"project": proj}, status=201)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=400)
            return
        m_start = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]+)/start", path)
        if m_start:
            try:
                proj = _start_project(m_start.group(1))
                self._send_json({"project": proj})
            except KeyError as exc:
                self._send_json({"error": str(exc)}, status=404)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)
            return
        m_stop = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]+)/stop", path)
        if m_stop:
            try:
                proj = _stop_project(m_stop.group(1))
                self._send_json({"project": proj})
            except KeyError as exc:
                self._send_json({"error": str(exc)}, status=404)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=500)
            return
        m_health = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]+)/health", path)
        if m_health:
            proj_id = m_health.group(1)
            with STATE_LOCK:
                state = _load_state()
                proj = next((p for p in state["projects"] if p["id"] == proj_id), None)
                if not proj:
                    self._send_json({"error": "项目不存在"}, status=404)
                    return
                tunnel_url = proj.get("tunnel_url")
            if not tunnel_url:
                self._send_json({"error": "项目尚未启动隧道"}, status=400)
                return
            health = _run_public_health_check(tunnel_url)
            with STATE_LOCK:
                state = _load_state()
                proj = next((p for p in state["projects"] if p["id"] == proj_id), None)
                if proj:
                    proj["last_health"] = health
                    _save_state(state)
            self._send_json({"health": health})
            return
        self._send_json({"error": "Unknown API endpoint"}, status=404)

    def do_PATCH(self) -> None:
        if not self._is_valid_local_request(require_token=True):
            self._send_json({"error": "Unauthorized local request"}, status=403)
            return
        path = urllib.parse.urlsplit(self.path).path
        m_proj = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]+)", path)
        if not m_proj:
            self._send_json({"error": "Unknown API endpoint"}, status=404)
            return
        proj_id = m_proj.group(1)
        try:
            body = self._read_json()
            with STATE_LOCK:
                state = _load_state()
                proj = next((p for p in state["projects"] if p["id"] == proj_id), None)
                if not proj:
                    self._send_json({"error": "项目不存在"}, status=404)
                    return
                if "name" in body and str(body["name"]).strip():
                    proj["name"] = str(body["name"]).strip()
                if "allowed_tools" in body and isinstance(body["allowed_tools"], list):
                    cleaned = [t for t in body["allowed_tools"] if t in VALID_TOOL_IDS]
                    if not cleaned:
                        self._send_json({"error": "至少保留一个工具"}, status=400)
                        return
                    proj["allowed_tools"] = cleaned
                if body.get("regenerate_password"):
                    proj["oauth_password"] = secrets.token_urlsafe(18)
                _save_state(state)
                updated = dict(proj)
            self._send_json({"project": updated})
        except Exception as exc:
            self._send_json({"error": str(exc)}, status=400)

    def do_DELETE(self) -> None:
        if not self._is_valid_local_request(require_token=True):
            self._send_json({"error": "Unauthorized local request"}, status=403)
            return
        path = urllib.parse.urlsplit(self.path).path
        m_proj = re.fullmatch(r"/api/projects/([A-Za-z0-9_-]+)", path)
        if not m_proj:
            self._send_json({"error": "Unknown API endpoint"}, status=404)
            return
        proj_id = m_proj.group(1)
        with STATE_LOCK:
            state = _load_state()
            proj = next((p for p in state["projects"] if p["id"] == proj_id), None)
            if not proj:
                self._send_json({"error": "项目不存在"}, status=404)
                return
            _kill_pid_tree(proj.get("server_pid"))
            _kill_pid_tree(proj.get("tunnel_pid"))
            state["projects"] = [p for p in state["projects"] if p["id"] != proj_id]
            _save_state(state)
        self._send_json({"deleted": proj_id})

class ConsoleServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

def main() -> int:
    LOGS_ROOT.mkdir(parents=True, exist_ok=True)
    _load_state()
    srv = ConsoleServer((CONSOLE_HOST, CONSOLE_PORT), ConsoleHandler)
    print(f"MCP Workspace Console listening on http://{CONSOLE_HOST}:{CONSOLE_PORT}", file=sys.stderr, flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        return 0
    finally:
        srv.server_close()
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
