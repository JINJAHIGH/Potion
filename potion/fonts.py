"""フォント選択欄を初めて開くときだけ、Windowsの書体名を列挙する。"""
import os
from pathlib import Path
import subprocess


def valid_family(name):
    return (isinstance(name, str) and 0 < len(name) <= 128 and name.isprintable()
            and name.strip() == name and not name.startswith('@')
            and not any(c in name for c in '"\\;{}'))


def installed_fonts():
    if os.name != 'nt':
        return []
    executable = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    script = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
Add-Type -AssemblyName System.Drawing
$fonts = [System.Drawing.Text.InstalledFontCollection]::new()
try {
    foreach ($family in $fonts.Families) {
        try { $family.Name } finally { $family.Dispose() }
    }
} finally { $fonts.Dispose() }
"""
    try:
        result = subprocess.run([str(executable), '-NoProfile', '-NonInteractive', '-Command', script],
                                capture_output=True, timeout=15, check=True, encoding='utf-8-sig',
                                creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, subprocess.SubprocessError, UnicodeError):
        raise ValueError('Windowsのフォント一覧を取得できませんでした。') from None
    names = {name for name in result.stdout.splitlines() if valid_family(name)}
    return sorted(names, key=str.casefold)
