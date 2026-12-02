# 只打 arm64-v8a 的快速测试包（默认行为）
# 全量三 ABI + universal 请用：npm run apk:all
# 备注：build-apk.ps1 的 Abi 默认值本来就是 arm64-v8a，此脚本只是给「只打 arm64」一个显式入口。
param(
  [switch]$NoCopy,
  [switch]$WithLint
)

$ErrorActionPreference = 'Stop'

$forward = @{'Abi' = 'arm64-v8a'}
if ($NoCopy) { $forward['NoCopy'] = $true }
if ($WithLint) { $forward['WithLint'] = $true }

& "$PSScriptRoot\build-apk.ps1" @forward
exit $LASTEXITCODE
