param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$RuntimeZip,
    [Parameter(Mandatory)][string]$Output,
    [string]$Python = 'python'
)

$ErrorActionPreference = 'Stop'
$sourceDir = (Resolve-Path -LiteralPath $Source).Path
$runtimeFile = (Resolve-Path -LiteralPath $RuntimeZip).Path
$outputDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$spec = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'upstream.json') -Raw | ConvertFrom-Json
if ((Get-FileHash -LiteralPath $runtimeFile).Hash -ne $spec.runtimeSha256) {
    throw 'Unexpected release ZIP. Check upstream.json before changing the pinned release.'
}
foreach ($inputFile in $spec.inputs.PSObject.Properties) {
    $path = Join-Path $sourceDir $inputFile.Name
    if ((Get-FileHash -LiteralPath $path).Hash -ne $inputFile.Value) {
        throw "Upstream input changed: $($inputFile.Name). Review the UI contract before updating upstream.json."
    }
}
if (Test-Path -LiteralPath $outputDir) { throw "Choose a new output directory: $outputDir" }
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework C# compiler was not found.' }
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("bridge-board-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $scratch

try {
    $runtime = Join-Path $scratch 'runtime'
    Expand-Archive -LiteralPath $runtimeFile -DestinationPath $runtime
    $basePage = Join-Path $scratch 'original.html'
    $page = Join-Path $scratch 'Workbench.html'
    & $Python (Join-Path $sourceDir 'client/prepare-workbench.py') $basePage
    if ($LASTEXITCODE -ne 0) { throw 'The upstream workbench generator failed.' }
    & node (Join-Path $PSScriptRoot 'inject.mjs') $basePage $page
    if ($LASTEXITCODE -ne 0) { throw 'The workbench UI contract check failed.' }

    $entry = Join-Path $runtime 'BridgeClient.exe'
    $client = Join-Path $sourceDir 'client'
    $refs = @('System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Net.Http.dll', 'System.Web.Extensions.dll')
    $refs += Join-Path $runtime 'Microsoft.Web.WebView2.Core.dll'
    $refs += Join-Path $runtime 'Microsoft.Web.WebView2.WinForms.dll'
    $args = @('/nologo', '/target:winexe', '/platform:x64', '/define:GEMINI_FREE',
        "/out:$entry", "/resource:$page,Workbench.html", "/win32icon:$(Join-Path $client 'bridge.ico')")
    $args += $refs | ForEach-Object { "/reference:$_" }
    $args += @('DesktopWorkbench.cs', 'DesktopSetup.cs', 'RouteCheck.cs') | ForEach-Object { Join-Path $client $_ }
    & $compiler @args
    if ($LASTEXITCODE -ne 0) { throw 'The original desktop host did not compile with the new UI.' }
    Move-Item -LiteralPath $runtime -Destination $outputDir
    Get-Item -LiteralPath (Join-Path $outputDir 'BridgeClient.exe')
} finally {
    # The directory has a unique name under the system temp directory and was created above.
    $tempPrefix = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
    if ([IO.Path]::GetFullPath($scratch).StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $scratch -Recurse -Force
    }
}
