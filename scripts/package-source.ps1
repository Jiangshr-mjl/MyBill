# Self-contained project sources. Explicit allowlist excludes data, SDKs, browser profiles and signing keys.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$release=Join-Path $root 'release'
[void][IO.Directory]::CreateDirectory($release)
$zip=Join-Path $release "MyBill-$version-Windows-source.zip"
if(Test-Path -LiteralPath $zip){throw 'The source package already exists. Keep the previous copy and use a new version.'}
$names=@(
  '.gitignore','package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html',
  'licenses/qrcode-generator.txt','WINDOWS.md','desktop/MyBill.cs','desktop/DirectHost.cs','README.md','PRODUCT.md','DESIGN.md','ACCEPTANCE.md','RECOVERY.md','UI-CHANGELOG.md','LAN-0.4.md',
  'android/AndroidManifest.xml','android/MainActivity.java','android/BackupFiles.java','android/LanClient.java','android/DirectWifi.java','android/tools/BuildTestApk.java','android/BUILD.md'
)
$start=-join [char[]](0x542f,0x52a8)
$names+="$($start)MyBill.cmd"
$names+=(-join [char[]](0x542f,0x52a8,0x8d26,0x672c))+'.cmd'
$groups=[ordered]@{
  'local'='direct.ts wifi.ts invite.ts boxes.ts ledger.ts merge.ts protocol.ts storage.ts transport.ts backup-crypto.ts backup-files.ts daily.ts recovery.ts snapshot.ts'
  'src'='Direct.tsx About.tsx Qr.tsx App.tsx client.ts context.ts Devices.tsx dialogs.css Forms.tsx Insights.tsx ledger.css link.ts main.tsx mode.ts overview.css Overview.tsx Records.tsx Requests.tsx responsive.css Settings.tsx storage.ts style.css Sync.tsx ui.tsx worker.js'
  'public'='apple-touch-icon.png icon-192.png icon-512.png icon.svg manifest.webmanifest'
  'scripts'='build-windows.ps1 shortcut.ps1 build-android.ps1 icons.ts package.ps1 package-ui.ps1 package-source.ps1 test-upgrade.ps1'
  'server'='direct-host.ts installer.ts windows.ts bridge.ts database.ts dev.ts http.ts ledger.ts local-device.ts local-start.ts postings.ts recover.ts sample.ts start.ts vault.ts'
  'shared'='archive.ts catalog.ts example-agent.ts model.ts postings.ts report.ts unlock.ts'
  'tests'='direct.test.ts direct-browser.ts direct-android.ts DirectProbe.java qr.test.ts qr-browser.ts desktop.ts windows.ps1 android.ts approvals.ts boundaries.test.ts browser.ts http.test.ts lan-browser.ts lan-scale.ts lan-year.ts lan.test.ts layout.ts ledger.test.ts limits.ts local.test.ts mobile-report.ts package.ts preview.ts privacy.ts proof.ts reliability.ts restart.ts scale.ts support.ts TransportProbe.java ui-check.ts ui-gallery.ts ui-shots.ts ui-upgrade.ts vault.test.ts'
  "docs/qr-$version"='index.html 01-computer.png 02-install.png 03-phone-download.png 04-pair.png 05-scan.png 06-confirm.png 07-linked.png 08-camera.png 09-settings.png 10-about.png 11-direct-start.png 12-direct-pair.png 13-direct-join.png 14-direct-download.png 15-direct-confirm.png 16-manual.png 17-direct-success.png 18-direct-daily.png 19-direct-daily.png'
  'docs/lan-0.4'='index.html desktop-connected.png desktop-synced.png phone-alone.png phone-analysis.png phone-conflict.png phone-connected.png phone-narrow.png phone-quick.png phone-synced.png'
  "docs/backup-$version"='index.html 01-desktop.png 02-daily.png 03-retry.png 04-phone.png 05-restore.png 06-verified.png 07-compare.png 08-select.png'
  'docs/ui-0.3'='index.html overview-desktop.png overview-phone.png'
  'docs/ui-0.3/checks'='desktop-continue.png phone-point.png phone-range.png phone-wide-totals.png edge-768.png edge-901.png'
}
$groups['src']+=' LocalBackup.tsx RestorePreview.tsx backup.css vault.ts'
$groups['tests']+=' BackupProbe.java backup-android.ts backup-browser.ts backup-scale.ts daily.test.ts recovery.test.ts'
foreach ($group in $groups.GetEnumerator()){
  foreach ($name in $group.Value.Split(' ')){$names+=$group.Key+'/'+$name}
}
foreach ($side in 'before','after'){
 foreach ($layout in 'desktop','phone'){
  foreach ($scene in 'home','add','entries','detail','refund','filter','filtered','analysis','dates','drill','return','negative','negative-bars','cost','long','hidden','masked-detail','empty','requests','review','settings','catalog','trash','backup','sync','offline','install'){
    $names+="docs/ui-0.3/$side/$layout-$scene.png"
  }
 }
}
if(($names|Sort-Object -Unique).Count -ne $names.Count){throw 'Duplicate archive entry'}
$digests=@{}
foreach($name in $names){
  $path=(Resolve-Path -LiteralPath (Join-Path $root $name)).Path
  if(!$path.StartsWith(($root+'\'),[StringComparison]::OrdinalIgnoreCase) -or $name -match '(?:^|/)(?:\.local|\.env|\.\.|node_modules)(?:/|$)|\.sqlite|\.(?:p12|jks|billbak|key|pem|log)$'){throw $name}
  $digests[$name]=(Get-FileHash -LiteralPath $path).Hash
}
$archive=[IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
try{
 foreach($name in $names){[void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,(Join-Path $root $name),$name)}
}finally{$archive.Dispose()}
$check=[IO.Compression.ZipFile]::OpenRead($zip)
try{
  if($check.Entries.Count -ne $names.Count){throw 'File count mismatch'}
  foreach($entry in $check.Entries){
    $stream=$entry.Open()
    try{$digest=(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash}finally{$stream.Dispose()}
    if($digest -ne $digests[$entry.FullName]){throw $entry.FullName}
  }
  Write-Output ("PASS "+$check.Entries.Count+" named files checked against source digests")
}finally{$check.Dispose()}
Get-FileHash -LiteralPath $zip | Select-Object Path,Hash
