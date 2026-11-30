<#
  Sets up a PC without internet for Sales Manager development, from the offline kit ("READ ME FIRST.txt" in the kit,
  which is docs/guides/offline-guide.md). Start it with "Set up this PC.cmd" in the kit folder. It needs no
  administrator rights, and changes nothing outside the project folder and your own user profile.

  1. Checks the kit's zips against kit-contents.txt, so a bad copy from the USB drive shows up at once.
  2. Unpacks the project into <folder>\sales manager (C:\dev unless you choose another), and node_modules into it.
     If the project is already there, its files are kept as they are and only node_modules is put back.
  3. Remakes node_modules\@sm\*, npm's links to the project's own packages.
  4. Puts the portable Node 18 and Inno Setup 6 into %USERPROFILE%\tools, and pkg's Node 18 base into
     %USERPROFILE%\.pkg-cache. What is already there is kept.
  5. Puts the real vendor key folder into %USERPROFILE%\Documents\SMKeygen, if the kit has one and none is there.
  6. Puts Node 18 first in your PATH, and a "Sales Manager (dev)" shortcut on the desktop.
  7. Checks that Node 18 runs, that the SQLite module loads and that the project type-checks.
#>
param(
  [string]$Folder,
  # Where tools, .pkg-cache and Documents\SMKeygen go: your user folder. Another one is only for testing the kit.
  [string]$UserFolder = $HOME
)

$ErrorActionPreference = 'Stop'
$kit = $PSScriptRoot
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'

function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Note($text) { Write-Host "   $text" }
function Warn($text) { Write-Host "   NOTE: $text" -ForegroundColor Yellow }
function Fail($text) { Write-Host ''; Write-Host "STOPPED: $text" -ForegroundColor Red; exit 1 }
function Unzip($zip, $into) {
  & $tar -x -f (Join-Path $kit $zip) -C $into
  if ($LASTEXITCODE -ne 0) { Fail "Unpacking $zip into $into failed (tar exit code $LASTEXITCODE)." }
}
function Test-Link($path) {
  (Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)
}

try {
  Write-Host 'Sales Manager: setting up this PC for development, without internet.'

  # ---- 1. The kit ----
  Step 'Checking the kit'
  if (-not (Test-Path -LiteralPath $tar)) { Fail "Windows' tar.exe isn't on this PC ($tar). It comes with Windows 10 (1803) and later." }
  $contents = Join-Path $kit 'kit-contents.txt'
  if (-not (Test-Path -LiteralPath $contents)) { Fail "kit-contents.txt isn't next to this script. Run it from the kit folder." }
  $sums = foreach ($line in Get-Content -LiteralPath $contents) {
    if ($line -match '^([0-9A-F]{64})  (\S+)$') { [pscustomobject]@{ Hash = $Matches[1]; File = $Matches[2] } }
  }
  if (@($sums).Count -ne 4) { Fail 'kit-contents.txt should list four zips. Copy the whole kit again.' }
  foreach ($sum in $sums) {
    $path = Join-Path $kit $sum.File
    if (-not (Test-Path -LiteralPath $path)) { Fail "$($sum.File) is missing from the kit folder. Copy the whole kit again." }
    Note "Checking $($sum.File)..."
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -ne $sum.Hash) {
      Fail "$($sum.File) is damaged (its checksum differs). Copy it from the original kit again."
    }
  }
  Note 'All four zips are complete.'

  # ---- 2. The project and node_modules ----
  Step 'The project'
  if (-not $Folder) {
    $answer = Read-Host '   Folder to put the project in [press Enter for C:\dev]'
    $Folder = if ($answer.Trim()) { $answer.Trim().Trim('"') } else { 'C:\dev' }
  }
  $projectName = (@(& $tar -t -f (Join-Path $kit '1-project.zip'))[0] -split '/')[0]
  $project = Join-Path $Folder $projectName
  # Some files in node_modules are 173 characters deep, and Windows allows 260 in all.
  if ($project.Length -gt 80) { Fail "$project is too long a path for node_modules (Windows' 260-character limit). Choose a shorter folder, such as C:\dev." }

  $repair = Test-Path -LiteralPath $project
  if ($repair) {
    $answer = Read-Host "   $project is already there. Keep its files, and only put node_modules and the tools back? (y/n)"
    if ($answer.Trim() -notmatch '^(y|yes)$') { Fail 'Nothing was changed. Choose another folder, or move the old project away first.' }
  }
  else {
    New-Item -ItemType Directory -Force -Path $Folder | Out-Null
    Note "Unpacking the project into $project..."
    Unzip '1-project.zip' $Folder
  }

  Note 'Unpacking node_modules (this takes a few minutes)...'
  Unzip '3-node_modules.zip' $project

  # ---- 3. npm's links to the workspaces ----
  Step 'Linking the workspaces'
  $workspaces = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json).workspaces
  foreach ($workspace in $workspaces) {
    $target = Join-Path $project ($workspace -replace '/', '\')
    $packageName = (Get-Content -LiteralPath (Join-Path $target 'package.json') -Raw | ConvertFrom-Json).name
    $link = Join-Path $project ('node_modules\' + ($packageName -replace '/', '\'))
    if (Test-Link $link) { cmd /c rmdir "$link" | Out-Null }
    elseif (Test-Path -LiteralPath $link) { Fail "$link is a folder, not a link. Delete it, then run this again." }
    New-Item -ItemType Directory -Force -Path (Split-Path $link -Parent) | Out-Null
    New-Item -ItemType Junction -Path $link -Target $target | Out-Null
    Note "$packageName -> $workspace"
  }

  # ---- 4. Node, Inno Setup and the pkg base ----
  Step 'The tools'
  $nodeVersion = (Get-Content -LiteralPath (Join-Path $project '.nvmrc') -Raw).Trim()
  $nodeDir = Join-Path $UserFolder "tools\node-v$nodeVersion-win-x64"
  $staging = Join-Path $UserFolder ".sm-kit-tools-$PID"
  New-Item -ItemType Directory -Force -Path $staging | Out-Null
  try {
    Unzip '4-tools.zip' $staging
    New-Item -ItemType Directory -Force -Path (Join-Path $UserFolder 'tools') | Out-Null
    foreach ($tool in Get-ChildItem -LiteralPath (Join-Path $staging 'tools') -Directory) {
      $destination = Join-Path $UserFolder "tools\$($tool.Name)"
      if (Test-Path -LiteralPath $destination) { Note "$destination is already there; kept." }
      else { Move-Item -LiteralPath $tool.FullName -Destination $destination; Note "$destination" }
    }
    # pkg checks its base's checksum and would download it again if it differed, so a different file is replaced.
    foreach ($base in Get-ChildItem -LiteralPath (Join-Path $staging '.pkg-cache') -File -Recurse) {
      $relative = $base.FullName.Substring($staging.Length + 1)
      $destination = Join-Path $UserFolder $relative
      $same = (Test-Path -LiteralPath $destination) -and
        ((Get-FileHash -LiteralPath $destination).Hash -eq (Get-FileHash -LiteralPath $base.FullName).Hash)
      if ($same) { Note "$destination is already there; kept." }
      else {
        New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
        Move-Item -LiteralPath $base.FullName -Destination $destination -Force
        Note "$destination"
      }
    }
  }
  finally { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }

  # ---- 5. The vendor key folder ----
  Step 'The vendor key folder'
  $staging = Join-Path $UserFolder ".sm-kit-keys-$PID"
  New-Item -ItemType Directory -Force -Path $staging | Out-Null
  try {
    Unzip '2-SMKeygen.zip' $staging
    $kitKey = (Get-Content -LiteralPath (Join-Path $staging 'SMKeygen\vendor_public_key.txt') -Raw).Trim()
    $mockKey = (Get-Content -LiteralPath (Join-Path $project 'SMKeygen\vendor_public_key.txt') -Raw).Trim()
    $realKeys = Join-Path $UserFolder 'Documents\SMKeygen'
    if ($kitKey -eq $mockKey) {
      Note "The kit holds the mock development key pair, which is already in the project's SMKeygen folder."
      Note "Make the real pair with: npm run keygen -- init (READ ME FIRST.txt, part 5)."
    }
    elseif (Test-Path -LiteralPath (Join-Path $realKeys 'vendor_public_key.txt')) {
      $hereKey = (Get-Content -LiteralPath (Join-Path $realKeys 'vendor_public_key.txt') -Raw).Trim()
      if ($hereKey -eq $kitKey) { Note "$realKeys is already there; kept." }
      else { Warn "$realKeys holds a DIFFERENT key pair from the kit's. It was kept; the kit's was not copied." }
    }
    else {
      New-Item -ItemType Directory -Force -Path (Join-Path $UserFolder 'Documents') | Out-Null
      Move-Item -LiteralPath (Join-Path $staging 'SMKeygen') -Destination $realKeys
      Note "The real vendor key pair is now in $realKeys."
    }
  }
  finally { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }

  # ---- 6. PATH and the shortcut ----
  Step 'PATH and the desktop shortcut'
  $environment = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
  $userPath = [string]$environment.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $parts = @($userPath -split ';' | Where-Object { $_ -and ($_.TrimEnd('\') -ne $nodeDir) })
  $environment.SetValue('Path', (@($nodeDir) + $parts) -join ';', [Microsoft.Win32.RegistryValueKind]::ExpandString)
  $environment.Close()
  # Setting a variable through .NET tells Windows the environment changed, so new windows see the new PATH.
  [Environment]::SetEnvironmentVariable('SM_KIT_REFRESH', '1', 'User')
  [Environment]::SetEnvironmentVariable('SM_KIT_REFRESH', $null, 'User')
  Note "Node $nodeVersion is first in your PATH (new windows only; restart VS Code if it is open)."
  $otherNode = [Environment]::GetEnvironmentVariable('Path', 'Machine') -split ';' |
    Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path ([Environment]::ExpandEnvironmentVariables($_)) 'node.exe')) } |
    Select-Object -First 1
  if ($otherNode) {
    Warn "Another Node is installed for all users ($otherNode). Windows puts it before yours, so plain windows"
    Warn "run that one. Use the Sales Manager (dev) shortcut, which puts Node $nodeVersion first."
  }

  $shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sales Manager (dev).lnk'
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($shortcut)
  $link.TargetPath = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $link.Arguments = '/s /k ""' + (Join-Path $project 'tools\offline\dev-shell.cmd') + '""'
  $link.WorkingDirectory = $project
  $link.Description = "A Command Prompt for Sales Manager development, with Node $nodeVersion"
  $link.Save()
  Note "Shortcut: $shortcut"

  # ---- 7. Checks ----
  Step 'Checking'
  $ErrorActionPreference = 'Continue'
  $env:Path = "$nodeDir;$env:Path"
  Push-Location -LiteralPath $project
  try {
    $version = (& node -v)
    if ($version -ne "v$nodeVersion") { Fail "node -v printed '$version', not v$nodeVersion." }
    Note "Node $version"
    & node -e "const D = require('better-sqlite3'); new D(':memory:').prepare('select 1').get(); console.log('   The SQLite module loads.')"
    if ($LASTEXITCODE -ne 0) { Fail 'The SQLite module (better-sqlite3) did not load. Unpack node_modules again (run this again).' }
    Note 'Type-checking the project (a minute)...'
    & npm run typecheck --silent
    if ($LASTEXITCODE -ne 0) { Fail 'The type check failed. See the errors above.' }
    Note 'The project type-checks.'
  }
  finally { Pop-Location }

  Write-Host ''
  Write-Host "All set. The project is in $project." -ForegroundColor Green
  Write-Host 'Open "Sales Manager (dev)" on the desktop and type: npm test'
  exit 0
}
catch { Fail $_.Exception.Message }
