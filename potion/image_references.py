"""利用者が選択した画像だけを参照する。任意パスを受け取るAPIは設けない。"""
import base64
import json
import os
import re
import subprocess
import threading
from pathlib import Path
from uuid import uuid4
from .filesystem import inspect_path, ensure_directories
from .storage import atomic_write, image_info, MAX_IMAGE

_picker=threading.Lock()

def choose_image():
    if not _picker.acquire(False):raise ValueError('画像の選択画面が既に開いています。')
    script=r'''
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$dialog=New-Object System.Windows.Forms.OpenFileDialog
$dialog.Filter='PNG/JPEG|*.png;*.jpg;*.jpeg'
$dialog.Title='Potion - 参照する画像を選択'
$dialog.Multiselect=$false
$dialog.RestoreDirectory=$true
try { if($dialog.ShowDialog() -eq [Windows.Forms.DialogResult]::OK){@{path=$dialog.FileName}|ConvertTo-Json -Compress}else{'{}'} } finally {$dialog.Dispose()}
'''
    try:
        executable=Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe'
        result=subprocess.run([str(executable),'-NoProfile','-NonInteractive','-STA','-Command',script],capture_output=True,encoding='utf-8',timeout=120,creationflags=subprocess.CREATE_NO_WINDOW,check=True)
        return json.loads(result.stdout.lstrip('\ufeff')).get('path')
    except (subprocess.SubprocessError,ValueError):raise ValueError('画像の選択を完了できませんでした。') from None
    finally:_picker.release()


def read_image(path):
    path=Path(path);info=inspect_path(path)
    if not info['file'] or info['reparse'] or info['length']>MAX_IMAGE or path.suffix.lower() not in ('.png','.jpg','.jpeg'):raise ValueError('参照先のPNG/JPEG画像を開けません。')
    with path.open('rb') as stream:data=stream.read(MAX_IMAGE+1)
    mime='png' if path.suffix.lower()=='.png' else 'jpeg'
    uri='data:image/'+mime+';base64,'+base64.b64encode(data).decode();_,size=image_info(uri)
    return uri,size

class ImageReferences:
    def __init__(self,store):self.store=store;self.path=store.root/'image-references.json'
    def read(self):
        info=inspect_path(self.path)
        if not info['exists']:return {}
        if info['reparse'] or not info['file'] or info['length']>2_000_000:raise ValueError('画像参照一覧を開けません。')
        value=json.loads(self.path.read_bytes())
        if not isinstance(value,dict) or set(value)!={'version','items'} or value['version']!=1 or not isinstance(value['items'],dict):raise ValueError('未知の画像参照一覧です。')
        for key,path in value['items'].items():
            if not re.fullmatch('potion-file:[0-9a-f]{32}',key) or not isinstance(path,str) or not Path(path).is_absolute():raise ValueError('画像参照の形式が不正です。')
        return value['items']
    def register(self,path):
        uri,size=read_image(path)
        with self.store.lock:
            items=self.read()
            if len(items)>=5000:raise ValueError('画像参照が上限に達しました。')
            key='potion-file:'+uuid4().hex;items[key]=str(Path(path).absolute())
            atomic_write(self.path,json.dumps({'version':1,'items':items},ensure_ascii=False).encode('utf-8'))
        return {'key':key,'uri':uri,'reference':items[key],'width':size[0]}
    def choose(self):
        path=choose_image()
        return self.register(path) if path else {'cancelled':True}
    def previews(self,document):
        requested=set()
        def walk(node):
            if node['type']=='image' and node.get('attrs',{}).get('src','').startswith('potion-file:'):requested.add(node['attrs']['src'])
            for child in node.get('content',[]):walk(child)
        walk(document)
        if not requested:return {}
        try:items=self.read()
        except (ValueError,OSError):return {}
        result={};total=0
        for key in requested:
            if key not in items:continue
            try:
                uri,_=read_image(items[key]);total+=len(uri)
                if total<=24*1024*1024:result[key]=uri
            except (ValueError,OSError):continue
        return result
