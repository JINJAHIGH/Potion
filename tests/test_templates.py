"""ページテンプレートの再読込み、競合、保護を一時保管庫で検証する。"""
import base64
import io
import json
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

from potion import protection
from potion.storage import ConflictError, Store, blank, fingerprint
from potion.templates import TemplateError, Templates


class TemplatesTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        nas = patch('potion.filesystem.is_shared', return_value=True)
        nas.start()
        self.addCleanup(nas.stop)
        self.store = Store(folder.name)
        self.library = Templates(self.store)
        self.doc = blank()
        self.doc['content'][0]['content'] = [{'type': 'text', 'text': '定例会'}]

    def save(self, page, name='議事メモ'):
        return self.library.dispatch({'action': 'save', 'name': name,
                                      'page': page['id'], 'revision': page['revision']})['id']

    def listing(self):
        return self.library.dispatch({'action': 'list'})

    def test_personal_snapshot_images_rename_delete_after_restart(self):
        image = io.BytesIO()
        Image.new('RGB', (3, 3), 'blue').save(image, 'PNG')
        key = 'potion-asset:' + fingerprint(image.getvalue())
        assets = {key: 'data:image/png;base64,' + base64.b64encode(image.getvalue()).decode()}
        self.doc['content'].append({'type': 'image', 'attrs': {'src': key}})
        page = self.store.create(self.doc, assets)
        item = self.save(page)
        self.store.save(page['id'], page['revision'], blank(), {})
        self.library = Templates(Store(self.store.root))
        listing = self.listing()
        self.assertEqual(listing['items'], [{'id': item, 'name': '議事メモ'}])
        target = {'id': item, 'revision': listing['revision']}
        data = self.library.dispatch({'action': 'read', **target})
        self.assertEqual(data, {'document': self.doc, 'assets': assets})
        copy = self.store.create(**data)
        current = self.library.dispatch({'action': 'rename', 'name': '進捗会議', **target})
        self.assertEqual(self.listing()['items'][0]['name'], '進捗会議')
        with self.assertRaises(ConflictError):
            self.library.dispatch({'action': 'delete', **target})
        self.library.dispatch({'action': 'delete', 'id': item, **current})
        self.assertFalse(self.listing()['items'])
        self.assertEqual(self.store.read(page['id'])['document'], blank())
        self.assertEqual(self.store.read(copy['id'])['assets'], assets)

    def test_unlock_does_not_allow_plaintext_template(self):
        token = protection.credentials.set({})
        self.addCleanup(protection.credentials.reset, token)
        page = self.store.create(self.doc)
        page.update(self.store.protect(page['id'], page['revision'], '保護ページのテスト'))
        with self.assertRaises(TemplateError), patch('potion.protection.unseal', side_effect=AssertionError):
            self.save(page)
        self.assertFalse(self.listing()['items'])

    def test_linked_image_stale_revision_bad_name_and_path(self):
        page = self.store.create(self.doc)
        with self.assertRaises(TemplateError):
            self.save(page, '改行\n')
        with self.assertRaises(ValueError):
            self.save({**page, 'id': '../outside'})
        with self.assertRaises(ConflictError):
            self.save({**page, 'revision': 'old'})
        self.doc['content'].append({'type': 'image', 'attrs': {
            'src': 'potion-file:' + 'a'*32, 'reference': str(self.store.root / 'image.png')}})
        with self.assertRaises(TemplateError):
            self.save(self.store.create(self.doc))
        self.assertFalse(self.listing()['items'])

    def test_changed_copy_and_unknown_catalog_never_overwritten(self):
        page = self.store.create(self.doc)
        item = self.save(page)
        with self.assertRaises(TemplateError):
            self.save(page)
        path = self.library.folder / (item + '.json')
        raw = json.dumps({'version': 999}).encode()
        path.write_bytes(raw)
        # 変更された本文には触れず、一覧そのものは読み出せる。
        listing = self.listing()
        self.assertEqual(listing['items'][0]['id'], item)
        for action in ('read', 'rename', 'delete'):
            with self.assertRaises(ConflictError):
                self.library.dispatch({'action': action, 'name': '変更', 'id': item,
                                       'revision': listing['revision']})
        self.assertEqual(path.read_bytes(), raw)
        self.library.index.write_bytes(raw)
        with self.assertRaises(TemplateError):
            self.save(page)
        self.assertEqual(self.library.index.read_bytes(), raw)

    def test_failed_index_write_and_failed_delete_leave_catalog_usable(self):
        page = self.store.create(self.doc)
        with patch.object(self.library, '_write', side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                self.save(page)
        self.assertEqual(list(self.library.folder.iterdir()), [])
        item = self.save(page)
        listing = self.listing()
        with patch('potion.templates.remove_file', side_effect=PermissionError):
            with self.assertRaises(PermissionError):
                self.library.dispatch({'action': 'delete', 'id': item, 'revision': listing['revision']})
        self.assertEqual(self.listing(), listing)
