param([switch]$Windows)
# Package only named sources and compiled browser assets. Never read the test profile.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$folder = Join-Path $project 'release'
[void][IO.Directory]::CreateDirectory($folder)
$flavor = if ($Windows) { 'Windows' } else { 'local' }
$zip = Join-Path $folder ("MyBill-$version-$flavor.zip")
if (Test-Path -LiteralPath $zip) {
  $zip = Join-Path $folder ("MyBill-$version-$flavor-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
}
$files = @(
  'README.md','LAN-0.4.md','android/BUILD.md','ACCEPTANCE.md','RECOVERY.md','UI-CHANGELOG.md','package.json',
  'local/protocol.ts','server/bridge.ts','server/local-device.ts','server/local-start.ts','server/postings.ts',
  'server/database.ts','server/http.ts','server/ledger.ts','server/recover.ts','server/sample.ts','server/start.ts','server/vault.ts',
  'shared/postings.ts','shared/archive.ts','shared/catalog.ts','shared/example-agent.ts','shared/model.ts','shared/report.ts','shared/unlock.ts',
  'dist/index.html','dist/manifest.webmanifest','dist/sw.js','dist/icon.svg','dist/icon-192.png','dist/icon-512.png','dist/apple-touch-icon.png'
)
$launcher = -join [char[]](0x542f,0x52a8,0x8d26,0x672c)
$files += "$launcher.cmd"
$launcherLocal = -join [char[]](0x542f,0x52a8)
$files += "${launcherLocal}MyBill.cmd"
if ($Windows) {
  $files = @(
    'package.json','README.md','ACCEPTANCE.md','LAN-0.4.md','RECOVERY.md',
    'server/local-device.ts','server/bridge.ts','local/protocol.ts','shared/model.ts',
    'dist/index.html','dist/manifest.webmanifest','dist/sw.js','dist/icon.svg','dist/icon-192.png','dist/icon-512.png','dist/apple-touch-icon.png'
  )
}
$files += 'server/direct-host.ts','local/direct.ts'
$files += 'MyBill.exe','server/windows.ts','server/installer.ts','local/invite.ts','WINDOWS.md'
$files += "release/MyBill-$version-android-test.apk","release/MyBill-$version-android-test.apk.sha256"
$apk = Join-Path $project "release/MyBill-$version-android-test.apk"
$expected = (Get-Content -LiteralPath "$apk.sha256" -Encoding UTF8 -Raw).Trim()
if ($expected -notmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash -ne $expected) {
  throw 'Android package checksum mismatch. Rebuild the matching APK before packing.'
}
Push-Location -LiteralPath $project
try {
  & node (Join-Path $project 'tests/android.ts') $apk
  if ($LASTEXITCODE -ne 0) { throw 'Android package does not match the web build.' }
} finally { Pop-Location }
$files += 'licenses/qrcode-generator.txt'
$files += "docs/backup-$version/index.html"
foreach ($image in '01-desktop','02-daily','03-retry','04-phone','05-restore','06-verified','07-compare','08-select') {
  $files += "docs/backup-$version/$image.png"
}
$files += "docs/qr-$version/index.html"
foreach ($image in '01-computer','02-install','03-phone-download','04-pair','05-scan','06-confirm','07-linked','08-camera','09-settings','10-about','11-direct-start','12-direct-pair','13-direct-join','14-direct-download','15-direct-confirm','16-manual','17-direct-success','18-direct-daily','19-direct-daily') {
  $files += "docs/qr-$version/$image.png"
}
$files += 'docs/lan-0.4/index.html'
foreach ($image in 'phone-alone','phone-analysis','phone-connected','phone-quick','phone-conflict','phone-synced','phone-narrow','desktop-connected','desktop-synced') {
  $files += "docs/lan-0.4/$image.png"
}
$assets = Get-ChildItem -LiteralPath (Join-Path $project 'dist/assets') -File | Where-Object { $_.Name -match '^index-[A-Za-z0-9_-]+\.(css|js)$' }
if ($assets.Count -ne 3 -or @($assets | Where-Object Extension -eq '.js').Count -ne 2 -or @($assets | Where-Object Extension -eq '.css').Count -ne 1) { throw 'Expected a fresh build. Run npm run build first.' }
$files += $assets | ForEach-Object { 'dist/assets/' + $_.Name }
$archive = [IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $files) {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $project $file), $file)
  }
  foreach ($package in 'react','react-dom','scheduler','lucide-react','jsqr') {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $project "node_modules/$package/LICENSE"), "licenses/$package.txt")
  }
} finally { $archive.Dispose() }
$check = Join-Path ([IO.Path]::GetTempPath()) ('bill-check-' + [guid]::NewGuid().ToString('N'))
[IO.Compression.ZipFile]::ExtractToDirectory($zip,$check)
if ($Windows) {
  if (@(Get-ChildItem -LiteralPath $check -File -Recurse | Where-Object { $_.Extension -in '.cmd','.sqlite','.key','.p12','.lnk','.ps1','.log' }).Count) {
    throw 'Unexpected content in Windows distribution.'
  }
  & node (Join-Path $project 'tests/desktop.ts') $check
  if ($LASTEXITCODE -ne 0) { throw 'Desktop package self-test failed.' }
} else {
  & node (Join-Path $project 'tests/package.ts') $check
  if ($LASTEXITCODE -ne 0) { throw 'Package self-test failed.' }
}
& node (Join-Path $project 'tests/proof.ts') (Join-Path $check 'docs/lan-0.4/index.html') (Join-Path $check "docs/qr-$version/index.html") (Join-Path $check "docs/backup-$version/index.html")
if ($LASTEXITCODE -ne 0) { throw 'Proof page verification failed.' }
Get-Item -LiteralPath $zip | Select-Object FullName,Length
Get-FileHash -LiteralPath $zip -Algorithm SHA256 | Select-Object -ExpandProperty Hash
