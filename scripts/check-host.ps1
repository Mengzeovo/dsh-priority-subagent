param(
  [string]$Install = $env:DSH_INSTALL_DIR,
  [string]$PackageRoot = ''
)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($Install)) {
  throw 'Pass -Install <DSH Desktop directory> or set DSH_INSTALL_DIR before running host verification.'
}
$env:ELECTRON_RUN_AS_NODE = '1'
$env:ROUTE_TEST_ROOT = (Resolve-Path -LiteralPath $Install).Path
$out = & (Join-Path $env:ROUTE_TEST_ROOT 'DeepSeek Harness.exe') --expose-internals (Join-Path $PSScriptRoot '../integration/verify-host.mjs') $PackageRoot | ForEach-Object { $_ }
$out | Write-Output
if ($LASTEXITCODE -ne 0 -or $out -notcontains 'HOST-CHECK-PASS') { throw 'Host verification did not complete' }
