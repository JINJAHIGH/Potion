function Resolve-BuildNode([string]$Node='') {
    if($Node) {
        if(-not (Test-Path -LiteralPath $Node -PathType Leaf) -or [IO.Path]::GetFileName($Node) -ne 'node.exe') {
            throw '指定したnode.exeが見つかりません。-Nodeには導入済みのnode.exeのパスを指定してください。'
        }
        $Node=(Resolve-Path -LiteralPath $Node).ProviderPath
    } else {
        $folders=@(
            Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue |
                ForEach-Object { Split-Path -Parent $_.Source }
            if($env:ProgramFiles) { Join-Path $env:ProgramFiles 'nodejs' }
            if(${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} 'nodejs' }
            if($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs/nodejs'; Join-Path $env:LOCALAPPDATA 'nodejs' }
        )
        foreach($folder in $folders) {
            $candidate=Join-Path $folder 'node.exe'
            if(Test-Path -LiteralPath $candidate -PathType Leaf) {
                # 他アプリ付属のnpmを含まないランタイムより、完全な導入先を優先する。
                if(-not $Node) { $Node=(Resolve-Path -LiteralPath $candidate).ProviderPath }
                if(Test-Path -LiteralPath (Join-Path $folder 'npm.cmd') -PathType Leaf) {
                    $Node=(Resolve-Path -LiteralPath $candidate).ProviderPath
                    break
                }
            }
        }
    }
    if(-not $Node) {
        throw 'ビルドにはNode.jsとnpmが必要です。会社で許可された方法でNode.js（LTS・npmを含む）を導入し、端末を開き直してください。導入済みなら -Node "C:\導入先\node.exe" を指定してください。配布済みPotion.exeの利用には不要です。'
    }
    $folder=Split-Path -Parent $Node
    $npm=Join-Path $folder 'npm.cmd'
    if(-not (Test-Path -LiteralPath $npm -PathType Leaf)) {
        throw "Node.jsは見つかりましたが、同じフォルダーにnpm.cmdがありません: $folder 。npmを含むNode.jsを修復・再導入するか、-Nodeでnpmを含む導入先を指定してください。"
    }
    # npmのスクリプトからも同じNode.jsを使う。OSのPATHは変更しない。
    $env:PATH=$folder+';'+$env:PATH
    return [pscustomobject]@{ Node=$Node; Npm=$npm }
}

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
