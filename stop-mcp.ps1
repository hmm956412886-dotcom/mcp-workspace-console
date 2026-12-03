$ErrorActionPreference = "SilentlyContinue"
$procs = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -match '^cloudflared' -or ($_.CommandLine -and $_.CommandLine -match 'serve-workspace\.py')
}
if (-not $procs) {
    Write-Host "No MCP server or cloudflared processes are currently running." -ForegroundColor Yellow
} else {
    foreach ($p in $procs) {
        Write-Host "Stopping $($p.Name) (PID $($p.ProcessId))..." -ForegroundColor Cyan
        Stop-Process -Id $p.ProcessId -Force
    }
    Write-Host "All MCP background services stopped." -ForegroundColor Green
}
