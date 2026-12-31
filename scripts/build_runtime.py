"""他アプリのPATHに依存しない配布ビルド環境。"""
import ast
import os
from pathlib import Path
import re
import sys


def runtime_directories():
    windows=Path(os.environ['SystemRoot'])
    return [windows/'System32',Path(sys.base_prefix),Path(sys.base_prefix)/'DLLs',Path(sys.prefix),windows,windows/'System32/WindowsPowerShell/v1.0']


def build_environment():
    env=dict(os.environ)
    # Windowsの環境変数名は大文字小文字を区別しない。
    for key in list(env):
        if key.upper()=='PATH':del env[key]
    env['PATH']=os.pathsep.join(dict.fromkeys(str(p) for p in runtime_directories()))
    return env


def verify_runtime_sources(toc_path, *, report=print):
    allowed={str(p.resolve()).casefold() for p in runtime_directories()}
    found=[]
    def visit(value):
        if isinstance(value,(list,tuple)):
            if len(value)==3 and all(isinstance(item,str) for item in value):
                dest,source,kind=value
                if kind=='BINARY' and '/' not in dest and '\\' not in dest and re.fullmatch(r'(?:msvcp|vcruntime|concrt)140[^/\\]*\.dll',dest,re.I):
                    if str(Path(source).resolve().parent).casefold() not in allowed:
                        raise ValueError('他アプリ由来の実行時DLLを検出しました: '+dest+' <- '+source)
                    found.append((dest,source))
            else:
                for item in value:visit(item)
    visit(ast.literal_eval(Path(toc_path).read_text(encoding='utf-8')))
    if not found:raise ValueError('実行時DLLの取込元を確認できません。')
    for name,source in found:report('実行時DLL: '+name+' <- '+source)
    return found
