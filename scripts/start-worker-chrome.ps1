param(
    [int]$Port = 9222,
    [string]$ProfileDir = (Join-Path $env:LOCALAPPDATA "GeminiWorkerChrome"),
    [string]$ChromePath = "C:\Program Files\Google\Chrome\Application\chrome.exe"
)

$ErrorActionPreference = "Stop"

# 1. 硬阻斷：禁止指向日常主力瀏覽器 Profile
$resolvedProfile = [System.IO.Path]::GetFullPath($ProfileDir)
$normProfile = $resolvedProfile.Replace("/", "\").ToLowerInvariant()
if (-not $normProfile.EndsWith("\")) {
    $normProfile = $normProfile + "\"
}

$bannedPatterns = @(
    "\google\chrome\user data\",
    "\chromium\user data\",
    "\microsoft\edge\user data\",
    "\brave-browser\user data\"
)
foreach ($pat in $bannedPatterns) {
    if ($normProfile.Contains($pat)) {
        Write-Error "禁止使用日常瀏覽器 Profile：$resolvedProfile。請改用專屬隔離目錄（預設 $env:LOCALAPPDATA\GeminiWorkerChrome）。"
        exit 1
    }
}

$markerPath = Join-Path $resolvedProfile "worker-session.json"
$markerTag = "gemini-worker-isolated-v1"
$versionUrl = "http://127.0.0.1:$Port/json/version"

# 2. 檢查該埠號是否已有 Chrome 在監聽
$alreadyListening = $false
try {
    $existing = Invoke-RestMethod -Uri $versionUrl -TimeoutSec 2
    if ($null -ne $existing) {
        $alreadyListening = $true
    }
} catch {
    $alreadyListening = $false
}

if ($alreadyListening) {
    if (Test-Path $markerPath) {
        try {
            $m = Get-Content -Path $markerPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($m.marker -eq $markerTag -and [int]$m.port -eq $Port) {
                Write-Host "[gemini-cdp-chrome-mcp] 隔離 Chrome 已在 127.0.0.1:$Port 運行中（Profile：$resolvedProfile）。" -ForegroundColor Green
                exit 0
            }
        } catch {
            # fall through to warning
        }
    }
    Write-Error "127.0.0.1:$Port 已被其他未標記的瀏覽器或程序佔用，基於隔離原則拒絕掛載。請關閉該程序或改用其他 -Port。"
    exit 1
}

# 3. 確認 Chrome 執行檔存在
if (-not (Test-Path $ChromePath)) {
    Write-Error "找不到 Chrome 執行檔：$ChromePath。請以 -ChromePath 指定正確路徑。"
    exit 1
}

# 4. 建立隔離 Profile 目錄並寫入無 BOM UTF-8 標記檔
if (-not (Test-Path $resolvedProfile)) {
    New-Item -ItemType Directory -Path $resolvedProfile -Force | Out-Null
}

$markerObj = [ordered]@{
    port       = $Port
    profileDir = $resolvedProfile
    startedAt  = (Get-Date).ToUniversalTime().ToString("o")
    marker     = $markerTag
}
$markerJson = $markerObj | ConvertTo-Json -Depth 4
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($markerPath, $markerJson, $utf8NoBom)

# 5. 啟動僅綁定本機 127.0.0.1 的隔離 Chrome
$chromeArgs = @(
    "--remote-debugging-port=$Port",
    "--remote-debugging-address=127.0.0.1",
    "--user-data-dir=$resolvedProfile",
    "--no-first-run",
    "--no-default-browser-check",
    "https://gemini.google.com/app"
)

Start-Process -FilePath $ChromePath -ArgumentList $chromeArgs | Out-Null

# 6. 輪詢等待 CDP 就緒（最多 10 秒）
$ready = $false
$browserVer = ""
for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $ver = Invoke-RestMethod -Uri $versionUrl -TimeoutSec 2
        if ($null -ne $ver -and $ver.Browser) {
            $ready = $true
            $browserVer = $ver.Browser
            break
        }
    } catch {
        # keep polling
    }
}

if (-not $ready) {
    Write-Error "已啟動隔離 Chrome，但 10 秒內仍無法連上 $versionUrl。請確認沒有其他同 Profile 的 Chrome 視窗殘留。"
    exit 1
}

Write-Host "[gemini-cdp-chrome-mcp] 隔離 Chrome 已啟動並就緒！" -ForegroundColor Green
Write-Host "  Browser    : $browserVer"
Write-Host "  CDP        : http://127.0.0.1:$Port"
Write-Host "  ProfileDir : $resolvedProfile"
Write-Host "  首次使用請在跳出的視窗中手動登入 Google 帳號（僅需登入一次），登入完成後即可執行 node src/cli.ts health。"
exit 0
