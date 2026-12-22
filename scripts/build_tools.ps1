function Initialize-BuildEncoding {
    # ホストのコードページと、パイプで交換するUTF-8を分ける。
    $script:OutputEncoding=[Console]::OutputEncoding
    $env:PYTHONUTF8='1'
    $env:PYTHONIOENCODING='utf-8'
}

function ConvertTo-BuildArgument([AllowEmptyString()][string]$Value) {
    '"'+(($Value -replace '(\\*)"','$1$1\"') -replace '(\\+)$','$1$1')+'"'
}

function Invoke-BuildProcess([string]$Executable, [string[]]$Arguments) {
    $start=[Diagnostics.ProcessStartInfo]::new()
    $start.FileName=$Executable
    $start.Arguments=(@($Arguments | ForEach-Object { ConvertTo-BuildArgument $_ }) -join ' ')
    $start.WorkingDirectory=(Get-Location).ProviderPath
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.RedirectStandardOutput=$true
    $start.RedirectStandardError=$true
    $start.StandardOutputEncoding=[Text.UTF8Encoding]::new($false,$true)
    $start.StandardErrorEncoding=[Text.UTF8Encoding]::new($false,$true)
    $start.EnvironmentVariables['PYTHONUTF8']='1'
    $start.EnvironmentVariables['PYTHONIOENCODING']='utf-8'
    $start.EnvironmentVariables['PYTHONUNBUFFERED']='1'
    $process=[Diagnostics.Process]::new()
    $process.StartInfo=$start
    $started=$false
    try {
        [void]$process.Start()
        $started=$true
        $readers=@($process.StandardOutput,$process.StandardError)
        $pending=@($readers[0].ReadLineAsync(),$readers[1].ReadLineAsync())
        while($null -ne $pending[0] -or $null -ne $pending[1]) {
            $received=$false
            foreach($index in 0,1) {
                if($null -ne $pending[$index] -and $pending[$index].IsCompleted) {
                    $line=$pending[$index].GetAwaiter().GetResult()
                    if($null -eq $line) { $pending[$index]=$null }
                    else { Write-BuildMessage $line; $pending[$index]=$readers[$index].ReadLineAsync() }
                    $received=$true
                }
            }
            if(-not $received) { Start-Sleep -Milliseconds 10 }
        }
        $process.WaitForExit()
        return $process.ExitCode
    } catch {
        if($started -and -not $process.HasExited) { try { $process.Kill() } catch {} }
        throw
    } finally { $process.Dispose() }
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
