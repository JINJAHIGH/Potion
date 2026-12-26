"""書出すたびにWindowsの保存ダイアログで出力先を選ぶ。"""
import json
import os
import subprocess
import threading
from pathlib import Path
_picker=threading.Lock()

def choose_export(filename, *, diagram=False):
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
if ($env:POTION_EXPORT_DIAGRAM -eq '1') {
    $dialog.Title='Potion - 図に名前を付けて保存'
    $dialog.Filter='Mermaid ファイル (*.mmd;*.mermaid)|*.mmd;*.mermaid|PNG 画像 (*.png)|*.png|JPEG 画像 (*.jpg;*.jpeg)|*.jpg;*.jpeg'
    $dialog.FilterIndex=1
    $dialog.AddExtension=$true
    $dialog.DereferenceLinks=$false
    $dialog.add_FileOk({
        param($sender, $eventArgs)
        $ext=[IO.Path]::GetExtension($sender.FileName)
        $valid=switch ($sender.FilterIndex) {
            1 { $ext -in '.mmd','.mermaid' }
            2 { $ext -eq '.png' }
            3 { $ext -in '.jpg','.jpeg' }
        }
        if (-not $valid) {
            $eventArgs.Cancel=$true
            [void][Windows.Forms.MessageBox]::Show('選択したファイルの種類に合わせて拡張子を変更するか、拡張子を省略してください。','Potion')
        }
    })
}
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
        result=subprocess.run([str(executable),'-NoProfile','-NonInteractive','-STA','-Command',script],capture_output=True,encoding='utf-8',timeout=120,creationflags=subprocess.CREATE_NO_WINDOW,check=True,env={**os.environ,'POTION_EXPORT_NAME':filename,'POTION_EXPORT_DIAGRAM':'1' if diagram else '0'})
        return json.loads(result.stdout.lstrip('\ufeff')).get('path')
    except (subprocess.SubprocessError,ValueError):raise ValueError('書出し先の選択を完了できませんでした。') from None
    finally:_picker.release()


def choose_diagram():
    # 拡張子は選択したフィルターに任せ、上書き確認後にパスを書き換えない。
    return choose_export('Mermaid', diagram=True)
