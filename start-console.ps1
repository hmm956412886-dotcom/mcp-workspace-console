$ErrorActionPreference = "Stop"
$BaseDir = $PSScriptRoot
$Port = 8760
$Py = Join-Path $BaseDir ".venv\Scripts\python.exe"
$Script = Join-Path $BaseDir "console_server.py"
$LogOut = Join-Path $BaseDir "console.stdout.log"
$LogErr = Join-Path $BaseDir "console.stderr.log"

function Test-PortOpen($p) {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $ar = $c.BeginConnect("127.0.0.1", $p, $null, $null)
        $ok = $ar.AsyncWaitHandle.WaitOne(300, $false)
        if ($ok -and $c.Connected) { $c.Close(); return $true }
        $c.Close()
    } catch {}
    return $false
}

if (-not (Test-PortOpen $Port)) {
    Start-Process -FilePath $Py -ArgumentList @($Script) -WorkingDirectory $BaseDir -WindowStyle Hidden -RedirectStandardOutput $LogOut -RedirectStandardError $LogErr | Out-Null
    for ($i = 0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 250
        if (Test-PortOpen $Port) { break }
    }
}

Start-Process "http://127.0.0.1:$Port"
