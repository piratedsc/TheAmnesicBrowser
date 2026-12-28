<#
Builds the ready-to-run folder: launcher + Gecko + ad blocker + Tor.
  .\assembler.ps1 -Dest C:\path\TheAmnesicBrowser [-Installer C:\path\TheAmnesicBrowser-Setup.exe]
With -Installer, also builds the installer.
Downloads (Firefox ESR from Mozilla, uBlock Origin from addons.mozilla.org, Tor from torproject.org) are kept in
-Cache and always checked: SHA-256 published by each project, plus the Authenticode signature of Firefox.
Run it again to pick up security updates; delete the cache first.
#>
param(
  [Parameter(Mandatory)][string]$Dest,
  [string]$Cache = "$env:LOCALAPPDATA\amnesic-build",
  [string]$Installer
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$here = $PSScriptRoot
New-Item -ItemType Directory -Force $Cache | Out-Null

function Get-Checked($Url, $File, $Sha256) {
  $path = Join-Path $Cache $File
  if (-not (Test-Path -LiteralPath $path) -or (Get-FileHash -LiteralPath $path).Hash -ne $Sha256) {
    Write-Host "Download $File"
    curl.exe -sS -L --fail --retry 3 -o $path $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
    if ((Get-FileHash -LiteralPath $path).Hash -ne $Sha256) { throw "Wrong checksum: $File" }
  }
  $path
}

# --- Gecko (Firefox ESR, French build), unpacked and never installed
$versionFile = Join-Path $Cache 'esr.txt'
if (-not (Test-Path $versionFile)) {
  (Invoke-RestMethod 'https://product-details.mozilla.org/1.0/firefox_versions.json').FIREFOX_ESR | Set-Content $versionFile -Encoding ascii
}
$version = (Get-Content $versionFile).Trim()
$base = "https://ftp.mozilla.org/pub/firefox/releases/$version"
$sumsFile = Join-Path $Cache "SHA256SUMS-$version"
if (-not (Test-Path $sumsFile)) { Invoke-WebRequest "$base/SHA256SUMS" -OutFile $sumsFile -UseBasicParsing }
$sums = @{}
foreach ($line in Get-Content $sumsFile) { $hash, $name = $line -split '\s+', 2; $sums[$name] = $hash }

$setupName = "win64/fr/Firefox Setup $version.exe"
$setup = Get-Checked "$base/$($setupName -replace ' ', '%20')" "firefox-$version.exe" $sums[$setupName]
$signature = Get-AuthenticodeSignature $setup
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Mozilla Corporation') { throw 'Firefox: invalid signature' }
$gecko = Join-Path $Cache "gecko-$version"
if (-not (Test-Path "$gecko\core\firefox.exe")) {
  Start-Process $setup -ArgumentList "/ExtractDir=$gecko" -Wait
}

# --- Destination
$engine = Join-Path $Dest 'engine'
New-Item -ItemType Directory -Force $engine | Out-Null
robocopy "$gecko\core" $engine /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'Copy of the engine failed' }
Copy-Item "$here\gecko\amnesic.cfg" $engine
Copy-Item "$here\gecko\defaults\pref\amnesic.js" "$engine\defaults\pref"
Copy-Item "$here\gecko\amnesic" $engine -Recurse -Force
foreach ($dir in 'distribution', 'amnesic\adblock', 'amnesic\languages', 'chrome\icons\default', 'browser\chrome\icons\default') {
  New-Item -ItemType Directory -Force "$engine\$dir" | Out-Null
}
foreach ($dir in 'chrome\icons\default', 'browser\chrome\icons\default') {
  Copy-Item "$here\assets\app.ico" "$engine\$dir\main-window.ico"
}
# Search engine logos are embedded in the policy file.
$policies = [IO.File]::ReadAllText("$here\gecko\policies.json")
$policies = [regex]::Replace($policies, '"(engines/[a-z]+\.png)"', {
  param($m) '"data:image/png;base64,' + [Convert]::ToBase64String([IO.File]::ReadAllBytes("$here\gecko\$($m.Groups[1].Value)")) + '"'
})
[IO.File]::WriteAllText("$engine\distribution\policies.json", $policies)

# --- Ad blocker (uBlock Origin) and languages
$info = Join-Path $Cache 'ublock-origin.json'
if (-not (Test-Path $info)) { Invoke-WebRequest 'https://addons.mozilla.org/api/v5/addons/addon/ublock-origin/' -OutFile $info -UseBasicParsing }
$addon = [IO.File]::ReadAllText($info) | ConvertFrom-Json
$xpi = Get-Checked $addon.current_version.file.url "$($addon.guid).xpi" ($addon.current_version.file.hash -replace '^sha256:')
Copy-Item -LiteralPath $xpi "$engine\amnesic\adblock"
foreach ($code in 'en-US', 'es-ES', 'ru', 'ar', 'it', 'de') {
  $name = "win64/xpi/$code.xpi"
  Copy-Item -LiteralPath (Get-Checked "$base/$name" "langpack-$code@firefox.mozilla.org.xpi" $sums[$name]) "$engine\amnesic\languages"
}

# --- Tor, taken from the Tor Project's expert bundle
$torVersionFile = Join-Path $Cache 'tor.txt'
if (-not (Test-Path $torVersionFile)) {
  (Invoke-RestMethod 'https://aus1.torproject.org/torbrowser/update_3/release/downloads.json').version | Set-Content $torVersionFile -Encoding ascii
}
$torVersion = (Get-Content $torVersionFile).Trim()
$torBase = "https://dist.torproject.org/torbrowser/$torVersion"
$torName = "tor-expert-bundle-windows-x86_64-$torVersion.tar.gz"
$torSums = Join-Path $Cache "tor-sums-$torVersion.txt"
if (-not (Test-Path $torSums)) { Invoke-WebRequest "$torBase/sha256sums-signed-build.txt" -OutFile $torSums -UseBasicParsing }
$torHash = Get-Content $torSums | Where-Object { $_ -match "\s$([regex]::Escape($torName))$" } | ForEach-Object { ($_ -split '\s+')[0] }
if (-not $torHash) { throw 'Tor: no published checksum' }
$torArchive = Get-Checked "$torBase/$torName" $torName $torHash
$torFiles = Join-Path $Cache "tor-$torVersion"
New-Item -ItemType Directory -Force $torFiles, "$engine\tor" | Out-Null
& "$env:SystemRoot\System32\tar.exe" -xzf $torArchive -C $torFiles tor/tor.exe docs/tor.txt
if ($LASTEXITCODE -ne 0) { throw 'Tor: extraction failed' }
Copy-Item "$torFiles\tor\tor.exe" "$engine\tor"
Copy-Item "$torFiles\docs\tor.txt" "$engine\tor\LICENSE.txt"

# --- Filter lists prepared in advance: the engine runs once on an empty profile (a window opens for 40 s)
$model = Join-Path $Cache 'model'
if (Test-Path $model) { Remove-Item $model -Recurse -Force }
New-Item -ItemType Directory "$model\extensions" | Out-Null
Copy-Item "$engine\amnesic\adblock\*.xpi" "$model\extensions"
$env:MOZ_CRASHREPORTER_DISABLE = '1'
Start-Process "$engine\firefox.exe" -ArgumentList '-no-remote', '-profile', "`"$model`""
Start-Sleep 40
$deadline = (Get-Date).AddSeconds(30)
while ($left = Get-Process firefox -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$engine\firefox.exe" }) {
  if ((Get-Date) -gt $deadline) { throw 'Filter lists: the engine did not close, close its window and try again' }
  $left | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.CloseMainWindow() | Out-Null }
  Start-Sleep 1
}
$map = [regex]::Match([IO.File]::ReadAllText("$model\prefs.js"), 'uBlock0@raymondhill\.net\\":\\"([0-9a-f-]{36})')
if (-not $map.Success) { throw 'Filter lists: ad blocker not found' }
$uuid = $map.Groups[1].Value
$out = New-Object IO.BinaryWriter ([IO.File]::Create("$engine\amnesic\adblock.bin"))
function Add-Entry([string]$Path, [byte[]]$Content) {
  $name = [Text.Encoding]::UTF8.GetBytes($Path)
  $out.Write([uint32]$name.Length); $out.Write($name); $out.Write([uint32]$Content.Length); $out.Write($Content)
}
$files = @(Get-Item "$model\storage.sqlite") + @(Get-ChildItem "$model\storage\default" -Recurse -File | Where-Object FullName -like "*moz-extension+++$uuid*")
foreach ($file in $files) { Add-Entry $file.FullName.Substring($model.Length + 1) ([IO.File]::ReadAllBytes($file.FullName)) }
Add-Entry 'prefs.js' ([Text.Encoding]::UTF8.GetBytes("user_pref(`"extensions.webextensions.uuids`", `"{\`"uBlock0@raymondhill.net\`":\`"$uuid\`"}`");`nuser_pref(`"extensions.webextensions.ExtensionStorageIDB.migrated.uBlock0@raymondhill.net`", true);`n"))
$out.Close()

# --- Launcher
# The compiler writes source paths into programs: the name of the Windows account must not end up there.
$separator = [string][char]0x1f
$env:CARGO_ENCODED_RUSTFLAGS = '-C', 'target-feature=+crt-static', "--remap-path-prefix=$env:USERPROFILE=~", "--remap-path-prefix=$here=." -join $separator
Push-Location $here
$ErrorActionPreference = 'Continue' # cargo writes its progress on the error output
cargo build --release
$built = $LASTEXITCODE
$target = (cargo metadata --format-version 1 --no-deps | ConvertFrom-Json).target_directory
$ErrorActionPreference = 'Stop'
Pop-Location
$env:CARGO_ENCODED_RUSTFLAGS = $null
if ($built -ne 0) { throw 'cargo build failed' }
$Launcher = "$target\release\TheAmnesicBrowser.exe"
Copy-Item $Launcher "$Dest\TheAmnesicBrowser.exe"
Copy-Item $Launcher "$Dest\TheAmnesicBrowser-Tor.exe" # same program: its name makes it start with Tor on
Copy-Item "$here\LISEZ-MOI.txt" $Dest

if ($Installer) {
  $packing = Start-Process "$target\release\Setup.exe" -ArgumentList '--pack', "`"$Dest`"", "`"$Installer`"" -Wait -PassThru
  if ($packing.ExitCode -ne 0) { throw 'Installer failed' }
  Write-Host "Installer: $Installer"
}
Write-Host "Ready: $Dest (Gecko $version, Tor $torVersion)"
