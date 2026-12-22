function Initialize-BuildEncoding {
    # ホストのコードページを変えず、Pythonの標準入出力だけを合わせる。
    $script:OutputEncoding=[Console]::OutputEncoding
    $env:PYTHONUTF8='1'
    $env:PYTHONIOENCODING='cp'+[Console]::OutputEncoding.CodePage+':backslashreplace'
}

function Add-BuildLogLine([string]$Path, [string]$Message) {
    # Add-Contentの既存内容読取りを避け、書込み専用で追記する。
    $stream=[IO.File]::Open($Path,[IO.FileMode]::Append,[IO.FileAccess]::Write,[IO.FileShare]::ReadWrite)
    try {
        $bytes=[Text.UTF8Encoding]::new($false).GetBytes($Message+[Environment]::NewLine)
        $stream.Write($bytes,0,$bytes.Length)
    } finally { $stream.Dispose() }
}

function Initialize-BuildLog([string]$Directory) {
    $script:BuildLogDisabled=$false
    $script:BuildFallbackUsed=$false
    $script:ログ=Join-Path $Directory ('build_'+(Get-Date -Format 'yyyyMMdd_HHmmss_fff')+'_'+$PID+'.log')
    try { [void][IO.Directory]::CreateDirectory($Directory) }
    catch { Write-BuildMessage ('ログ用フォルダーを作成できません: '+$_.Exception.Message) Yellow }
}

function Write-BuildMessage([string]$Message, [ConsoleColor]$Color='White') {
    # ログ保存の失敗で、元のビルドエラーの画面表示まで失わない。
    Write-Host $Message -ForegroundColor $Color
    if($script:BuildLogDisabled) { return }
    try { Add-BuildLogLine $ログ $Message; return } catch { $logError=$_.Exception.Message }
    if(-not $script:BuildFallbackUsed) {
        $script:BuildFallbackUsed=$true
        try {
            if(-not $env:LOCALAPPDATA -or -not [IO.Path]::IsPathRooted($env:LOCALAPPDATA)) { throw 'LOCALAPPDATAを取得できません。' }
            $localDirectory=Join-Path $env:LOCALAPPDATA 'Potion/build-logs'
            [void][IO.Directory]::CreateDirectory($localDirectory)
            $script:ログ=Join-Path $localDirectory ('build_'+(Get-Date -Format 'yyyyMMdd_HHmmss_fff')+'_'+$PID+'.log')
            $warning='ログの追記に失敗したため、以降はローカルに保存します: '+$script:ログ
            Add-BuildLogLine $script:ログ ($warning+[Environment]::NewLine+$logError+[Environment]::NewLine+$Message)
            Write-Host $warning -ForegroundColor Yellow
            return
        } catch { $logError=$_.Exception.Message }
    }
    $script:BuildLogDisabled=$true
    Write-Host ('ログを保存できません。画面の出力をご確認ください: '+$logError) -ForegroundColor Yellow
}
