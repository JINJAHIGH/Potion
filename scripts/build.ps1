[CmdletBinding()]
param([ValidateSet('Release','Development','')][string]$Mode='', [Alias('Python指定')][string]$Python='python', [switch]$Yes, [switch]$StageOnly, [switch]$BrowserTests, [switch]$FullTests, [switch]$Clean)
$ErrorActionPreference='Stop'
$ビルド時計=[Diagnostics.Stopwatch]::StartNew()
. (Join-Path $PSScriptRoot 'build_tools.ps1')
$ルート=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $ルート
Initialize-BuildEncoding
if(-not $Mode) { $選択=Read-Host '0 リリース（Enter） / 1 開発用'; $Mode=if($選択 -eq '1'){'Development'}else{'Release'} }
if(Test-Path -LiteralPath $Python -PathType Leaf) {
    $Python=(Resolve-Path -LiteralPath $Python).ProviderPath
} elseif($Python -eq 'python') {
    $Python=(Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
} elseif($Python -match '^3\.\d+$') {
    $選択Python=& py "-$Python" -c 'import sys; print(sys.executable)'
    if($LASTEXITCODE -ne 0) { throw '指定したPythonがありません。' }
    $Python=$選択Python.Trim()
} else { throw 'Pythonには実行ファイルのパス、python、または3.12等のバージョンを指定してください。' }
$env:POTION_PYTHON=$Python
if(-not $Yes -and (Read-Host "Potion $Mode ビルドを実行しますか？ [y/N]") -notmatch '^[yY]$') { exit 130 }
$ログ先=Join-Path $ルート 'build/logs'
Initialize-BuildLog $ログ先
function 工程を実行([string]$説明,[int]$率,[string]$実行,[string[]]$引数) {
    Write-Progress -Activity "Potion ビルド" -Status $説明 -PercentComplete $率
    Write-BuildMessage ("[{0}{1}] {2}% {3}" -f ('■' * [int]($率/5)),('□' * (20-[int]($率/5))),$率,$説明) Cyan
    $code=Invoke-BuildProcess $実行 $引数
    if($code -ne 0) { throw "$説明 に失敗しました（終了コード $code）。" }
}
try {
    $対象EXE=[IO.Path]::GetFullPath((Join-Path $ルート 'dist/Potion.exe'))
    if(-not $StageOnly -and @(Get-Process Potion -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $対象EXE }).Count -gt 0) {
        throw 'dist/Potion.exeが起動中です。保存してメニューから終了してください。旧版を残す場合は -StageOnly でbuild/packageに作成できます。'
    }
    if($ルート.StartsWith('\\')) { throw '共有フォルダー上のビルドはビルド実行_開発用.batまたはビルド実行_リリース用.batから開始してください。一時ドライブを利用してUNCパスでのCMD実行を避けます。' }
    工程を実行 'Python環境の確認' 1 $Python @('scripts/check_dependencies.py','--environment-only')
    工程を実行 '必須資材の確認' 1 $Python @('scripts/check_build_sources.py')
    $依存確認=@('scripts/check_dependencies.py')
    if($BrowserTests){$依存確認+='--browser-tests'}
    $依存済み=(Invoke-BuildProcess $Python $依存確認) -eq 0
    if(-not $依存済み) {
    $計画パス=[IO.Path]::ChangeExtension($ログ,'.pip.json')
    $依存ファイル=if($BrowserTests){'requirements-test.txt'}else{'requirements-build.txt'}
    工程を実行 '依存ライブラリの導入計画' 3 $Python @('-m','pip','--disable-pip-version-check','--no-input','install','--dry-run','--quiet','--report',$計画パス,'-r',$依存ファイル)
    $計画=Get-Content -LiteralPath $計画パス -Raw -Encoding UTF8 | ConvertFrom-Json
    $導入対象=@(foreach($項目 in $計画.install) { '{0}=={1}' -f $項目.metadata.name,$項目.metadata.version })
    if($導入対象.Count -gt 0) {
        Write-Host ($導入対象 -join "`n")
        if(-not $Yes -and (Read-Host '上記の固定依存を導入しますか？ [y/N]') -notmatch '^[yY]$') { exit 130 }
        工程を実行 '固定依存の導入' 4 $Python (@('-m','pip','--disable-pip-version-check','--no-input','install','--no-deps')+$導入対象)
    }
    }
    if($Mode -eq 'Release') { 工程を実行 '配布先の確認' 2 $Python @('-m','potion.release','check') }
    $依存確認=@('scripts/check_dependencies.py')
    if($BrowserTests){$依存確認+='--browser-tests'}
    工程を実行 '固定依存の確認' 5 $Python $依存確認
    工程を実行 '依存関係の確認' 10 $Python @('-m','pip','check')
    工程を実行 '画面資材の作成' 15 $Python @('scripts/build_assets.py')
    if($FullTests){工程を実行 '保存と終了の試験' 25 $Python @('scripts/test_unit.py')}
    else { Write-BuildMessage 'Python全件試験・EXE変換試験: 未実施（-FullTests で実行）' Yellow }
    if($BrowserTests){工程を実行 'Edgeの編集試験' 40 $Python @('scripts/test_browser.py')}
    else { Write-BuildMessage 'Edgeの画面試験: 未実施（通常ビルドでは省略。実行する場合は -BrowserTests を指定）' Yellow }
    $packageArgs=@('scripts/build.py','--mode',$Mode)
    if($FullTests){$packageArgs+=@('--full-tests','--unit-tests-passed')}
    if($Clean){$packageArgs+='--clean'}
    if($BrowserTests){$packageArgs+='--browser-tests-passed'}
    if($StageOnly){$packageArgs+='--stage-only'}
    $packageLabel=if($StageOnly){'検証用EXE作成'}else{'EXE・ランチャー・ZIP作成'}
    工程を実行 $packageLabel 60 $Python $packageArgs
    $resultPath=if($StageOnly){"build/package/Potion.exe（dist未更新）"}else{"dist/Potion.exe"}
    Write-BuildMessage '[■■■■■■■■■■■■■■■■■■■■] 100% 完了' Green
    Write-Host "`n完了: $resultPath`nログ: $ログ" -ForegroundColor Green
    if(-not $BrowserTests){Write-BuildMessage 'このビルドではEdgeの画面試験を実施していません。' Yellow}
    exit 0
} catch { Write-BuildMessage "`n失敗: $($_.Exception.Message)`nログ: $ログ" Red; exit 1 }

finally {
    $ビルド時計.Stop()
    Write-Progress -Activity 'Potion ビルド' -Completed
    Write-BuildMessage ('処理時間: {0:00}:{1:00}:{2:00}（{3:N1}秒）' -f [int][Math]::Floor($ビルド時計.Elapsed.TotalHours),$ビルド時計.Elapsed.Minutes,$ビルド時計.Elapsed.Seconds,$ビルド時計.Elapsed.TotalSeconds) Cyan
}
