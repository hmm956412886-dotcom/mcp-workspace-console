# MCP Workspace Console

一个独立运行的本地多项目 MCP 管理控制台，基于 [xyTom/coding-tools-mcp](https://github.com/xyTom/coding-tools-mcp) 与 [Meta Astryx](https://github.com/meta/astryx)（`@astryxdesign/core` + `@astryxdesign/theme-neutral` + `AppShell`）构建。

它的作用是将本机一个或多个项目目录通过 **独立本地端口 + 独立 Cloudflare Quick Tunnel + OAuth 2.1** 安全接入 Gemini 网页端自定义连接器，让你在网页端直接读写代码、检索文件、查看 Git 状态，以及按需执行本机终端命令。

---

## 核心特性

- **独立项目、互不污染**：本工具放在独立目录运行（与被管理的业务项目目录完全分离），克隆或移动到任意目录均可直接使用。
- **多项目独立隔离**：每个项目自动分配独立端口（`8765`、`8766`...）和独立的 `cloudflared` 公网隧道，支持多个项目同时在线接入 Gemini。
- **细粒度工具权限控制**：支持一键预设（仅文件读写 / 文件 + Git / 全开含命令执行）以及 17 个工具的逐项开关；高危的 `exec_command` 默认关闭并带有风险标识。
- **原生 Meta Astryx 界面**：采用 `AppShell` + `SideNav` + `TopNav` + `TabList`，支持浅色 / 深色主题切换、公网三项自检和实时日志分栏查看。
- **安全边界**：管理台仅监听 `127.0.0.1:8760`（不暴露公网），带 `Host` / `Origin` 校验与随机本地 CSRF Token；公网 MCP 端点全程强制 OAuth 2.1 + PKCE 鉴权，拒绝无认证暴露。

---

## 一、首次安装与启动（Windows）

### 1. 准备 Python 环境与 `coding-tools-mcp`

在当前项目根目录打开终端执行：

```powershell
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe coding-tools-mcp
```

下载 Windows 版 `cloudflared.exe` 并放到项目根目录（与 `console_server.py` 同级）。

### 2. 构建前端界面

```powershell
cd console-ui
pnpm install
pnpm run build
```

### 3. 启动本地控制台

双击根目录的 `打开MCP控制台.bat`（或在终端运行 `.\.venv\Scripts\python.exe console_server.py`），浏览器会自动打开：

```text
http://127.0.0.1:8760
```

> 关闭浏览器标签页不会停止已经在后台运行的 MCP 服务；如需完全停止某个项目，在控制台点击对应项目的 **停止** 即可。

---

## 二、在 Gemini 网页端接入与使用指南

### 第 1 步：在 Gemini 中开启 Tasks / 连接器相关设置

1. 打开 Gemini 网页端，进入左下角 **设置（Settings）**。
2. 找到 **Tasks / Task settings（任务设置）** 与 **自定义连接器（Connectors）** 相关入口，确保已开启任务模式与外部 MCP 连接器功能。

### 第 2 步：在本地控制台添加项目并启动 MCP 服务

1. 在本地控制台 `http://127.0.0.1:8760` 左侧栏点击 **添加目录**（选择已有本地项目）或 **新建项目**。
2. 切换到 **工具权限** 页签，按需求勾选要开放给 Gemini 的工具：
   - **仅文件读写**（推荐默认）：`read_file`、`list_dir`、`list_files`、`search_text`、`view_image`、`apply_patch`、`apply_changes`
   - **文件 + Git**：额外开放 `git_status`、`git_diff`、`git_log`、`git_show`、`git_blame`
   - **全开含命令执行**：额外开放 `exec_command`、`write_stdin`、`read_output`、`kill_command`、`check_exec_environment`（适合需要让 Gemini 在本机跑脚本、查本地端口或执行构建/测试时开启）
3. 点击右上角 **启动 MCP 服务**，等待几秒生成公网地址（`https://<随机子域>.trycloudflare.com/mcp`）。
4. 建议点击一次 **公网自检**，确认 `Protected Resource (200)`、`Authorization Server (200)` 和 `MCP 401 鉴权拦截 (401)` 三项全绿。

### 第 3 步：在 Gemini 添加 MCP 连接器并完成 OAuth 授权

1. 在控制台 **连接与状态** 页签复制 **MCP Server URL** 与 **OAuth 授权密码**。
2. 打开 Gemini 的自定义连接器配置页（`https://gemini.google.com/customize/connectors`），新增连接器并粘贴 MCP Server URL。
3. 点击连接后，浏览器会跳转到本机 MCP 的 OAuth 授权页面，输入控制台里的 **OAuth 授权密码** 并提交，跳回 Gemini 即完成绑定。
4. 授权成功后 Token 默认有效期为 **7 天**，只要本机服务和隧道不重启，期间无需重复输密码。

### 第 4 步：配置 Gemini 侧的工具权限（减少每次反复点确认）

默认情况下，Gemini 每次调用 MCP 工具时都可能弹窗询问是否允许执行，频繁读写文件时会比较打断节奏：

1. 在 Gemini 的 **MCP 连接器配置页面**（或 **Task settings** 中的工具权限项）找到你刚刚接入的 `Coding Tools MCP` 连接器。
2. 在该连接器的工具权限列表里，可以按工具颗粒度设置授权策略：
   - 对于 `read_file`、`list_dir`、`list_files`、`search_text`、`git_status` 等只读类工具，可以直接设为 **始终允许（Always allow）**，避免每次读文件都要手动点确认。
   - 对于 `apply_patch`、`apply_changes`、`exec_command` 等写入/终端执行类工具，可按自己的信任程度选择“每次询问”或“允许”。

---

## 三、日常使用与重启注意事项（必看）

1. **关闭/重启服务后必须重新配置 Gemini 链接**：
   - 默认使用 Cloudflare 免费临时隧道（`trycloudflare.com`），**每次重启电脑、停止再启动服务、或在控制台修改工具权限后点击「重启」**，公网隧道域名都会重新生成。
   - 域名变化后，Gemini 里原来的旧连接器会报 `连接已断开 / The MCP server could not be reached`。此时需要：
     1. 从控制台复制新的 MCP Server URL；
     2. 在 Gemini 自定义连接器中更新 URL（或删掉旧的重新添加）并用控制台密码重新授权一次；
     3. **在 Gemini 中新开一个对话**（避免旧对话继续缓存重启前的旧连接或旧工具列表）。
2. **修改工具权限后需要重启生效**：
   - 在控制台勾选/取消工具（例如新开了 `exec_command`）后，如果该项目正在运行，顶部会提示“工具权限配置已更改”，需点击 **重启** 并按上一条更新 Gemini 连接器后才会生效。
3. **关于访问本机 `127.0.0.1` 页面**：
   - Gemini 云端无法直接访问你电脑上的 `127.0.0.1`，但开启 `exec_command` 和 `view_image` 后，可以让 Gemini 通过本机终端请求本地端口、跑测试或调用本机无头浏览器截图再读取图片。
4. **如何避免每次重启换域名（进阶）**：
   - 如果希望长期使用、重启后不再去 Gemini 改链接，后续可以将 `cloudflared` 临时隧道替换为 **Cloudflare Named Tunnel（绑定自有固定域名）** 或 **Tailscale Funnel**。

---

## 四、目录结构

```text
.
├── console_server.py        # 本地管理台后端（Python 3.12 标准库，监听 127.0.0.1:8760）
├── serve-workspace.py       # coding-tools-mcp 包装入口（动态工具白名单 + OAuth 元数据兼容）
├── console-ui/              # Meta Astryx + React + TypeScript + StyleX + Vite 前端源码
├── 打开MCP控制台.bat         # Windows 一键启动控制台并打开浏览器
├── start-console.ps1        # 控制台后台拉起脚本（自动复用已运行实例）
├── 启动MCP服务.bat           # 单项目命令行快速启动脚本（备用）
├── 停止MCP服务.bat           # 停止全部本地 MCP 与隧道进程（备用）
└── README.md                # 本说明文档
```

> 本地运行生成的 `oauth-password.txt`、`oauth-token-secret.txt`、`projects.json`、`logs/`、`.venv/` 和 `cloudflared.exe` 均已列入 `.gitignore`，不会被提交到 Git 仓库。
