param([ValidateSet('edge','chrome','both')][string]$Browser='edge')
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$here=Join-Path $root ('.local\桌面窗口 test-'+[Guid]::NewGuid().ToString('N'))
Write-Output $here
foreach($file in 'server\windows.ts','server\installer.ts','server\direct-host.ts','local\direct.ts','local\invite.ts','server\bridge.ts','server\local-device.ts','local\protocol.ts','shared\model.ts','package.json'){
  $dst=Join-Path $here $file
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dst))
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination $dst
}
Copy-Item -LiteralPath (Join-Path $root 'dist') -Recurse -Destination (Join-Path $here 'dist')
& (Join-Path $root 'scripts\build-windows.ps1') -TestWindow -OutputDirectory $here
$exe=Join-Path $here 'MyBill.exe'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MyBillTestWindow {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cl, string caption);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr w, uint message, IntPtr a, IntPtr b);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr w, int action);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
}
'@
function Start-WindowCheck([string]$web,[int]$port){
  Start-Process -FilePath $exe -ArgumentList @("--$web","$port") -WorkingDirectory $root -WindowStyle Hidden -PassThru
}
function Test-LocalSocket([int]$port) {
  $client=[Net.Sockets.TcpClient]::new()
  try {return $client.ConnectAsync('127.0.0.1',$port).Wait(250) -and $client.Connected}
  catch {return $false}
  finally {$client.Dispose()}
}
function Invoke-WindowCheck([string]$web){
  $port=0
  while ($port -lt 10240){
    $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    $listener.Start()
    $port=$listener.LocalEndpoint.Port
    if($port -lt 10240){$listener.Stop()}
  }
  try{
    $busy=Start-WindowCheck $web $port
    if(!$busy.WaitForExit(13000) -or $busy.ExitCode -ne 12){throw "Unexpected busy-port result $($busy.ExitCode)"}
    if(!(Test-LocalSocket $port)){throw 'Foreign listener closed'}
    Write-Output "PASS $web refuses occupied port and keeps existing listener"
  }finally{$listener.Stop()}
  $title="MyBill · 本地账本 · $port"
  $app=Start-WindowCheck $web $port
  $window=[IntPtr]::Zero
  try{
    for($i=0;$i -lt 260;$i++){
      $window=[MyBillTestWindow]::FindWindow('Chrome_WidgetWin_1',$title)
      if($window -ne [IntPtr]::Zero -or $app.HasExited){break}
      Start-Sleep -Milliseconds 150
    }
    if($window -eq [IntPtr]::Zero -or $app.HasExited){throw "No standalone $web app, exit = $($app.ExitCode)"}
    if(![MyBillTestWindow]::IsWindowVisible($window)){throw 'App window is not visible'}
    if(!(Test-Path -LiteralPath (Join-Path $here "test-profile-$port"))){throw 'Missing test profile'}
    $html=(Invoke-WebRequest -NoProxy -Uri "http://127.0.0.1:$port/?desktop").Content
    if(!$html.Contains("<title>$title</title>") -or !$html.Contains('data-mybill="personal"')){throw 'Wrong app'}
    Write-Output "PASS $web application window and managed loopback host, test profile, Unicode path"
    # Let the browser's first activation complete before minimizing.
    Start-Sleep -Milliseconds 1200
    [void][MyBillTestWindow]::ShowWindowAsync($window,6)
    Start-Sleep -Milliseconds 450
    if(![MyBillTestWindow]::IsIconic($window)){throw 'Minimize failed'}
    $other=Start-WindowCheck $web $port
    if(!$other.WaitForExit(7000) -or $other.ExitCode -ne 0){throw "Second click failed $($other.ExitCode)"}
    Start-Sleep -Milliseconds 450
    if($app.HasExited -or [MyBillTestWindow]::IsIconic($window) -or $window -ne [MyBillTestWindow]::FindWindow('Chrome_WidgetWin_1',$title)){throw 'Launcher did not restore existing window'}
    Write-Output "PASS $web second launch restores original minimized window"
    [void][MyBillTestWindow]::PostMessage($window,0x10,[IntPtr]::Zero,[IntPtr]::Zero)
    if(!$app.WaitForExit(9000) -or $app.ExitCode -ne 0){throw "Launcher still running or failed $($app.ExitCode)"}
    if(Test-LocalSocket $port){throw 'Listener still active after close'}
    Write-Output "PASS $web closing the window releases the program and local socket"
  }finally{
    $window=[MyBillTestWindow]::FindWindow('Chrome_WidgetWin_1',$title)
    if($window -ne [IntPtr]::Zero){[void][MyBillTestWindow]::PostMessage($window,0x10,[IntPtr]::Zero,[IntPtr]::Zero)}
    if(!$app.HasExited -and !$app.WaitForExit(5000)){$app.Kill()}
    $app.Dispose()
  }
}
try {
  if($Browser -in 'edge','both'){Invoke-WindowCheck 'edge'}
  if($Browser -in 'chrome','both'){Invoke-WindowCheck 'chrome'}
}catch{
  $log=Join-Path $here 'window-test.log'
  if(Test-Path -LiteralPath $log){Get-Content -LiteralPath $log -Encoding utf8 -Tail 6}
  throw
}
