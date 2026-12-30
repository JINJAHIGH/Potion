$ErrorActionPreference = "Stop"
$OutputEncoding = [Console]::InputEncoding
Set-Location (Split-Path $PSScriptRoot)
$test = Join-Path $PWD ".work/mock"
New-Item -ItemType Directory $test -Force | Out-Null
Copy-Item WebView2SsoTest.csproj,packages.lock.json,Upload.cs,upload.js $test
Copy-Item tests/Fixture.cs.txt "$test/Fixture.cs"
(Get-Content Program.cs -Raw -Encoding UTF8).Replace('var core = browser.CoreWebView2;', 'var core = browser.CoreWebView2; Fixture.Install(core, environment, this);') |
    Set-Content "$test/Program.cs" -Encoding UTF8
Set-Location $test
dotnet build -c Release --disable-build-servers -warnaserror
if ($LASTEXITCODE) { throw "Build failed" }
$env:WEBVIEW2_USER_DATA_FOLDER="$test/profile"
$file="$test/試験 #1%.md"
[IO.File]::WriteAllBytes($file,[byte[]](0,255,1,2))
$url="https://example.sharepoint.com/sites/demo/Documents/Forms/AllItems.aspx?id=%2Fsites%2Fdemo%2FDocuments%2F%E8%B3%87%E6%96%99"
foreach ($caseName in 'success','duplicate','denied','mismatch','wrongSize','login','large') {
    $env:CASE=$caseName
    if ($caseName -eq 'large') {
        $buffer=[byte[]](0,255,1,2) * 1024
        $stream=[IO.File]::Create($file)
        try { for ($i=0;$i -lt 2560;$i++) { $stream.Write($buffer,0,4096) } }
        finally { $stream.Dispose() }
    }
    $result=@($url,'http://127.0.0.1:1/',$file,'y') | & .\bin\Release\net8.0-windows\win-x86\WebView2SsoTest.exe
    $result
    $expected=@{success='アップロード成功';login='アップロード成功';large='アップロード成功';duplicate='同名ファイルがある';denied='HTTP 403';mismatch='フォルダ確認に失敗';wrongSize='保存結果の確認に失敗'}
    if (!($result -match $expected[$caseName]) -or
        @($result -match '/Files/AddUsingPath').Count -ne [int]($caseName -in 'success','wrongSize','login','large')) { throw $caseName }
}
