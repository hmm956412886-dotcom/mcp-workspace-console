<div align="center">

# Local Bridge Workbench

**专为网页端 Gemini & ChatGPT 打造的 Codex 风格本地智能体伴侣工作台**

[![Platform](https://img.shields.io/badge/Platform-Windows%2011%20x64-18181b?style=flat-square)](https://github.com/hmm956412886-dotcom/mcp-workspace-console/releases/latest)
[![UI](https://img.shields.io/badge/UI-React%2019%20%2B%20Tailwind%20v4%20%2B%20BoardUI-27272a?style=flat-square)](#核心特性)
[![MCP](https://img.shields.io/badge/MCP-Gemini%20%2B%20ChatGPT%20Unified-3f3f46?style=flat-square)](#架构一览)
[![Tunnel](https://img.shields.io/badge/Tunnel-Tailscale%20Funnel%20Auto--Heal-10b981?style=flat-square)](#从零上手5-分钟跑通)

把网页端 AI 的强大推理能力与本机真实工程环境无缝打通——在网页端对话，在桌面端实时审查红绿 Diff、切换多项目工作区、浏览文件与内置网页预览，告别纯日志黑盒。

<br />

<img src="bridge-workbench/docs/assets/workbench-preview.png" alt="Local Bridge Workbench 实拍界面" width="100%" />

</div>

---

## 为什么做这个工作台？

通过 MCP 把网页端 Gemini / ChatGPT 接到本机后，传统控制台只能看滚动日志：AI 到底改了哪几行代码、改坏了怎么一键撤回、多项目之间怎么防止串台、生成的网页怎么立刻预览，全都得切回资源管理器和终端手动翻找。

**Local Bridge Workbench** 参考 Codex 桌面端三栏工程工作台范式，将 **MCP 连接管理** 下沉到设置页，把主界面 100% 留给真正的开发协作：

- **左栏 · 多项目管理与单活工作区**：自由添加任意数量的本地项目，点击即可无打扰浏览代码与 Diff；当前 MCP 正在服务的项目带有呼吸绿点标识，切换到新项目只需点一下 **「设为工作区」**，热切换沙盒边界且**不中断固定公网链接**。
- **中栏 · 变更审查 / 动态摘要 / 快照回滚**：AI 修改本地文件后自动浮现 Git 红绿 Unified Diff，支持行号对照、一键 **「复制发给 AI」**、二次确认单文件撤销，以及按操作类型筛选的 AI 动态流与快照回滚。
- **右栏 · 可折叠检查器（文件 / 预览 / 终端流）**：内置项目文件树与代码/图片查看器、内置 `localhost` / 本地 HTML 实时预览窗格，以及命令执行流与报错一键回传。

---

## 核心特性

| 维度 | 能力说明 |
| :--- | :--- |
| **Codex 风格三栏工作台** | 左侧多项目导航 + 中央实时 Diff/动态/快照 + 右侧可折叠文件树/内置预览/终端流，快捷键支持 `Ctrl+B` 折叠右栏、`Ctrl+,` 打开设置、`Ctrl+K` 搜索动态。 |
| **Gemini + ChatGPT 单后端二合一** | 仅运行 1 个本地 MCP 服务（默认 `:3135`）与 1 条公网 HTTPS 通道，服务端自动识别客户端类型（ChatGPT 自动开启本地图片预览，Gemini 自动过滤不兼容资源）。 |
| **Tailscale 自动唤醒与 Funnel 自愈** | 打开桌面客户端即在后台静默唤醒 Tailscale；启动时幂等检查并自动恢复 `443` 与 `8443` 两条 Funnel 转发规则，重启电脑无需重新配置。 |
| **Windows 11 原生高分屏质感** | C# WebView2 外壳开启 `PerMonitorV2` 真 HiDPI 渲染、无痕沉浸式标题栏（深浅双主题实时同步）、自动记忆窗口位置/尺寸/主题，内置离线 `Inter Variable` 与 `JetBrains Mono Variable` 字体。 |
| **本地优先的安全隔离** | 文件浏览、Git Diff、路径打开等 `/desktop/*` 接口仅由 WebView2 本机拦截，**绝不暴露**到公网 MCP 端口；支持单活工作区严格边界与切换防误操作保护。 |

---

## 架构一览

```mermaid
flowchart LR
    WebAI["网页端 Gemini / ChatGPT"] -->|"固定 HTTPS (443 / 8443)"| Funnel["Tailscale Funnel"]
    Funnel -->|"本地反向代理"| MCP["统一 MCP 服务 (127.0.0.1:3135)"]
    MCP <-->|"单活工作区沙盒读写"| Workspace["当前激活项目目录"]
    UI["BridgeClient.exe (WebView2 + BoardUI)"] -->|"本地控制 API (127.0.0.1:3136)"| MCP
    UI -.->|"纯本机拦截 /desktop/* (不经公网)"| Inspector["本地 Git Diff / 文件树 / 预览"]
```

---

## 从零上手（5 分钟跑通）

### 第 1 步：安装 Tailscale 并登录

打开 Windows PowerShell，一键安装 Tailscale：

```powershell
winget install -e --id Tailscale.Tailscale --accept-package-agreements --accept-source-agreements
```

> 若系统未安装 `winget`，可前往 [Tailscale 官网](https://tailscale.com/download/windows) 下载 Windows 安装包。安装后在托盘点击 **Log in** 完成登录。

### 第 2 步：在 Tailscale 后台开启 HTTPS 与 Funnel（仅需一次）

1. 打开 [Tailscale 管理控制台 → DNS](https://login.tailscale.com/admin/dns)；
2. 确认 **MagicDNS** 已开启；
3. 下滑找到 **HTTPS Certificates**，点击 **Enable HTTPS**；
4. 首次启用 Funnel 时按提示点击一次 **Enable Funnel** 授权即可。

### 第 3 步：配置固定公网 HTTPS 转发

本地 MCP 服务默认监听 `3135` 端口。执行以下命令映射永久固定的公网 HTTPS 地址（推荐使用 `8443` 避开本机其他 `443` 服务）：

```powershell
tailscale funnel --bg --https=8443 3135
tailscale funnel status
```

看到如下输出即表示配置成功：

```text
https://your-device.tailxxxx.ts.net:8443 (Funnel on)
|-- / proxy http://127.0.0.1:3135
```

> **自动恢复说明**：`--bg` 会持久化保存转发规则；桌面桥每次启动时还会自动幂等检查并恢复 `443`（不带端口）与 `8443` 两条转发，两条固定地址均可直接作为 MCP 接入地址使用。

### 第 4 步：下载桌面端或从源码构建

#### 方式 A：直接下载预编译运行包（推荐）

前往 [GitHub Releases](https://github.com/hmm956412886-dotcom/mcp-workspace-console/releases/latest) 下载最新 `win-x64.zip` 压缩包，解压到任意纯英文路径（例如 `D:\Apps\LocalBridge`），双击 **`BridgeClient.exe`** 即可使用。

#### 方式 B：从源码构建（需 Node.js 20+ 与 .NET Framework 4.x）

```powershell
# 1. 安装前端依赖
cd bridge-workbench/app
npm install

# 2. 返回仓库根目录编译桌面端（支持安全增量更新，保留已有 .state 与运行环境）
cd ..
.\build-boardui.ps1 `
  -Source '你的路径\gemini-local-bridge-main' `
  -RuntimeZip '你的路径\gemini-local-bridge-1.0.2-win-x64-runtime.zip' `
  -Output '你的路径\gemini-workbench-boardui'
```

### 第 5 步：绑定网页端 Gemini / ChatGPT

1. 打开 `BridgeClient.exe`，点击左下角 **「设置与连接」**；
2. 在 **连接网页 AI** 中选择 **「使用固定 HTTPS 域名」**，填入第 3 步的 `https://your-device.tailxxxx.ts.net:8443` 并应用；
3. 复制生成的 **MCP 接入地址**（以 `/mcp` 结尾）和 **Owner 授权密码**，粘贴到网页端 Gemini 或 ChatGPT 的 MCP 连接配置中完成 OAuth 授权；
4. 回到主界面，在左侧添加你的本地项目文件夹，点一下 **「设为工作区」**，即可开始协作。

---

## 日常使用与排错

- **日常启动**：无需手动先开 Tailscale，直接双击 `BridgeClient.exe`，客户端会自动在后台唤醒 Tailscale 并恢复 Funnel 通道。
- **网页端连不上或提示公网检测失败**：
  1. 在 PowerShell 运行 `tailscale status`，确认账号未掉线；
  2. 运行 `tailscale funnel status`，确认 `8443 -> http://127.0.0.1:3135` 处于 `Funnel on`；
  3. 确认工作台右上角处于 **运行中** 状态（未开启「紧急暂停」）。
- **安全与隐私提示**：切勿将运行目录中的 `.state/`、`oauth-store.json`、`owner-password.txt` 或 `native-client.key` 提交到任何公开代码仓库。
