# Gemini Local Bridge · BoardUI 原生桌面工作台

本目录为 **Gemini Local Bridge** 提供了一套基于 **BoardUI（React 19 + Tailwind CSS v4 + React Aria）** 的原生桌面工作台前端，以及适配 **Windows 11 原生圆角窗口与深浅色标题栏** 的 C# WebView2 桌面外壳。

所有业务逻辑、权限边界、本地审计与安装体检接口均 100% 对接上游原版后端，不改动核心服务协议，不提交任何本地密钥或授权状态文件。

## 特性一览

- **BoardUI 原生组件体系**：采用 BoardUI 官方组件源码（`Button`、`Select`、`Switch`、`SearchField`、`PillTab`、`Table`、`Accordion`、`Dropdown`、`Modal`、`ThemeToggle`），内置打包 `Inter Variable` 与 `JetBrains Mono Variable` 字体及 `RemixIcon` 图标库，完全离线可用。
- **苹果石墨灰 / 钛灰极简配色**：支持一键切换浅色与深色模式，并与 Windows 11 原生 DWM 标题栏实时同步变色。
- **Windows 11 原生窗口体验**：支持四边八角自由拉伸、Snap 贴靠分屏、原生大圆角（`DWMWCP_ROUND`）与柔和投影。
- **面向使用动线的极简布局**：
  - **工作台概览**：顶部 3 张等高健康摘要卡 + 可实时搜索与分段筛选的操作审计表。
  - **连接网页 AI**：选择 HTTPS 通道 → 复制地址与密码 → 现场发送首测并实时验证连通，一页走完闭环。
  - **安全与工作区**：可视化权限 3 选卡、命令执行开关、可视化额外允许目录管理与底部浮动未保存提示条。
  - **环境体检与诊断**：收口至侧边栏底部工具区，支持一键体检、脱敏诊断报告、Windows 桌面组件与初始化安装。

## 环境要求（新用户快速上手）

- **操作系统**：Windows 10 / Windows 11（64 位），已安装 Microsoft Edge WebView2 Runtime（Windows 11 默认自带）与系统自带 .NET Framework 4.x（`csc.exe`）。
- **构建依赖**：Node.js 20+（含 `npm`）。
- **上游运行包**：准备上游 `gemini-local-bridge` 源码目录与对应版本的官方 Windows 运行包（如 `gemini-local-bridge-1.0.2-win-x64-runtime.zip`）。

## 构建步骤

### 1. 安装前端依赖

```powershell
cd bridge-workbench/app
npm install
```

### 2. 一键构建并编译桌面客户端 `BridgeClient.exe`

回到 `bridge-workbench` 目录，指定你的上游源码路径、运行包路径与新的输出目录：

```powershell
cd ..
.\build-boardui.ps1 `
  -Source '你的路径\gemini-local-bridge-main' `
  -RuntimeZip '你的路径\gemini-local-bridge-1.0.2-win-x64-runtime.zip' `
  -Output '你的路径\gemini-workbench-boardui'
```

构建脚本会自动完成：
1. TypeScript 类型检查（`tsc --noEmit`）与 Vite 单文件打包（将字体、样式、脚本内联为单文件 `app/dist/index.html`）；
2. 解压官方运行包并使用本目录的 `client/DesktopWorkbench.cs` 重新编译 `BridgeClient.exe`；
3. 输出完整可运行的桌面客户端目录（原版 MIT 许可与 WebView2 声明随运行包完整保留）。

### 3. 运行与首次配置

双击输出目录中的 `BridgeClient.exe` 即可打开工作台：
- **首次使用**：点击左下角「环境体检与诊断」按向导检查并补齐运行组件；
- **连接网页 AI**：在「连接网页 AI」中选择 **临时 HTTPS（无需 Tailscale）** 或 **固定 HTTPS（如 Tailscale Funnel / Cloudflare Tunnel）**，复制 MCP 地址与 Owner 授权密码填入网页端 AI 即可。

## 兼容说明

- 原版纯 CSS/JS 叠加方案（`layout.css`、`layout.js`、`inject.mjs`、`build.ps1`）依然完整保留，可按需继续使用。
- 请勿将输出目录中的 `.state/`、`oauth-store.json`、`owner-password.txt` 或 `native-client.key` 提交到公开仓库。
