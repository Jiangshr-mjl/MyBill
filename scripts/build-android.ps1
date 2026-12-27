# Offline test APK builder. No account, SDK manager, remote build or device install.
param([string]$Destination = '')
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$tools=if($env:MYBILL_TEST_SDK){[IO.Path]::GetFullPath($env:MYBILL_TEST_SDK)}else{Join-Path $root '.local/android-build'}
$bin=if ($env:MYBILL_JAVA_HOME) {Join-Path $env:MYBILL_JAVA_HOME 'bin'} else {Join-Path (Get-ChildItem -Directory -LiteralPath "$tools/java" | Select-Object -First 1).FullName 'bin'}
foreach ($s in 'javac','jar','java','keytool'){if(!(Test-Path -LiteralPath "$bin/$s.exe")){throw "Missing JDK: $s"}}
if(!(Test-Path -LiteralPath "$root/dist/index.html")){throw 'Build the web app first.'}
$expected=@{
 'aapt2.jar'='9406AF8E4742DA01E4CE65773E23BDA40ED5F599917B38CACC261C9BA0952331'
 'apksig.jar'='C070ED1394629D74641AA0906F60B2FFA1EE77E6366A1F93437F59717B1AEB89'
 'r8.jar'='58366F77067207C39A17D469DE7B05701D2877212A9C55201BCB0AF43E59E903'
 'android.jar'='6BE2218C6A53FE3C57BC22EBDC723EDCB7270A8A6F187545708AA5C0ED813977'
}
foreach($item in $expected.GetEnumerator()){
 if((Get-FileHash -LiteralPath (Join-Path $tools $item.Key)).Hash -ne $item.Value){throw ('Invalid dependency: '+$item.Key)}
}
function Invoke-BuildStep([string] $exe,[string[]] $values){
  & $exe @values
  if($LASTEXITCODE -ne 0){throw "Build failed ($exe)"}
}
$version=(Get-Content -LiteralPath "$root/package.json" -Raw | ConvertFrom-Json).version
$build=Join-Path $tools ('build-'+[Guid]::NewGuid().ToString('N'))
foreach ($p in 'res/drawable','classes','dex','helpers','assets/web/assets','probe'){
 [void][IO.Directory]::CreateDirectory((Join-Path $build $p))
}
[void][IO.Directory]::CreateDirectory("$root/release")
if (!$Destination){$Destination="$root/release/MyBill-$version-android-test.apk"}
if((Test-Path -LiteralPath $Destination) -or (Test-Path -LiteralPath "$Destination.sha256")){throw 'Choose a new build destination to preserve the previous APK.'}
$web="$build/assets/web"
$index=[IO.File]::ReadAllText("$root/dist/index.html").Replace('<html ','<html data-mybill="personal" data-device="phone" ')
[IO.File]::WriteAllText("$web/index.html",$index,[Text.UTF8Encoding]::new($false))
foreach($file in 'manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png','icon.svg'){
  Copy-Item -LiteralPath "$root/dist/$file" -Destination "$web/$file"
}
$assets=Get-ChildItem -File -LiteralPath "$root/dist/assets" | Where-Object { $_.Name -match '^index-[A-Za-z0-9_-]+\.(js|css)$' }
if($assets.Count -ne 3 -or @($assets | Where-Object Extension -eq '.js').Count -ne 2){throw 'Expected a fresh browser build'}
foreach($asset in $assets){Copy-Item -LiteralPath $asset.FullName -Destination "$web/assets"}
Copy-Item -LiteralPath "$root/licenses/qrcode-generator.txt" -Destination "$build/assets/qrcode-generator.txt"
foreach($pkg in 'react','react-dom','scheduler','lucide-react','jsqr'){
  Copy-Item -LiteralPath "$root/node_modules/$pkg/LICENSE" -Destination "$build/assets/$pkg.txt"
}
Copy-Item -LiteralPath "$root/public/icon-192.png" -Destination "$build/res/drawable/mybill.png"
[IO.Compression.ZipFile]::ExtractToDirectory("$tools/aapt2.jar","$build/aapt")
Invoke-BuildStep "$build/aapt/aapt2.exe" @('compile','--dir',"$build/res",'-o',"$build/resources.zip")
Invoke-BuildStep "$build/aapt/aapt2.exe" @('link','-I',"$tools/android.jar",'--manifest',"$root/android/AndroidManifest.xml",'-A',"$build/assets",'-o',"$build/base.apk","$build/resources.zip")
Invoke-BuildStep "$bin/javac.exe" @('--release','11','-encoding','UTF-8','-classpath',"$tools/android.jar",'-d',"$build/classes","$root/android/LanClient.java","$root/android/DirectWifi.java","$root/android/BackupFiles.java","$root/android/MainActivity.java")
Invoke-BuildStep "$bin/jar.exe" @('--create','--file',"$build/code.jar",'-C',"$build/classes",'.')
Invoke-BuildStep "$bin/java.exe" @('-cp',"$tools/r8.jar",'com.android.tools.r8.D8','--min-api','28','--release','--lib',"$tools/android.jar",'--output',"$build/dex","$build/code.jar")
Invoke-BuildStep "$bin/javac.exe" @('-encoding','UTF-8','-classpath',"$tools/apksig.jar",'-d',"$build/helpers","$root/android/tools/BuildTestApk.java")
Invoke-BuildStep "$bin/javac.exe" @('-encoding','UTF-8','-d',"$build/probe","$root/android/LanClient.java","$root/tests/TransportProbe.java")
Invoke-BuildStep "$bin/java.exe" @('-cp',"$build/probe",'personal.mybill.localtest.TransportProbe')
$sign="$tools/local-test-signing"
[void][IO.Directory]::CreateDirectory($sign)
if(!(Test-Path -LiteralPath "$sign/local.p12")){
  if(!(Test-Path -LiteralPath "$sign/password")){[IO.File]::WriteAllText("$sign/password",[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)))}
  Invoke-BuildStep "$bin/keytool.exe" @('-genkeypair','-alias','local-test','-keyalg','RSA','-keysize','3072','-validity','3650','-keystore',"$sign/local.p12",'-storetype','PKCS12','-storepass:file',"$sign/password",'-dname','CN=MyBill Local Fictional Test','-noprompt')
}
Invoke-BuildStep "$bin/java.exe" @('-cp',"$build/helpers;$tools/apksig.jar",'BuildTestApk',"$build/base.apk","$build/dex/classes.dex","$sign/local.p12","$sign/password","$build/verified.apk")
$report=& "$build/aapt/aapt2.exe" dump badging "$build/verified.apk"
if($LASTEXITCODE -or ($report -join ' ') -notmatch "name='personal.mybill.localtest'" -or ($report -join ' ') -notmatch "versionName='$version'"){throw 'Unexpected APK metadata'}
$report|Where-Object {$_ -match '^(package|application-label:|minSdkVersion|targetSdkVersion|launchable-activity|uses-permission:)'}
$rights=@($report|Where-Object {$_ -match '^uses-permission:'})
$expectedRights=@('ACCESS_NETWORK_STATE','ACCESS_WIFI_STATE','CAMERA','CHANGE_NETWORK_STATE','INTERNET','NEARBY_WIFI_DEVICES')
$actualRights=@($rights | ForEach-Object { if($_ -notmatch "name='android\.permission\.([A-Z_]+)'"){throw 'Unexpected permission'}; $Matches[1] })
if($actualRights.Count -ne $expectedRights.Count -or (Compare-Object $actualRights $expectedRights)){throw 'Unexpected permission set'}
Invoke-BuildStep 'node' @("$root/tests/android.ts","$build/verified.apk")
Copy-Item -LiteralPath "$build/verified.apk" -Destination $Destination
[IO.File]::WriteAllText("$Destination.sha256",(Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash.ToLowerInvariant(),[Text.Encoding]::ASCII)
[IO.File]::WriteAllText("$tools/latest",$build)
Get-FileHash -LiteralPath $Destination | Select-Object Path,Hash
