"""検証済みの本体・資材・版番号を配置し、配布に失敗した場合は元に戻す。"""

import os
import shutil
import stat
import warnings
from contextlib import contextmanager
from pathlib import Path
from tempfile import mkdtemp

from potion.release import atomic_write
from scripts.build_webview import LOADER


def _kind(path, info=None):
    if info is None:
        try:
            info = path.lstat()
        except FileNotFoundError:
            return None
    mode = stat.S_IFMT(info.st_mode)
    if (getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or mode not in (stat.S_IFREG, stat.S_IFDIR)):
        raise ValueError(f'リンクや特殊ファイルを含む配置先は使用できません。{path}')
    return mode


def _file_exists(path):
    kind = _kind(path)
    if kind == stat.S_IFDIR:
        raise ValueError(f'ファイルと同名のフォルダがあります。{path}')
    return kind == stat.S_IFREG


def _runtime_exists(path):
    kind = _kind(path)
    if kind is None:
        return False
    if kind != stat.S_IFDIR or not all(_file_exists(path / name) for name in (LOADER, 'base_library.zip')):
        raise ValueError(f'Potion の資材フォルダとして確認できません。{path}')
    return True


def _entries(folder):
    # 共有先で各ファイルの属性を個別に取り直さず、列挙時の情報を使う。
    with os.scandir(folder) as entries:
        return {Path(item.name): _kind(item.path, item.stat(follow_symlinks=False)) for item in entries}


def _extras(previous, runtime):
    """新しい資材に含まれないファイルやフォルダは、階層を保ったまま引き継ぐ。"""
    new = _entries(runtime)
    for name, kind in _entries(previous).items():
        if name not in new:
            yield previous / name, runtime / name
        elif kind != new[name]:
            raise ValueError(f'資材のファイルとフォルダが競合しています。{runtime / name}')
        elif kind == stat.S_IFDIR:
            yield from _extras(previous / name, runtime / name)


@contextmanager
def install_package(executable, dist, resources, *, version, release=False, warn=warnings.warn):
    """StageOnly の場合は呼出し側が dist に build/package を指定する。"""
    if resources != 'Potion_v' + version or Path(resources).name != resources:
        raise ValueError('版別資材のフォルダ名が不正です。')
    target = dist / 'Potion.exe'
    stamp = dist / 'build-version.txt'
    runtime = dist / resources
    source = executable.parent / resources
    if _kind(dist) != stat.S_IFDIR or not _file_exists(executable):
        raise ValueError('配置先または検証済みの本体が見つかりません。')
    if not release and not _runtime_exists(source):
        raise ValueError('検証済みの資材が見つかりません。')
    previous = not release and _runtime_exists(runtime)
    old_stamp = stamp.read_bytes() if _file_exists(stamp) else None
    backup = Path(mkdtemp(prefix='.potion-install-', dir=dist))
    moves = []
    stamp_written = False

    def move(src, dst):
        src.rename(dst)
        moves.append((src, dst))

    try:
        # 使用中の本体を退避できない場合、資材を入れ替える前に停止する。
        if _file_exists(target):
            move(target, backup / target.name)
        if previous:
            move(runtime, backup / resources)
        if not release:
            move(source, runtime)
            if previous:
                for src, dst in _extras(backup / resources, runtime):
                    move(src, dst)
        move(executable, target)
        atomic_write(stamp, (version + '\n').encode('utf-8'))
        stamp_written = True
        yield target
    except BaseException:
        # 追加の設定を戻せない場合は、設定を含んだ資材をビルド作業先へ移動しない。
        # 復旧できなかった旧版は退避先に残す。
        try:
            for src, dst in reversed(moves):
                dst.rename(src)
            if stamp_written:
                if old_stamp is None:
                    stamp.unlink(missing_ok=True)
                else:
                    atomic_write(stamp, old_stamp)
            backup.rmdir()
        except OSError as error:
            raise OSError(f'旧版の復元が完了しませんでした。退避先を確認してください。{backup}') from error
        raise
    else:
        try:
            shutil.rmtree(backup)
        except OSError as error:
            warn(f'配置後の退避先を削除できませんでした。{backup}（{error}）')
