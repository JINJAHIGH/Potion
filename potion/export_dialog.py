"""書出すたびにWindowsの保存ダイアログで出力先を選ぶ。"""
import json
import os
import subprocess
import threading
from pathlib import Path
_picker=threading.Lock()

def choose_export(filename):
    if not _picker.acquire(False):raise ValueError('書出し先の選択画面が既に開いています。')
    script=r'''
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$dialog=New-Object System.Windows.Forms.SaveFileDialog
$dialog.Filter='すべてのファイル|*.*'
$dialog.FileName=$env:POTION_EXPORT_NAME
$dialog.OverwritePrompt=$true
$dialog.CheckPathExists=$true
$dialog.Title='Potion - 書出し先を選択'

$dialog.RestoreDirectory=$true
$owner=New-Object System.Windows.Forms.Form
$owner.Text='Potion - 書出し先'
$owner.TopMost=$true
$owner.ShowInTaskbar=$false
$owner.Opacity=0
$owner.Show()
$owner.Activate()
try { if($dialog.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK){@{path=$dialog.FileName}|ConvertTo-Json -Compress}else{'{}'} } finally {$dialog.Dispose();$owner.Close();$owner.Dispose()}
'''
    try:
        executable=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
        result=subprocess.run([str(executable),'-NoProfile','-NonInteractive','-STA','-Command',script],capture_output=True,encoding='utf-8',timeout=120,creationflags=subprocess.CREATE_NO_WINDOW,check=True,env={**os.environ,'POTION_EXPORT_NAME':filename})
        return json.loads(result.stdout.lstrip('\ufeff')).get('path')
    except (subprocess.SubprocessError,ValueError):raise ValueError('書出し先の選択を完了できませんでした。') from None
    finally:_picker.release()
