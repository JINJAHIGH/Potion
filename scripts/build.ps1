# Windows PowerShell 5.1 / PowerShell 7。UTF-8 BOMで保存する。
[CmdletBinding()]
param(
    [ValidateSet('Release','Development','')][string]$Mode='',
    [Alias('Python指定')][string]$Python='python',
    [switch]$Yes, [switch]$StageOnly, [switch]$FullTests, [switch]$Clean, [switch]$PauseOnExit
)
$ErrorActionPreference='Stop'
$ルート=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $ルート
try {
    if(-not $Mode) {
        if([Console]::IsInputRedirected){ throw '非対話実行では -Mode Development または -Mode Release を指定してください。' }
        $選択=Read-Host '0 リリース（Enter） / 1 開発用'
        $Mode=if($選択 -eq '1'){'Development'}elseif($選択 -in @('', '0')){'Release'}else{exit 130}
    }
    if(Test-Path -LiteralPath $Python -PathType Leaf) {
        $Python=(Resolve-Path -LiteralPath $Python).ProviderPath
    } elseif($Python -eq 'python') {
        $Python=(Get-Command python -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    } elseif($Python -match '^3\.\d+$') {
        $選択Python=& py "-$Python" -c 'import sys; print(sys.executable)'
        if($LASTEXITCODE -ne 0) { throw '指定したPythonがありません。' }
        $Python=$選択Python.Trim()
    } else { throw 'Pythonには実行ファイルのパス、python、または3.12等のバージョンを指定してください。' }

    # 端末のコードページを変えず、Pythonから直接表示する。パイプのUTF-8は子側で指定する。
    $env:POTION_PYTHON=$Python
    $Mode=if($Mode -eq 'Release'){'Release'}else{'Development'}
    $引数=@('-X','utf8','-u','scripts/build.py','--prepare','--mode',$Mode)
    if($Yes){$引数+='--yes'}
    if($StageOnly){$引数+='--stage-only'}
    if($FullTests){$引数+='--full-tests'}
    if($Clean){$引数+='--clean'}
    if($PauseOnExit){$引数+='--pause'}
    $対象EXE=[IO.Path]::GetFullPath((Join-Path $ルート 'dist/Potion.exe'))
    if(-not $StageOnly -and @(Get-Process Potion -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $対象EXE }).Count -gt 0) {
        $引数+='--in-use'
    }
    & $Python @引数
    $終了コード=$LASTEXITCODE
} catch {
    Write-Host "ビルダーを起動できません。$($_.Exception.Message)" -ForegroundColor Red
    if($PauseOnExit -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected) {
        [void](Read-Host 'Enter キーで閉じます')
    }
    $終了コード=1
} finally {
    Pop-Location
}
exit $終了コード
