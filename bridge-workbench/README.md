# Gemini Local Bridge · BoardUI 原生桌面工作台（完整使用手册）

本目录为 **Gemini Local Bridge** 提供了基于 **BoardUI（React 19 + Tailwind CSS v4 + React Aria）** 的原生桌面端界面，以及适配 **Windows 11 原生圆角窗口、深浅色标题栏同步与 Tailscale 自动唤醒** 的 C# WebView2 桌面外壳。

---

## 一、核心亮点

- **BoardUI 原生组件 + 内置字体**：采用 BoardUI 官方组件源码与 `RemixIcon` 图标，内置打包 `Inter Variable` 与 `JetBrains Mono Variable` 字体，完全离线渲染，告别系统默认字体发虚。
- **苹果石墨灰 / 钛灰极简配色**：支持一键切换浅色/深色主题，并与 Windows 11 原生标题栏实时同步变色。
- **Gemini + ChatGPT 单后端二合一**：只需运行 1 个本地服务与 1 条 Tailscale Funnel 通道，Gemini 与 ChatGPT 网页端共用同一个 MCP 地址与授权密码；服务端会自动识别客户端类型（ChatGPT 自动开启本地图片预览，Gemini 自动隐藏不兼容资源）。
- **Windows 11 原生窗口与资源管理器选框**：支持自适应屏幕比例居中打开、四边八角自由拉伸、原生大圆角、柔和阴影、Snap 贴靠分屏，以及现代 Windows 文件资源管理器风格的「选择文件夹」弹窗。
- **启动自动唤醒 Tailscale（不动你的任何 Tailscale 配置）**：打开 `BridgeClient.exe` 或点击「启动本地桥」时，若检测到本机已安装 Tailscale 且未运行，会在后台静默拉起 Tailscale 客户端，**无需每次手动先开 Tailscale**，也不会修改你的任何 Tailscale 账号、路由或 Funnel 配置。

---

## 二、为什么强烈推荐只用 Tailscale Funnel？

网页端 Gemini 连接本机 MCP 服务需要一个公网可访问的 **HTTPS 地址**。强烈建议直接用 **Tailscale Funnel**，不建议折腾临时通道：

- **地址永久固定**：分配专属 `https://<你的设备名>.<tailnet>.ts.net` 域名，重启电脑或重启本地桥后地址不变，不用反复去 Gemini 网页端修改配置。
- **零域名、零服务器成本**：免费个人账号即可开通，自带自动续期 HTTPS 证书。
- **随工作台自动唤醒**：本客户端启动时会自动拉起 Tailscale，平时不用管它。

---

## 三、从零到跑通：完整安装与配置手册

### 第 1 步：一键安装 Tailscale 并登录

打开 Windows PowerShell，直接运行以下一键安装命令：

```powershell
winget install -e --id Tailscale.Tailscale --accept-package-agreements --accept-source-agreements
```

> 如果本机没有 `winget`，可直接前往 [Tailscale 官网下载 Windows 安装包](https://tailscale.com/download/windows) 双击安装。

安装完成后：
1. 在开始菜单打开 **Tailscale**（右下角任务栏托盘会出现 Tailscale 图标）；
2. 点击托盘图标 → **Log in**，在浏览器中用 Google / GitHub / Microsoft 账号登录即可。

### 第 2 步：在 Tailscale 后台开启 HTTPS 与 Funnel（只需做一次）

1. 打开 [Tailscale 管理控制台 → DNS 页面](https://login.tailscale.com/admin/dns)；
2. 确认 **MagicDNS** 已开启；
3. 下滑找到 **HTTPS Certificates**，点击 **Enable HTTPS**；
4. 如果首次开启 Funnel 提示需要授权，点击浏览器给出的确认链接点一下 **Enable Funnel** 即可（全程只需 10 秒）。

### 第 3 步：一键开启本地桥端口的固定 HTTPS 转发

Gemini Local Bridge 默认本地服务端口为 **`3135`**。在 PowerShell 中执行以下**一条命令**即可将本地 `3135` 端口映射到固定公网 HTTPS（推荐使用 `8443` 端口，避免与本机其他 443 服务冲突）：

```powershell
tailscale funnel --bg --https=8443 3135
```

执行完成后，运行下面命令查看你的专属固定 HTTPS 地址：

```powershell
tailscale funnel status
```

你会看到类似输出：

```text
https://your-device.tailxxxx.ts.net:8443 (Funnel on)
|-- / proxy http://127.0.0.1:3135
```

记住这个 `https://your-device.tailxxxx.ts.net:8443`，这就是你的永久固定地址。

> 提示：`--bg` 参数会让该转发规则持久化保存，以后重启电脑后只要 Tailscale 启动就会自动生效，**不需要再次执行**。

### 第 4 步：直接下载预编译桌面版（推荐）或从源码构建

#### 方式 1：直接下载现成 `.exe` 运行包（最省事，免编译）

前往本仓库的 **[GitHub Releases 页面](https://github.com/hmm956412886-dotcom/mcp-workspace-console/releases/latest)**，下载 `LocalBridge-BoardUI-v1.0.2-win-x64.zip` 并解压到任意英文路径（例如 `D:\Apps\LocalBridge`），直接双击 **`BridgeClient.exe`** 即可启动。

#### 方式 2：自己从源码构建（需 Node.js 20+ 与上游运行包）

```powershell
# 1. 安装前端依赖
cd bridge-workbench/app
npm install

# 2. 返回 bridge-workbench 目录一键编译桌面客户端
cd ..
.\build-boardui.ps1 `
  -Source '你的路径\gemini-local-bridge-main' `
  -RuntimeZip '你的路径\gemini-local-bridge-1.0.2-win-x64-runtime.zip' `
  -Output '你的路径\gemini-workbench-boardui'
```

> `build-boardui.ps1` 支持安全增量更新：如果输出目录已存在，只会替换 `BridgeClient.exe`，不会覆盖你的 `.state`、`.venv`、`node_modules` 和 `workspaces`。

#### 启动与初始化

1. 双击输出目录中的 **`BridgeClient.exe`**；
2. 首次使用时，点击左下角 **「环境体检与诊断」**，按界面提示检查并补齐运行组件；
3. 进入左侧 **「安全与工作区」**：
   - 选择 **工作区模式**（推荐）并指定你的主工作区目录；
   - 按需添加「额外允许目录」和开启「允许执行终端命令」开关；
   - 点击底部浮动条中的 **「保存设置」**。

### 第 5 步：在工作台中绑定你的 Tailscale 地址并接入 Gemini 网页端

1. 切到左侧 **「连接网页 AI」**：
   - **Step 1**：通道模式选择 **「使用固定 HTTPS 域名」**，填入第 3 步拿到的 `https://your-device.tailxxxx.ts.net:8443`，点击 **「应用接入方式」**；
   - **Step 2**：点击复制 **MCP 接入地址**（形如 `https://your-device.tailxxxx.ts.net:8443/mcp`）和 **Owner 授权密码**；
2. 打开网页端 Gemini，在 MCP / 扩展连接设置中添加该 MCP 地址，按 OAuth 授权页提示输入 Owner 授权密码完成绑定；
3. 回到工作台 **Step 3**：点击 **「复制首测指令」** 发送给 Gemini，同时点 **「开始验证连通性」**，看到绿色 **「已连通」** 即大功告成！

---

## 四、日常使用小贴士 & 常见排错

- **日常启动**：平时不需要先手动开 Tailscale，直接双击桌面的 **Gemini Local Bridge** 快捷方式，软件会在后台自动唤醒 Tailscale 并恢复连接。
- **如果提示「公网检测失败」或网页端连不上**：
  1. 在 PowerShell 运行 `tailscale status`，确认没有掉登录；
  2. 运行 `tailscale funnel status`，确认 `8443 -> http://127.0.0.1:3135` 处于 `Funnel on` 状态；
  3. 确认工作台顶部状态为 **运行中**（未开启「紧急暂停」）。
- **隐私与安全**：切勿将运行目录中的 `.state/`、`oauth-store.json`、`owner-password.txt` 或 `native-client.key` 上传到任何公开代码仓库。
