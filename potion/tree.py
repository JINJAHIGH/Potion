"""ページIDを変えずに、フォルダと並び順を管理する。"""
import json
import re
from uuid import uuid4
from .filesystem import inspect_path, ensure_directories, move_file, read_file
from .storage import atomic_write, fingerprint, ConflictError, MAX_DOCUMENT


class PageTree:
    def __init__(self, store):
        self.store, self.path = store, store.root / 'tree.json'

    def delete_plan(self, key):
        with self.store.lock:
            tree = self.read(self.store.names())
            lookup = {node['id']: node for node in tree['nodes']}
            node = lookup[key]
            removed = {key}
            while True:
                more = {item['id'] for item in tree['nodes'] if item['parent'] in removed}
                if more <= removed: break
                removed |= more
            pages = {}
            for item in tree['nodes']:
                if item['id'] in removed and item['kind'] == 'page':
                    path = self.store.path(item['id'])
                    info = inspect_path(path)
                    if not info['file'] or info['reparse'] or info['length'] > MAX_DOCUMENT * 2:
                        raise ValueError('このファイルは削除できません。保存先で確認してください。')
                    pages[item['id']] = fingerprint(read_file(path))
            return {'id': key, 'kind': node['kind'], 'nodes': sorted(removed),
                    'revision': tree['revision'], 'pages': pages}

    def delete(self, key, revision, pages):
        """確認時から変わったページは消さない。削除ファイルは非表示の退避先へ移す。"""
        with self.store.lock:
            plan = self.delete_plan(key)
            if plan['revision'] != revision or plan['pages'] != pages:
                raise ConflictError('削除の確認後にページが変更されました。もう一度確認してください。')
            tree = self.read(self.store.names())
            removed = set(plan['nodes'])
            nodes = [node for node in tree['nodes'] if node['id'] not in removed]
            trash = self.store.root / 'deleted' / uuid4().hex
            ensure_directories([trash])
            moved = []
            try:
                for page_id, expected in pages.items():
                    path = self.store.path(page_id)
                    if fingerprint(read_file(path)) != expected:
                        raise ConflictError('削除中にページが外部で変更されました。')
                    target = trash / path.name
                    move_file(path, target)
                    moved.append((path, target))
                    backup = path.with_suffix('.json.bak')
                    info = inspect_path(backup)
                    if info['file'] and not info['reparse']:
                        target = trash / backup.name
                        move_file(backup, target)
                        moved.append((backup, target))
                if self.read([])['revision'] != revision:
                    raise ConflictError('削除中に一覧が外部で変更されました。')
                raw = json.dumps({'version': 1, 'nodes': nodes}, ensure_ascii=False).encode('utf-8')
                atomic_write(self.path, raw)
            except Exception:
                for original, target in reversed(moved):
                    if not inspect_path(original)['exists']: move_file(target, original)
                raise
            for page_id in pages: self.store.summaries.pop(page_id, None)
            return {'deleted': plan['nodes']}

    def read(self, pages):
        info = inspect_path(self.path)
        raw = read_file(self.path) if info['exists'] and info['file'] and not info['reparse'] and info['length'] <= 2_000_000 else None
        if info['exists'] and raw is None: raise ValueError('フォルダ一覧を読み取れません。元のファイルは残しています。')
        value = json.loads(raw) if raw else {'version':1,'nodes':[]}
        if not isinstance(value,dict) or set(value)!= {'version','nodes'} or value['version']!=1: raise ValueError('未知のフォルダ形式です。')
        self.validate(value['nodes'])
        page_ids={page['id'] for page in pages}
        nodes=[node.copy() for node in value['nodes'] if node['kind']=='folder' or node['id'] in page_ids]
        present={node['id'] for node in nodes}
        nodes += [{'id':page['id'],'kind':'page','parent':None} for page in pages if page['id'] not in present]
        return {'nodes':nodes,'revision':fingerprint(raw) if raw else None}

    def validate(self,nodes):
        if not isinstance(nodes,list) or len(nodes)>5000: raise ValueError('フォルダ一覧の件数が多すぎます。')
        lookup={}
        for node in nodes:
            if not isinstance(node,dict) or node.get('kind') not in ('page','folder') or not re.fullmatch('[0-9a-f]{32}',node.get('id','')) or node['id'] in lookup: raise ValueError('フォルダ一覧が不正です。')
            expected={'id','kind','parent'} | ({'name'} if node['kind']=='folder' else set())
            if node['kind']=='folder' and 'color' in node:
                expected.add('color')
                if not isinstance(node['color'],str) or (node['color'] and not re.fullmatch(r'#[0-9a-fA-F]{6}',node['color'])):raise ValueError('フォルダ色が不正です。')
            if set(node)!=expected or (node['parent'] is not None and not isinstance(node['parent'],str)): raise ValueError('フォルダ情報が不正です。')
            if node['kind']=='folder' and (not isinstance(node['name'],str) or not node['name'].strip() or len(node['name'])>120): raise ValueError('フォルダ名は1〜120文字にしてください。')
            lookup[node['id']]=node
        for node in nodes:
            parent=node['parent'];seen={node['id']}
            while parent is not None:
                if parent in seen or len(seen)>16 or parent not in lookup or lookup[parent]['kind']!='folder': raise ValueError('フォルダを自分の中へ移動できません。階層は16段までです。')
                seen.add(parent);parent=lookup[parent]['parent']

    def update(self, revision, action, pages):
        with self.store.lock:
            current=self.read(pages)
            if current['revision']!=revision: raise ConflictError('一覧が他の操作で更新されました。再表示してから操作してください。')
            nodes=current['nodes'];lookup={node['id']:node for node in nodes};operation=action.get('operation')
            if operation=='folder':
                node={'id':action.get('id',uuid4().hex),'kind':'folder','parent':action.get('parent'),'name':str(action.get('name','')).strip()};nodes.append(node)
            elif operation=='color':
                node=lookup[action['id']]
                if node['kind']!='folder':raise ValueError('フォルダを選択してください。')
                node['color']=action.get('color','')
            elif operation=='rename':
                node=lookup[action['id']]
                if node['kind']!='folder': raise ValueError('ページ名はタイトルから変更してください。')
                node['name']=str(action.get('name','')).strip()
            elif operation=='move':
                node=lookup[action['id']];nodes.remove(node);node['parent']=action.get('parent')
                siblings=[item for item in nodes if item['parent']==node['parent']]
                index=action.get('index',len(siblings))
                if type(index) is not int or not 0<=index<=len(siblings): raise ValueError('移動先が不正です。')
                position=nodes.index(siblings[index]) if index<len(siblings) else (nodes.index(siblings[-1])+1 if siblings else len(nodes))
                nodes.insert(position,node)
            else: raise ValueError('不明な一覧操作です。')
            self.validate(nodes)
            # 読込み後に外部から変更された一覧を上書きしない。
            if self.read(pages)['revision']!=revision: raise ConflictError('一覧が外部で変更されました。')
            raw=json.dumps({'version':1,'nodes':nodes},ensure_ascii=False).encode('utf-8');atomic_write(self.path,raw)
            return {'nodes':nodes,'revision':fingerprint(raw),'id':node['id']}
