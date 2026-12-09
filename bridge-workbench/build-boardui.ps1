param(
    [string]$Source = 'D:\Apps\forevercg-bridge-reference\gemini-local-bridge-main',
    [string]$RuntimeZip = 'D:\Apps\forevercg-bridge-reference\gemini-local-bridge-1.0.2-win-x64-runtime.zip',
    [string]$Output = 'D:\Apps\forevercg-bridge-reference\gemini-workbench-boardui'
)

$ErrorActionPreference = 'Stop'
$env:PSModulePath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules;$env:PSModulePath"
Import-Module Microsoft.PowerShell.Utility -Force
Import-Module Microsoft.PowerShell.Archive -Force

$appDir = Join-Path $PSScriptRoot 'app'
Push-Location $appDir
try {
    & .\node_modules\.bin\tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript check failed.' }
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Vite singlefile build failed.' }
} finally {
    Pop-Location
}

$page = Join-Path $appDir 'dist\index.html'
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("bridge-boardui-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null

try {
    $runtime = Join-Path $scratch 'runtime'
    Expand-Archive -LiteralPath $RuntimeZip -DestinationPath $runtime
    $entry = Join-Path $runtime 'BridgeClient.exe'
    $upstreamClient = Join-Path $Source 'client'
    $localDesktop = Join-Path $PSScriptRoot 'client\DesktopWorkbench.cs'

    $refs = @(
        'System.Drawing.dll',
        'System.Windows.Forms.dll',
        'System.Net.Http.dll',
        'System.Web.Extensions.dll',
        (Join-Path $runtime 'Microsoft.Web.WebView2.Core.dll'),
        (Join-Path $runtime 'Microsoft.Web.WebView2.WinForms.dll')
    )
    $args = @(
        '/nologo', '/target:winexe', '/platform:x64', '/define:GEMINI_FREE',
        "/out:$entry", "/resource:$page,Workbench.html",
        "/win32icon:$(Join-Path $PSScriptRoot 'client\bridge-v2.ico')",
        "/win32manifest:$(Join-Path $PSScriptRoot 'client\app.manifest')"
    )
    $args += $refs | ForEach-Object { "/reference:$_" }
    $args += @(
        $localDesktop,
        (Join-Path $PSScriptRoot 'client\NativeFolderPicker.cs'),
        (Join-Path $PSScriptRoot 'client\ProjectInspector.cs'),
        (Join-Path $upstreamClient 'DesktopSetup.cs'),
        (Join-Path $upstreamClient 'RouteCheck.cs')
    )
    & $compiler @args
    if ($LASTEXITCODE -ne 0) { throw 'C# compilation failed.' }

    if (Test-Path -LiteralPath $Output) {
        # Safe in-place update: preserve .state, node_modules, .venv, and workspaces
        Copy-Item -LiteralPath $entry -Destination (Join-Path $Output 'BridgeClient.exe') -Force
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'client\bridge-v2.ico') -Destination (Join-Path $Output 'bridge-v2.ico') -Force
    } else {
        Move-Item -LiteralPath $runtime -Destination $Output
    }
    # Deploy unified Gemini + ChatGPT single-backend files
    $unifiedSrc = Join-Path $PSScriptRoot 'server-unified'
    if (Test-Path -LiteralPath $unifiedSrc) {
        Copy-Item -Path (Join-Path $unifiedSrc '*') -Destination (Join-Path $Output 'src') -Force -Recurse
    }
    Get-Item -LiteralPath (Join-Path $Output 'BridgeClient.exe') | Select-Object FullName, Length, LastWriteTime
} finally {
    if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Recurse -Force }
}
