param([ValidateSet('edge','chrome')][string]$Browser='edge', [switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$exe=Join-Path $root 'MyBill.exe'
foreach($item in 'MyBill.exe','server\windows.ts','dist\index.html'){
  if(!(Test-Path -LiteralPath (Join-Path $root $item) -PathType Leaf)){throw "Missing $item"}
}
$desktop=[Environment]::GetFolderPath('DesktopDirectory')
if(!$desktop -or !(Test-Path -LiteralPath $desktop -PathType Container)){throw 'No desktop folder'}
$linkPath=Join-Path $desktop 'MyBill.lnk'
$shell=New-Object -ComObject WScript.Shell
$link=$shell.CreateShortcut($linkPath)
if(!$VerifyOnly){
  if((Test-Path -LiteralPath $linkPath) -and $link.TargetPath -ne $exe){throw 'A different MyBill shortcut already exists. It was left untouched.'}
  $link.TargetPath=$exe
  $link.WorkingDirectory=$root
  $link.Arguments="--$Browser"
  $link.IconLocation="$exe,0"
  $link.WindowStyle=1
  $link.Description='MyBill 本地账本'
  $link.Save()
}
if(!(Test-Path -LiteralPath $linkPath -PathType Leaf)){throw 'Shortcut was not created'}
$check=$shell.CreateShortcut($linkPath)
if($check.TargetPath -ne $exe -or $check.WorkingDirectory -ne $root -or $check.Arguments -ne "--$Browser" -or $check.IconLocation.Replace(', ',',') -ne "$exe,0"){throw 'Shortcut verification failed'}
[pscustomobject]@{Desktop=$linkPath;Target=$check.TargetPath;Folder=$check.WorkingDirectory;Browser=$check.Arguments;Icon=$check.IconLocation} | Format-List
