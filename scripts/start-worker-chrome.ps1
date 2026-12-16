param(
    [int]$Port = 0,
    [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA "GeminiWorkerChrome"),
    [string]$ChromePath = ""
)

$ErrorActionPreference = "Stop"

# 1. 硬阻斷：禁止指向日常主力瀏覽器或桌面版 Gemini Profile
$resolvedProfile = [System.IO.Path]::GetFullPath($ProfileDir)
$normProfile = $resolvedProfile.Replace("/", "\").ToLowerInvariant()
if (-not $normProfile.EndsWith("\")) {
    $normProfile = $normProfile + "\"
}

$bannedPatterns = @(
    "\google\chrome\user data\",
    "\chromium\user data\",
    "\microsoft\edge\user data\",
    "\brave-browser\user data\",
    "\appdata\roaming\gemini\",
    "\appdata\local\google\gemini\"
)
foreach ($pat in $bannedPatterns) {
    if ($normProfile.Contains($pat)) {
        Write-Error "禁止使用日常瀏覽器或桌面版 Gemini Profile：$resolvedProfile。請改用專屬隔離目錄（預設 $env:LOCALAPPDATA\GeminiWorkerChrome）。"
        exit 1
    }
}

# 2. 委派至 Node 單一真理來源 launcher（--remote-debugging-port=0 臨時埠 + DevToolsActivePort GUID 綁定 + 反遮蔽旗標）
$repoRoot = Split-Path -Parent $PSScriptRoot
$cliPath = Join-Path $repoRoot "src\cli.ts"

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $nodeCmd) {
    Write-Error "找不到 Node.js（需要 Node >= 24）。"
    exit 1
}

$cliArgs = @($cliPath, "launch", "--port", "$Port", "--profile-dir", $resolvedProfile)
if (-not [string]::IsNullOrWhiteSpace($ChromePath)) {
    $cliArgs += @("--chrome-path", $ChromePath)
}

& $nodeCmd.Source @cliArgs
exit $LASTEXITCODE
