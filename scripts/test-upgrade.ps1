# Open only disposable installations with fictitious data.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
foreach ($version in '0.1.0', '0.2.0', '0.3.0') {
    $product = if ($version -eq '0.3.0') { 'MyBill' } else { 'Bill' }
    $old = Join-Path $root "release/$product-$version-local.zip"
    if (!(Test-Path -LiteralPath $old)) { throw "The v$version package is required for this test." }
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('bill-upgrade-' + [guid]::NewGuid().ToString('N'))
    Expand-Archive -LiteralPath $old -DestinationPath $temp
    & node (Join-Path $root 'tests/ui-upgrade.ts') $temp $version
    if ($LASTEXITCODE -ne 0) { throw "UI upgrade self-test from $version failed." }
}
