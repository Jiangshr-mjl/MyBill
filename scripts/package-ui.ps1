# Keep screenshots out of the runtime. Copy only the paired scenes and known UI checks.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$site = Join-Path $project 'docs/ui-0.3'
$version = '0.3.0'
$target = Join-Path $project 'release'
[void][IO.Directory]::CreateDirectory($target)
$zip = Join-Path $target "MyBill-$version-UI.zip"
if (Test-Path -LiteralPath $zip) {
  $zip = Join-Path $target ("MyBill-$version-UI-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
}
$scenes = @('home','add','entries','detail','refund','filter','filtered','analysis','dates','drill','return','negative','negative-bars','cost','long','hidden','masked-detail','empty','requests','review','settings','catalog','trash','backup','sync','offline','install')
$files = @('index.html','overview-desktop.png','overview-phone.png')
foreach ($side in 'before','after') {
  foreach ($screen in 'desktop','phone') {
    foreach ($scene in $scenes) { $files += "$side/$screen-$scene.png" }
  }
}
foreach ($check in 'desktop-continue','phone-point','phone-range','phone-wide-totals','edge-768','edge-901') {
  $files += "checks/$check.png"
}
foreach ($file in $files) {
  if (!(Test-Path -LiteralPath (Join-Path $site $file) -PathType Leaf)) { throw "Missing $file" }
}
$archive = [IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $files) {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,(Join-Path $site $file),$file)
  }
} finally { $archive.Dispose() }
$check = Join-Path ([IO.Path]::GetTempPath()) ('bill-ui-check-' + [guid]::NewGuid().ToString('N'))
[IO.Compression.ZipFile]::ExtractToDirectory($zip,$check)
& node (Join-Path $project 'tests/ui-gallery.ts') $check
if ($LASTEXITCODE -ne 0) { throw 'Screenshot bundle test failed.' }
Get-Item -LiteralPath $zip | Select-Object FullName,Length
Get-FileHash -LiteralPath $zip -Algorithm SHA256 | Select-Object -ExpandProperty Hash
