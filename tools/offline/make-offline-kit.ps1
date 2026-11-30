<#
  Makes the offline kit: everything a PC without internet needs to develop, test and build Sales Manager, and to
  issue licence keys. See docs/guides/offline-guide.md.

    powershell -NoProfile -ExecutionPolicy Bypass -File tools\offline\make-offline-kit.ps1 [-Out <folder>]

  Run it on the PC where the project works (npm test passes, npm run package has run once). The kit:

    READ ME FIRST.txt      the offline guide
    Set up this PC.cmd     runs setup-build-pc.ps1 on the PC without internet
    setup-build-pc.ps1
    1-project.zip          the repository with its history (.git) and WinSW; no node_modules, data or build output
    2-SMKeygen.zip         the vendor key folder: Documents\SMKeygen when it exists, else the repository's mock pair
    3-node_modules.zip     node_modules and tools\package\node_modules, without npm's links to the workspaces
    4-tools.zip            the portable Node 18, Inno Setup 6 and pkg's Node 18 base, as they sit in %USERPROFILE%
    kit-contents.txt       what was packed, from which commit, and each zip's SHA-256
#>
param(
  [string]$Out = (Join-Path $HOME 'Documents\SalesManager-offline-kit')
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$name = Split-Path $repo -Leaf
$parent = Split-Path $repo -Parent
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'

function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Need($path, $what) { if (-not (Test-Path -LiteralPath $path)) { throw "$what is missing: $path" } }

function Zip($zip, $from, [string[]]$entries, [string[]]$exclude = @(), [string]$list) {
  $arguments = @('-a', '-c', '-f', $zip)
  foreach ($pattern in $exclude) { $arguments += @('--exclude', $pattern) }
  $arguments += @('-C', $from)
  if ($list) { $arguments += @('-T', $list) } else { $arguments += $entries }
  & $tar @arguments
  if ($LASTEXITCODE -ne 0) { throw "tar failed making $zip (exit code $LASTEXITCODE)." }
  '{0,-20} {1,8:N0} MB' -f (Split-Path $zip -Leaf), ((Get-Item -LiteralPath $zip).Length / 1MB)
}

# ---- What must be there ----
Step 'Checking the project and the tools'
Need $tar "Windows' tar.exe"
$nodeVersion = (Get-Content -LiteralPath (Join-Path $repo '.nvmrc') -Raw).Trim()
$nodeFolder = "node-v$nodeVersion-win-x64"
$fetchVersion = (Get-Content -LiteralPath (Join-Path $repo 'node_modules\@yao-pkg\pkg-fetch\package.json') -Raw | ConvertFrom-Json).version
$cacheFolder = 'v' + ($fetchVersion.Split('.')[0..1] -join '.')
$pkgBase = ".pkg-cache\$cacheFolder\fetched-v$nodeVersion-win-x64"
Need (Join-Path $HOME "tools\$nodeFolder\node.exe") "The portable Node $nodeVersion"
Need (Join-Path $HOME 'tools\InnoSetup6\ISCC.exe') 'Inno Setup 6'
Need (Join-Path $HOME $pkgBase) "pkg's Node $nodeVersion base (run npm run package once)"
Need (Join-Path $repo 'tools\package\vendor\WinSW-x64.exe') 'WinSW (see tools/package/README.md)'
Need (Join-Path $repo 'node_modules\better-sqlite3\build\Release\better_sqlite3.node') 'node_modules (run npm install)'
Need (Join-Path $repo 'tools\package\node_modules') 'tools\package\node_modules (run npm install)'
$commit = (& git -C $repo rev-parse --short HEAD).Trim()
$changes = @(& git -C $repo status --porcelain).Count
"Project: $repo, commit $commit" + $(if ($changes) { ", with $changes uncommitted change(s), which are packed too" } else { '' })

New-Item -ItemType Directory -Force -Path $Out | Out-Null
$kitFiles = '1-project.zip', '2-SMKeygen.zip', '3-node_modules.zip', '4-tools.zip', 'kit-contents.txt',
  'READ ME FIRST.txt', 'Set up this PC.cmd', 'setup-build-pc.ps1'
foreach ($file in $kitFiles) { Remove-Item -LiteralPath (Join-Path $Out $file) -Force -ErrorAction SilentlyContinue }

# ---- 1. The project: what git tracks, new files it doesn't ignore, the history and WinSW ----
Step 'Packing the project'
$files = @(& git -C $repo -c core.quotepath=off ls-files --cached --others --exclude-standard) |
  Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $repo $_) -PathType Leaf) }
$entries = @($files | ForEach-Object { "$name/$_" }) + @("$name/.git", "$name/tools/package/vendor/WinSW-x64.exe")
$list = Join-Path $env:TEMP "sm-kit-files-$PID.txt"
[IO.File]::WriteAllLines($list, [string[]]$entries)
try { Zip (Join-Path $Out '1-project.zip') $parent -list $list } finally { Remove-Item -LiteralPath $list -Force }

# ---- 2. The vendor key folder ----
Step 'Packing the vendor key folder'
$realKeys = Join-Path $HOME 'Documents\SMKeygen'
if (Test-Path -LiteralPath (Join-Path $realKeys 'vendor_public_key.txt')) {
  $keygen = "the REAL vendor key pair from $realKeys"
  Zip (Join-Path $Out '2-SMKeygen.zip') (Split-Path $realKeys -Parent) @('SMKeygen')
}
else {
  $keygen = "the repository's MOCK key pair (no real pair in $realKeys yet)"
  Zip (Join-Path $Out '2-SMKeygen.zip') $repo @('SMKeygen')
}
"It holds $keygen."

# ---- 3. node_modules, without npm's links to the workspaces (they hold this PC's paths; setup remakes them) ----
Step 'Packing node_modules (a few minutes)'
Zip (Join-Path $Out '3-node_modules.zip') $repo @('node_modules', 'tools/package/node_modules') @('node_modules/@sm', 'node_modules/.vite', 'node_modules/.vite-temp')

# ---- 4. The tools, laid out as in %USERPROFILE% ----
Step 'Packing Node, Inno Setup and the pkg base'
Zip (Join-Path $Out '4-tools.zip') $HOME @("tools/$nodeFolder", 'tools/InnoSetup6', ($pkgBase -replace '\\', '/'))

# ---- The guide, the setup script and the list ----
Step 'Adding the guide and the setup script'
Copy-Item -LiteralPath (Join-Path $repo 'docs\guides\offline-guide.md') -Destination (Join-Path $Out 'READ ME FIRST.txt')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Set up this PC.cmd') -Destination $Out
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'setup-build-pc.ps1') -Destination $Out

$lines = @(
  'Sales Manager offline kit',
  "Made:        $(Get-Date -Format 'yyyy-MM-dd HH:mm')",
  ("Project:     commit $commit" + $(if ($changes) { " plus $changes uncommitted change(s)" } else { '' })),
  "Node:        $nodeVersion (portable), pkg base $pkgBase",
  "SMKeygen:    $keygen",
  '',
  'SHA-256 of each zip (setup-build-pc.ps1 checks them):'
)
foreach ($zip in '1-project.zip', '2-SMKeygen.zip', '3-node_modules.zip', '4-tools.zip') {
  $lines += '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $Out $zip)).Hash, $zip
}
[IO.File]::WriteAllLines((Join-Path $Out 'kit-contents.txt'), [string[]]$lines)

Step 'Done'
$total = (Get-ChildItem -LiteralPath $Out -File | Measure-Object -Sum Length).Sum / 1MB
"The kit is in $Out ({0:N0} MB). Copy the whole folder to a USB drive." -f $total
