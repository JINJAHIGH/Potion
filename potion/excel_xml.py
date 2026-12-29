"""Officeのパッケージ内部だけでシートや図の参照を解決する。"""
import posixpath
from defusedxml.ElementTree import fromstring


def xml(archive, path):
    return fromstring(archive.read(path), forbid_dtd=True)


def relationships(archive, path):
    root = path.split('/')[0] + '/'
    directory, name = posixpath.split(path)
    rels = posixpath.join(directory, '_rels', name + '.rels')
    if rels not in archive.NameToInfo:
        return {}
    result = {}
    for ref in xml(archive, rels):
        target = ref.get('Target', '')
        if (ref.get('TargetMode', 'Internal') != 'Internal' or not target
                or ':' in target or '\\' in target or target.startswith('//')):
            continue
        target = posixpath.normpath(posixpath.join(directory, target)).removeprefix('/')
        if root in ('xl/', 'word/', 'ppt/') and target.startswith(root) and target in archive.NameToInfo:
            result[ref.get('Id')] = target
    return result


def sheet_paths(archive):
    path = 'xl/workbook.xml'
    refs = relationships(archive, path)
    result = {}
    for sheet in xml(archive, path).findall('{*}sheets/{*}sheet'):
        key = next((v for k, v in sheet.items() if k.endswith('}id')), None)
        if key in refs:
            result[sheet.get('name')] = refs[key]
    return result
