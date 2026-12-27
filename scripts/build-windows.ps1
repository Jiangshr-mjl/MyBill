param([string]$OutputDirectory, [switch]$TestWindow, [switch]$DirectProbe)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if(!$OutputDirectory){$OutputDirectory=$root}
$OutputDirectory=[IO.Path]::GetFullPath($OutputDirectory)
if(($TestWindow -or $DirectProbe) -and !$OutputDirectory.StartsWith((Join-Path $root '.local\'),[StringComparison]::OrdinalIgnoreCase)){throw 'Use a private temporary folder for the window test.'}
[void][IO.Directory]::CreateDirectory($OutputDirectory)
$work=Join-Path $root ('.local\build-win-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($work)
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $compiler)){$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'}
if(!(Test-Path -LiteralPath $compiler)){throw 'Install .NET Framework 4.8 to compile MyBill.'}

# Package the existing MyBill mark as a multi-resolution Windows icon.
Add-Type -AssemblyName System.Drawing
$icon=Join-Path $work 'MyBill.ico'
$bitmap=[Drawing.Bitmap]::FromFile((Join-Path $root 'public\icon-512.png'))
$sizes=@(16,20,24,32,40,48,64,96,128,256)
$images=@{}
try {
  foreach($size in $sizes){
    $target=[Drawing.Bitmap]::new($size,$size,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics=[Drawing.Graphics]::FromImage($target)
    $bytes=[IO.MemoryStream]::new()
    try{
      $graphics.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $graphics.DrawImage($bitmap,0,0,$size,$size)
      $target.Save($bytes,[Drawing.Imaging.ImageFormat]::Png)
      $images[$size]=$bytes.ToArray()
    }finally{$graphics.Dispose();$target.Dispose();$bytes.Dispose()}
  }
}finally{$bitmap.Dispose()}
$writer=[IO.BinaryWriter]::new([IO.File]::Create($icon))
try{
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]$sizes.Count)
  $offset=6+16*$sizes.Count
  foreach($size in $sizes){
    $dim=[byte]($size % 256)
    $writer.Write([byte[]]@($dim,$dim,0,0))
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([uint32]$images[$size].Length)
    $writer.Write([uint32]$offset)
    $offset+=$images[$size].Length
  }
  foreach($size in $sizes){$writer.Write([byte[]]$images[$size])}
}finally{$writer.Dispose()}

$exe=Join-Path $work 'MyBill.exe'
$params=@('/nologo','/target:winexe','/platform:anycpu','/optimize+','/warnaserror+','/codepage:65001','/reference:System.Windows.Forms.dll',"/win32icon:$icon","/out:$exe")
if($TestWindow){$params+='/define:WINDOW_TEST'}
if($TestWindow -or $DirectProbe){$params+='/define:DIRECT_PROBE'}
# Windows 10/11 ships both the WinRT metadata and .NET Framework facades.
foreach($assembly in 'System.Runtime','System.Collections','System.Runtime.WindowsRuntime','System.Runtime.InteropServices.WindowsRuntime'){
  $ref=Get-ChildItem -Path "$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\$assembly\*\$assembly.dll" | Select-Object -First 1
  if(!$ref){throw "Missing .NET assembly $assembly"}
  $params+='/reference:'+$ref.FullName
}
foreach($meta in 'Windows.Devices','Windows.Security','Windows.Foundation'){
  $params+="/reference:$env:WINDIR\System32\WinMetadata\$meta.winmd"
}
$params+=(Join-Path $root 'desktop\MyBill.cs')
$params+=(Join-Path $root 'desktop\DirectHost.cs')
& $compiler @params
if($LASTEXITCODE -ne 0){throw 'Could not build the launcher.'}
$file=Join-Path $OutputDirectory 'MyBill.exe'
Copy-Item -LiteralPath $exe -Destination $file
Write-Output "Built $file"
