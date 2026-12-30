$ErrorActionPreference = "Stop"
$OutputEncoding = [Console]::InputEncoding
Set-Location (Split-Path $PSScriptRoot)
$test = Join-Path $PWD ".work/mock"
New-Item -ItemType Directory $test -Force | Out-Null
Copy-Item WebView2SsoTest.csproj,packages.lock.json,Upload.cs,upload.js,Connection.cs,read.js $test
Copy-Item tests/Fixture.cs.txt "$test/Fixture.cs"
(Get-Content Program.cs -Raw -Encoding UTF8).Replace('Clipboard.SetText(link);','Fixture.Copy(link);').Replace('var core = browser.CoreWebView2;', 'var core = browser.CoreWebView2; Fixture.Install(core, environment, this);') |
    Set-Content "$test/Program.cs" -Encoding UTF8
(Get-Content TextReaderWindow.cs -Raw -Encoding UTF8).Replace('bool reading = false;', 'Fixture.Install(core, environment, this); bool reading = false;') |
    Set-Content "$test/TextReaderWindow.cs" -Encoding UTF8
Set-Location $test
dotnet build -c Release --disable-build-servers -warnaserror
if ($LASTEXITCODE) { throw "Build failed" }
$env:WEBVIEW2_USER_DATA_FOLDER="$test/profile"
$file="$test/試験 #1%.md"
[IO.File]::WriteAllBytes($file,[byte[]](0,255,1,2))
$url="https://example.sharepoint.com/sites/demo/Documents/Forms/AllItems.aspx?id=%2Fsites%2Fdemo%2FDocuments%2F%E8%B3%87%E6%96%99"
foreach ($caseName in 'success','duplicate','denied','mismatch','wrongSize','stale','fallback','foreign','scope','shareDenied','busy','login','large') {
    $env:CASE=$caseName
    if ($caseName -eq 'large') {
        $buffer=[byte[]](0,255,1,2) * 1024
        $stream=[IO.File]::Create($file)
        try { for ($i=0;$i -lt 2560;$i++) { $stream.Write($buffer,0,4096) } }
        finally { $stream.Dispose() }
    }
    $result=@($url,'http://127.0.0.1:1/',$file,'y') | & .\bin\Release\net8.0-windows\win-x86\WebView2SsoTest.exe
    $result
    $failure=@{denied='HTTP 403';mismatch='フォルダ確認に失敗';wrongSize='保存結果の確認に失敗';stale='保存結果の確認に失敗'}
    $posts = @($result -match '/Files/AddUsingPath').Count
    if ($posts -ne [int]($caseName -notin 'denied','mismatch')) { throw "POST $caseName" }
    if ($failure.ContainsKey($caseName)) {
        if (!($result -match $failure[$caseName]) -or ($result -match '^COPY |アップロード成功')) { throw $caseName }
        continue
    }
    if (!($result -match 'アップロード成功') -or !($result -match 'ファイルID +test-id') -or
        !($result -match '更新日時 +2026-12-30') -or !($result -match 'ETag +new')) { throw $caseName }
    if ($caseName -eq 'duplicate' -and !($result -match 'バージョン +2.0')) { throw 'overwrite' }
    $link = 'https://example.sharepoint.com/:t:/s/demo/test?e=abc'
    if ($caseName -in 'foreign','scope','shareDenied') {
        if (!($result -match '共有リンク取得失敗') -or ($result -match '^COPY |^https://')) { throw $caseName }
        continue
    }
    if ($result -cnotcontains $link) { throw "URL $caseName" }
    if ($caseName -eq 'busy') {
        if (!($result -match 'コピーできませんでした')) { throw 'clipboard' }
    } elseif ($result -cnotcontains "COPY $link") { throw "copy $caseName" }
}
dotnet build -p:Reader=true -c Release --disable-build-servers -warnaserror
if ($LASTEXITCODE) { throw "Reader build failed" }
foreach ($mode in 'read','readDirect','read932','readUtf16','readDenied','readBinary') {
    $env:CASE=$mode
    $source = if ($mode -eq 'readDirect') {
        'https://example.sharepoint.com/sites/demo/Documents/%E8%B3%87%E6%96%99/%E8%A9%A6%E9%A8%93%20%231%25.md'
    } else { $link }
    $result=@($source,'http://127.0.0.1:1/') | & .\bin\Release\net8.0-windows\win-x86\SharePointTextReader.exe
    $expected=@{read='最終行';readDirect='最終行';read932='あ';readUtf16='あ';readDenied='HTTP 403';readBinary='バイナリ'}
    if (!($result -match $expected[$mode])) { $result | Select-Object -First 4; throw $mode }
    Write-Output "PASS $mode"
}
