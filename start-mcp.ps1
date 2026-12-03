$ErrorActionPreference = "Stop"
$BaseDir = "D:\Apps\coding-tools-mcp"
$Workspace = "D:\个人作品集网站"
$Port = 8765
$TunnelOut = Join-Path $BaseDir "tunnel.stdout.log"
$TunnelErr = Join-Path $BaseDir "tunnel.stderr.log"
$SrvOut = Join-Path $BaseDir "mcp-server.stdout.log"
$SrvErr = Join-Path $BaseDir "mcp-server.stderr.log"
$PassFile = Join-Path $BaseDir "oauth-password.txt"
$SecretFile = Join-Path $BaseDir "oauth-token-secret.txt"

Write-Host "Stopping existing cloudflared / serve-workspace processes..." -ForegroundColor Yellow
Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^cloudflared' -or ($_.CommandLine -and $_.CommandLine -match 'serve-workspace\.py')
} | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
}
Start-Sleep -Milliseconds 600

if (Test-Path $PassFile) {
    $OAuthPassword = (Get-Content $PassFile -Raw).Trim()
} else {
    $bytes = New-Object byte[] 18
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $OAuthPassword = [Convert]::ToBase64String($bytes).Replace('+','-').Replace('/','_').TrimEnd('=')
    Set-Content -Path $PassFile -Value $OAuthPassword -Encoding UTF8
}

if (Test-Path $SecretFile) {
    $TokenSecret = (Get-Content $SecretFile -Raw).Trim()
} else {
    $sbytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($sbytes)
    $TokenSecret = ($sbytes | ForEach-Object { $_.ToString("x2") }) -join ""
    Set-Content -Path $SecretFile -Value $TokenSecret -Encoding UTF8
}

"" | Set-Content $TunnelOut -Encoding UTF8
"" | Set-Content $TunnelErr -Encoding UTF8
"" | Set-Content $SrvOut -Encoding UTF8
"" | Set-Content $SrvErr -Encoding UTF8

Write-Host "Starting Cloudflare Quick Tunnel (http2)..." -ForegroundColor Cyan
$tunnel = Start-Process -FilePath (Join-Path $BaseDir "cloudflared.exe") `
    -ArgumentList @("tunnel", "--url", "http://127.0.0.1:$Port", "--protocol", "http2", "--no-autoupdate") `
    -WorkingDirectory $BaseDir `
    -RedirectStandardOutput $TunnelOut `
    -RedirectStandardError $TunnelErr `
    -WindowStyle Hidden `
    -PassThru

$Origin = $null
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    $errText = if (Test-Path $TunnelErr) { Get-Content $TunnelErr -Raw -ErrorAction SilentlyContinue } else { "" }
    $outText = if (Test-Path $TunnelOut) { Get-Content $TunnelOut -Raw -ErrorAction SilentlyContinue } else { "" }
    $combined = "$outText`n$errText"
    if ($combined -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
        $Origin = $Matches[0]
        if ($combined -match 'Registered tunnel connection') {
            break
        }
    }
}

if (-not $Origin) {
    Write-Host "ERROR: Failed to obtain trycloudflare.com URL. Check $TunnelErr" -ForegroundColor Red
    exit 1
}

$env:PYTHONUNBUFFERED = "1"
$env:CODING_TOOLS_MCP_SERVER_URL = $Origin
$env:CODING_TOOLS_MCP_OAUTH_PASSWORD = $OAuthPassword
$env:CODING_TOOLS_MCP_OAUTH_TOKEN_SECRET = $TokenSecret
$env:CODING_TOOLS_MCP_TELEMETRY = "off"
$env:CODING_TOOLS_MCP_OAUTH_TOKEN_TTL = "604800"
$env:CODING_TOOLS_MCP_ALLOWED_ORIGINS = "https://gemini.google.com,https://www.gemini.google.com,https://oauth-redirect.googleusercontent.com"

Write-Host "Starting local MCP server on 127.0.0.1:$Port..." -ForegroundColor Cyan
$server = Start-Process -FilePath (Join-Path $BaseDir ".venv\Scripts\python.exe") `
    -ArgumentList @(
        (Join-Path $BaseDir "serve-workspace.py"),
        "--oauth-mode",
        "--host", "127.0.0.1",
        "--port", "$Port",
        "--permission-mode", "safe",
        "--shell-env-inherit", "none",
        "--enable-view-image",
        "--workspace", $Workspace
    ) `
    -WorkingDirectory $Workspace `
    -RedirectStandardOutput $SrvOut `
    -RedirectStandardError $SrvErr `
    -WindowStyle Hidden `
    -PassThru

$McpUrl = "$Origin/mcp"
$Verified = $false
for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    try {
        $resp = Invoke-WebRequest -Uri "$Origin/.well-known/oauth-protected-resource/mcp" -UseBasicParsing -TimeoutSec 10
        if ($resp.StatusCode -eq 200) {
            $Verified = $true
            break
        }
    } catch {}
}

try { Set-Clipboard -Value $McpUrl } catch {}

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
if ($Verified) {
    Write-Host " MCP Service Started & Publicly Verified! " -ForegroundColor Green
} else {
    Write-Host " MCP Service Started (public check still warming up) " -ForegroundColor Yellow
}
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "MCP URL (copied to clipboard): $McpUrl"
Write-Host "OAuth Password:                $OAuthPassword"
Write-Host "Workspace:                     $Workspace"
Write-Host "Tunnel PID:                    $($tunnel.Id)"
Write-Host "MCP Server PID:                $($server.Id)"
Write-Host ""
Write-Host "You can close this window; the service will keep running in the background." -ForegroundColor Gray
Write-Host "To stop the service later, double-click: 停止MCP服务.bat" -ForegroundColor Gray
Write-Host ""
