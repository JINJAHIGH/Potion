function Initialize-BuildEncoding {
    [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
    $script:OutputEncoding=[Console]::OutputEncoding
    $env:PYTHONUTF8='1'
    $env:PYTHONIOENCODING='utf-8'
}

function Write-BuildMessage([string]$Message, [ConsoleColor]$Color='White') {
    Add-Content -LiteralPath $ログ -Value $Message -Encoding UTF8
    Write-Host $Message -ForegroundColor $Color
}
