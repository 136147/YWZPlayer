# YWZPlayer 本地 APK 打包脚本（RN 0.85 / Gradle 8.14.1 / Windows）
#
# 为什么不用 ./gradlew：wrapper 会按 distributionUrl 重新下载 gradle-8.14.1-all.zip，
# 国内网络下 Java 端 TLS 校验失败（PKIX path building failed），每次新环境都打包失败。
# 本脚本直接复用本机已解压的 Gradle（GRADLE_USER_HOME\wrapper\dists\...），全程 --offline。
#
# 用法：
#   npm run apk                 # release，默认只编 arm64-v8a（真机主流架构，最快）
#   npm run apk:all             # release，三个 ABI + universal
#   npm run apk:debug           # debug 包
#   npm run apk -- -Abi arm64-v8a,armeabi-v7a   # 自定义 ABI 列表
#   npm run apk -- -WithLint    # 需要跑 lintVital 时（慢，默认跳过）
#   npm run apk -- -StopDaemon  # 构建后停掉 Gradle 守护进程（后台作业能正常结束）
#
# 也可直接：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-apk.ps1 -AllAbis
[CmdletBinding()]
param(
    # 目标 ABI，逗号分隔。默认 arm64-v8a（绝大多数真机）；-AllAbis 时忽略此参数。
    [string]$Abi = 'arm64-v8a',
    # 编译三个 ABI（armeabi-v7a / arm64-v8a / x86_64）并生成 universal 包
    [switch]$AllAbis,
    # 打 debug 包（assembleDebug）；不能叫 -Debug，会与 CmdletBinding 公共参数冲突
    [switch]$DebugBuild,
    # 运行 lintVital（默认跳过，显著节省时间；发版前可单独跑一次）
    [switch]$WithLint,
    # 不把产物拷贝到仓库根目录
    [switch]$NoCopy,
    # 生成 Gradle 性能报告（android/build/reports/profile）
    [switch]$Profile,
    # 不自动 bump 版本（release 打包默认在构建前把版本 +1；末位 0~999 三位数，满 999 进位）
    [switch]$NoBump,
    # 构建结束后执行 gradle --stop：自动化/后台作业时，常驻守护进程会让外部一直等不到"结束"
    [switch]$StopDaemon
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$androidDir = Join-Path $root 'android'
if (-not (Test-Path (Join-Path $androidDir 'gradlew.bat'))) {
    throw "不是 RN 项目根目录（找不到 android/gradlew.bat）：$androidDir"
}

# 0) release 包在构建前自动 bump 版本（debug 包不动版本）
#    规则见 scripts/bump-version.mjs：末位/中间位 0~999，满 999 进位；versionCode 每次 +1。
if (-not $DebugBuild -and -not $NoBump) {
    & node (Join-Path $root 'scripts\bump-version.mjs')
    if ($LASTEXITCODE -ne 0) { throw '版本号 bump 失败' }
}

# 1) 定位本地 Gradle：YWZP_GRADLE > GRADLE_USER_HOME 里已解压的 dists > PATH
function Find-Gradle {
    if ($env:YWZP_GRADLE) {
        if (Test-Path $env:YWZP_GRADLE) { return $env:YWZP_GRADLE }
        throw "环境变量 YWZP_GRADLE 指向的路径不存在：$($env:YWZP_GRADLE)"
    }

    $distRoots = @()
    if ($env:GRADLE_USER_HOME) { $distRoots += (Join-Path $env:GRADLE_USER_HOME 'wrapper\dists') }
    if ($env:USERPROFILE) { $distRoots += (Join-Path $env:USERPROFILE '.gradle\wrapper\dists') }

    $candidates = @()
    foreach ($distRoot in $distRoots) {
        if (-not (Test-Path $distRoot)) { continue }
        # 目录结构：dists\gradle-<ver>-all\<hash>\gradle-<ver>\bin\gradle.bat（共三层）
        foreach ($distName in Get-ChildItem $distRoot -Directory -ErrorAction SilentlyContinue) {
            foreach ($hashDir in Get-ChildItem $distName.FullName -Directory -ErrorAction SilentlyContinue) {
                foreach ($g in Get-ChildItem $hashDir.FullName -Directory -ErrorAction SilentlyContinue) {
                    if ($g.Name -notmatch '^gradle-(\d+(?:\.\d+)*)$') { continue }
                    $bat = Join-Path $g.FullName 'bin\gradle.bat'
                    if (Test-Path $bat) {
                        $candidates += [pscustomobject]@{ Path = $bat; Version = [version]$Matches[1] }
                    }
                }
            }
        }
    }
    if ($candidates.Count -gt 0) {
        # 优先 8.14.1（与项目缓存/模板对齐，已实测可用）；没有则取最高版本
        $preferred = $candidates | Where-Object { $_.Version -eq [version]'8.14.1' } | Select-Object -First 1
        if ($preferred) { return $preferred.Path }
        return ($candidates | Sort-Object -Property Version -Descending | Select-Object -First 1).Path
    }

    $cmd = Get-Command gradle.bat -ErrorAction SilentlyContinue
    if (-not $cmd) { $cmd = Get-Command gradle -ErrorAction SilentlyContinue }
    if ($cmd) {
        Write-Warning "dists 里没找到已解压的 Gradle，回退到 PATH：$($cmd.Source)"
        return $cmd.Source
    }

    throw '找不到本地 Gradle：请设置 YWZP_GRADLE 指向 gradle.bat，或把 Gradle 加入 PATH。'
}

$gradle = Find-Gradle
Write-Host "Gradle : $gradle" -ForegroundColor Cyan

# 2) 组装参数：离线 + 并行 + 构建缓存 + 按 ABI 裁剪 + 默认跳 lint
$task = if ($DebugBuild) { 'assembleDebug' } else { 'assembleRelease' }
$abiList = if ($AllAbis) { 'armeabi-v7a,arm64-v8a,x86_64' } else { $Abi }
$gradleArgs = @(
    $task,
    '--offline',
    '--console=plain',
    '--parallel',
    '--build-cache',
    '--no-scan',
    "-PreactNativeArchitectures=$abiList"
)
if (-not $AllAbis) {
    # 只产出指定 ABI 的 split 包：走 build.gradle 里的 ywzpAbi 属性，
    # 不用 AGP 的 -Pandroid.injected.* 参数——带 injected 参数的构建会被自动注入
    # android:testOnly="true"，小米/HyperOS 手机安装报「安装失败(-15)」。
    $gradleArgs += "-PywzpAbi=$abiList"
}
if (-not $WithLint) {
    # app 的 lintVital 会串起所有 library 的 lint analyze，是打包里最冤的耗时
    $gradleArgs += @('-x', 'lintVitalRelease')
}
if ($Profile) { $gradleArgs += '--profile' }

Write-Host "ABI    : $abiList" -ForegroundColor Cyan
Write-Host "Task   : $task" -ForegroundColor Cyan
Write-Host "Args   : $($gradleArgs -join ' ')" -ForegroundColor DarkGray

# 3) 执行构建（不联网；daemon + configuration cache 自动复用）
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$startTime = Get-Date
Push-Location $androidDir
try {
    & $gradle @gradleArgs
    $exit = $LASTEXITCODE
} finally {
    $sw.Stop()
    Pop-Location
    if ($StopDaemon) {
        # 守护进程不随构建退出，留在进程树里会让外部作业永远等不到结束
        & $gradle --stop | Out-Null
        Write-Host '已停止 Gradle 守护进程（-StopDaemon）' -ForegroundColor DarkGray
    }
}

if ($exit -ne 0) {
    throw "打包失败（Gradle exit $exit），耗时 $([math]::Round($sw.Elapsed.TotalMinutes, 1)) 分钟"
}
Write-Host ("构建成功，耗时 {0:mm\:ss}" -f $sw.Elapsed) -ForegroundColor Green

# 4) 读取版本号，把产物拷到仓库根目录（命名与历史发布包一致）
$gradleFile = Join-Path $androidDir 'app\build.gradle'
$version = 'unknown'
if (Test-Path $gradleFile) {
    $text = Get-Content $gradleFile -Raw
    if ($text -match 'versionName\s+"([^"]+)"') { $version = $Matches[1] }
}
$variant = if ($DebugBuild) { 'debug' } else { 'release' }
$outputsDir = Join-Path $androidDir "app\build\outputs\apk\$variant"
$intermediatesDir = Join-Path $androidDir "app\build\intermediates\apk\$variant"

# 注意：带 -Pandroid.injected.build.abi 的旧构建由 AGP 直接写 intermediates\apk\<variant>\；
# 现在单 ABI 走 -PywzpAbi（普通 split 构建），split 包写在 outputs\apk\<variant>\；
# 两个目录都可能残留上一版本/其它 ABI 的旧包（曾导致拷出去的 2.1.4 实际是 2.1.3）。
# 因此只取本次请求的 ABI，两处同名取较新的那个。
$targetApks = @()
if ($AllAbis) {
    # split 包（含 universal）写在 outputs
    $targetApks = @(Get-ChildItem $outputsDir -Filter "app-*-$variant.apk" -ErrorAction SilentlyContinue)
} else {
    foreach ($abiName in ($Abi -split ',')) {
        $abiName = $abiName.Trim()
        if (-not $abiName) { continue }
        $pick = @(
            (Join-Path $intermediatesDir "app-$abiName-$variant.apk"),
            (Join-Path $outputsDir "app-$abiName-$variant.apk")
        ) | Where-Object { Test-Path $_ } | ForEach-Object { Get-Item $_ } |
            Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if ($pick) { $targetApks += $pick }
    }
}
if ($targetApks.Count -eq 0) {
    throw "构建成功但没找到 APK：$intermediatesDir 或 $outputsDir"
}
$apks = @($targetApks | Sort-Object Name)

Write-Host ''
Write-Host '产物：' -ForegroundColor Cyan
$copied = @()
foreach ($apk in $apks) {
    $abi = if ($apk.BaseName -match "^app-(.+)-$variant$") { $Matches[1] } else { 'unknown' }
    $targetName = if ($DebugBuild) { "YWZPlayer-$version-$abi-debug.apk" } else { "YWZPlayer-$version-$abi.apk" }
    if (-not $NoCopy) {
        $target = Join-Path $root $targetName
        Copy-Item $apk.FullName $target -Force
        $copied += $target
    }
    Write-Host ("  {0,-34} {1,7:N2} MB  ->  {2}" -f $apk.Name, ($apk.Length / 1MB), $targetName)
    Write-Host ("    来源：{0}" -f $apk.FullName) -ForegroundColor DarkGray
}

if ($NoCopy) {
    Write-Host "（-NoCopy：产物留在 $outputsDir / $intermediatesDir）" -ForegroundColor DarkGray
} else {
    Write-Host ''
    Write-Host "已拷贝 $($copied.Count) 个包到仓库根目录。" -ForegroundColor Green
}