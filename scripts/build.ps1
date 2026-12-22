[CmdletBinding()]
param([ValidateSet('Release','Development','')][string]$Mode='', [Alias('Python指定')][string]$Python='python', [switch]$Yes, [switch]$StageOnly)
$ErrorActionPreference='Stop'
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
[void][IO.Directory]::CreateDirectory($ログ先)
$ログ=Join-Path $ログ先 ('build_'+(Get-Date -Format 'yyyyMMdd_HHmmss')+'.log')
function 工程を実行([string]$説明,[int]$率,[string]$実行,[string[]]$引数) {
    Write-BuildMessage "`n$説明" Cyan
    Write-Progress -Activity 'Potion ビルド' -Status $説明 -PercentComplete $率
    $前の設定=$ErrorActionPreference
    $ErrorActionPreference='Continue'
    try { & $実行 @引数 2>&1 | ForEach-Object {
        $line=if ($_ -is [Management.Automation.ErrorRecord]) { $_.Exception.Message } else { $_ }
        Write-BuildMessage ([string]$line)
    } } finally { $ErrorActionPreference=$前の設定 }
    if($LASTEXITCODE -ne 0) { throw "$説明 に失敗しました（終了コード $LASTEXITCODE）。" }
}
try {
    if($ルート.StartsWith('\\')) { throw '共有フォルダー上のビルドはビルド実行_開発用.batまたはビルド実行_リリース用.batから開始してください。一時ドライブを利用してUNCパスでのCMD実行を避けます。' }
    工程を実行 'Python環境の確認' 1 $Python @('scripts/check_dependencies.py','--environment-only')
    $計画パス=[IO.Path]::ChangeExtension($ログ,'.pip.json')
    工程を実行 '依存ライブラリの導入計画' 3 $Python @('-m','pip','--disable-pip-version-check','--no-input','install','--dry-run','--quiet','--report',$計画パス,'-r','requirements-build.txt')
    $計画=Get-Content -LiteralPath $計画パス -Raw -Encoding UTF8 | ConvertFrom-Json
    $導入対象=@(foreach($項目 in $計画.install) { '{0}=={1}' -f $項目.metadata.name,$項目.metadata.version })
    if($導入対象.Count -gt 0) {
        Write-Host ($導入対象 -join "`n")
        if(-not $Yes -and (Read-Host '上記の固定依存を導入しますか？ [y/N]') -notmatch '^[yY]$') { exit 130 }
        工程を実行 '固定依存の導入' 4 $Python (@('-m','pip','--disable-pip-version-check','--no-input','install','--no-deps')+$導入対象)
    }
    if($Mode -eq 'Release') { 工程を実行 '配布先の確認' 2 $Python @('-m','potion.release','check') }
    工程を実行 '固定依存の確認' 5 $Python @('scripts/check_dependencies.py')
    工程を実行 '依存関係の確認' 10 $Python @('-m','pip','check')
    工程を実行 '画面資材の作成' 15 $Python @('scripts/build_assets.py')
    工程を実行 '保存と終了の試験' 25 $Python @('-m','unittest','discover','-s','tests','-v')
    工程を実行 'Edgeの編集試験' 40 $Python @('scripts/test_browser.py')
    $packageArgs=@('scripts/build.py','--mode',$Mode)
    if($StageOnly){$packageArgs+='--stage-only'}
    $packageLabel=if($StageOnly){'検証用EXE作成'}else{'EXE・ランチャー・ZIP作成'}
    工程を実行 $packageLabel 60 $Python $packageArgs
    $resultPath=if($StageOnly){"build/package/Potion.exe（dist未更新）"}else{"dist/Potion.exe"}
    Write-Host "`n完了: $resultPath`nログ: $ログ" -ForegroundColor Green
    exit 0
} catch { Write-BuildMessage "`n失敗: $($_.Exception.Message)`nログ: $ログ" Red; exit 1 }
finally { Write-Progress -Activity 'Potion ビルド' -Completed }
