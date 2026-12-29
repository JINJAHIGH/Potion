"""利用者が選んだときだけ、スタートアップにランチャーのショートカットを置く。"""
import os
import subprocess
import sys
from pathlib import Path

from . import release

# フォルダーのリダイレクトにも従う。照会だけではフォルダーを作らない。
_FOLDER = "[Environment]::GetFolderPath('Startup', 'DoNotVerify')"
_SCRIPT = r'''
$ErrorActionPreference = 'Stop'
if (!$folder) { throw 'Startup unavailable' }
$path = [IO.Path]::Combine($folder, 'Potion.lnk')
$target = [IO.Path]::GetFullPath($env:POTION_TARGET)
$action = $env:POTION_ACTION
$active = Test-Path -LiteralPath $path
if ($active) {
    $item = Get-Item -LiteralPath $path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 2 }
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
    if ($shortcut.Arguments -or ![StringComparer]::OrdinalIgnoreCase.Equals($shortcut.TargetPath, $target)) { exit 2 }
    if ($action -eq 'disable') {
        [IO.File]::Delete($path)
        $active = $false
    }
} elseif ($action -eq 'enable') {
    if (![IO.File]::Exists($target)) { exit 3 }
    [void][IO.Directory]::CreateDirectory($folder)
    $stage = [IO.Path]::Combine($folder, [Guid]::NewGuid().ToString('N') + '.lnk')
    try {
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($stage)
        $shortcut.TargetPath = $target
        $shortcut.WorkingDirectory = [IO.Path]::GetDirectoryName($target)
        $shortcut.Description = 'Potion'
        $shortcut.Save()
        [IO.File]::Move($stage, $path)
        $active = $true
    } finally { [IO.File]::Delete($stage) }
}
[Console]::WriteLine([int]$active)
'''


def startup(enabled=None):
    """状態の照会は読み取り専用。同名の別の起動先には触れない。"""
    if enabled is not None and type(enabled) is not bool:
        raise ValueError('起動の指定が不正です。')
    if not getattr(sys, 'frozen', False):
        raise ValueError('配布用のPotion.exeから設定できます。')
    shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    action = {None: 'read', True: 'enable', False: 'disable'}[enabled]
    env = {**os.environ, 'POTION_TARGET': str(release.launcher_path()), 'POTION_ACTION': action}
    try:
        result = subprocess.run([str(shell), '-NoProfile', '-NonInteractive', '-STA',
                                 '-Command', '$folder = ' + _FOLDER + _SCRIPT],
                                capture_output=True, timeout=15, env=env,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode == 2:
            raise ValueError('スタートアップのPotion.lnkに別の起動先が登録されています。')
        if result.returncode == 3:
            raise ValueError('起動先のPotion.exeが見つかりません。配布先を確認してください。')
        result.check_returncode()
        return {'enabled': result.stdout.strip() == b'1'}
    except (OSError, subprocess.SubprocessError):
        raise ValueError('Windowsのスタートアップ設定にアクセスできません。') from None
