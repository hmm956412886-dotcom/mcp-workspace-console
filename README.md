# MCP Workspace Console

基于 [xyTom/coding-tools-mcp](https://github.com/xyTom/coding-tools-mcp) 与 [Meta Astryx](https://github.com/meta/astryx)（`@astryxdesign/core` + `@astryxdesign/theme-neutral` + `AppShell`）构建的本地多项目 MCP 管理控制台，用于将本机多个项目目录以独立端口和独立 Cloudflare Quick Tunnel 安全接入 Gemini 网页端自定义连接器。

## 核心特性

- **多项目独立隔离**：每个项目自动分配独立本地端口（`8765+`）与独立 `cloudflared` 隧道，互不干扰，支持同时运行多个项目接入 Gemini。
- **原生 Astryx AppShell 界面**：完整保留 Meta Astryx `AppShell` / `SideNav` / `TopNav` / `TabList` / `neutralTheme` 布局、字体、间距与浅色/深色主题切换。
- **按项目细粒度工具权限**：支持一键预设（仅文件读写 / 文件 + Git / 全开含命令执行）及 17 个工具的逐项开关，`exec_command` 默认关闭并带醒目风险提示。
- **安全边界**：控制台仅监听 `127.0.0.1:8760`，带 `Host` / `Origin` 校验与随机本地 CSRF Token；公网 MCP 端点全程强制 OAuth 2.1 + PKCE（拒绝无认证暴露）。
- **公网自检与实时日志**：内置 `/.well-known/oauth-protected-resource/mcp`、`/.well-known/oauth-authorization-server` 与 `/mcp` 401 鉴权三项公网自检，以及 MCP / Tunnel 实时日志查看；`cloudflared` 遇到 `429` 限流时自动退避重试。

## 目录结构

- `console_server.py`：本地管理台后端服务（Python 3.12 标准库，零额外依赖）。
- `serve-workspace.py`：`coding-tools-mcp` 包装入口，支持按项目环境变量 `CODING_TOOLS_MCP_ALLOWED_TOOLS` 动态控制暴露工具，并兼容 `/.well-known/oauth-protected-resource/mcp`。
- `console-ui/`：基于 Meta Astryx + React + TypeScript + StyleX + Vite 的前端工程。
- `打开MCP控制台.bat` / `start-console.ps1`：Windows 一键启动并打开浏览器入口。

## 快速开始（Windows）

### 1. 准备 Python 环境与 `coding-tools-mcp`

```powershell
uv venv .venv --python 3.12
uv pip install --python .venv\Scripts\python.exe coding-tools-mcp
```

将 `cloudflared.exe` 下载至仓库根目录（与 `console_server.py` 同级）。

### 2. 构建 Astryx 前端

```powershell
cd console-ui
pnpm install
pnpm run build
```

### 3. 启动控制台

双击 `打开MCP控制台.bat`，或在终端运行：

```powershell
.\.venv\Scripts\python.exe console_server.py
```

浏览器打开 `http://127.0.0.1:8760`，添加或新建本地项目目录并点击 **启动 MCP 服务**，复制生成的公网 MCP URL 与授权密码即可在 Gemini 自定义连接器中完成授权。
