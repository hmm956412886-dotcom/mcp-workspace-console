# Gemini Local Bridge 工作台界面

原版工作台是控制台与安装页的功能来源。这里在原版 HTML 上叠加样式和导航，移动现有控件，不复制它们的事件处理或 API。原版免费版隐藏的功能仍然隐藏。Windows 外壳使用上游 C# 源码重新编译，只替换内嵌的 `Workbench.html`；运行包内其他文件原样保留。

使用现有 Windows .NET Framework、Node 和 Python。解压 `upstream.json` 指定的 Gemini 源码提交，下载对应的官方 Windows 运行包，再执行：

```powershell
.\bridge-workbench\build.ps1 `
  -Source 'D:\Apps\forevercg-bridge-reference\gemini-local-bridge-main' `
  -RuntimeZip 'D:\Apps\forevercg-bridge-reference\gemini-local-bridge-1.0.2-win-x64-runtime.zip' `
  -Output 'D:\Apps\forevercg-bridge-reference\gemini-workbench-board' `
  -Python (uv python find 3.13)
```

打开输出目录的 `BridgeClient.exe`。首次试用只需看界面，不必安装桥依赖、启动服务或连接账号。每次构建使用新目录，避免覆盖正常使用的实例。

更新上游时，先对照 GitHub 发布页校验运行包，再比较新版的 `src/console.html` 和 `client/prepare-workbench.py`。在 `upstream.json` 更新版本、提交和校验值。遇到 DOM 锚点变动，只需调整 `layout.js`；遇到上游打包方式变动，再调整 `build.ps1`。构建会拒绝未经确认的输入和缺失的锚点。

新版先在独立目录验证：能打开 Windows 窗口，活动、连接、权限和安装四页都可达；切页保留未保存输入；服务、HTTPS 模式、权限确认、安装体检和诊断仍由原版处理。确认后再决定是否迁移旧实例的配置；不自动复制授权文件或开启隧道。原版 MIT 许可及 WebView2 通知完整随官方运行包保留。
