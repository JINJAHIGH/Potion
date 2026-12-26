"""外部ファイルは明示的な保存だけが書き戻す。"""

import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from potion.external import ExternalFiles
from potion.storage import ConflictError


def document(title, text, kind='paragraph'):
    def block(name, value):
        return {'type': name, 'content': [{'type': 'text', 'text': value}]}
    return {'type': 'doc', 'content': [block('pageTitle', title), block(kind, text)]}


class ExternalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.files = ExternalFiles(self.root)

    def open(self, name, data):
        path = self.root / name
        path.write_bytes(data)
        self.files.enqueue(path)
        info = self.files.open({'client': 'a', 'queued': True})
        return path, {'client': 'a', 'assets': {}, **info}

    def test_explicit_save_preserves_encoding_and_first_backup(self):
        for encoding in ('utf-8-sig', 'cp932'):
            data = '作業\r\n原本'.encode(encoding)
            path, page = self.open('引継ぎ.txt', data)
            self.assertEqual(page['text'], '作業\n原本')
            self.assertEqual(path.read_bytes(), data)
            page['document'] = document('引継ぎ', '作業\n更新')
            result = self.files.save(page)
            self.assertEqual(path.read_bytes(), '作業\r\n更新'.encode(encoding))
            self.assertEqual(self.files.save(page), result)
            page.update(result, document=document('引継ぎ', '変更'))
            self.files.save(page)
            self.assertEqual((self.files.backups / (page['id']+'.txt.bak')).read_bytes(), data)

    def test_recent_id_reopens_latest_content_only_in_its_vault(self):
        local = self.root / 'local'
        self.files = ExternalFiles(self.root, local=local)
        path, page = self.open('作業.md', b'first')
        with self.assertRaises(ValueError):
            self.files.remember({**page, 'client': 'other'})
        key = self.files.remember(page)['recentId']
        self.assertEqual(self.files.recent.items(), {key: {'filename':'作業.md', 'dropped':False}})
        self.files.close('a')
        path.write_bytes(b'latest')
        files = ExternalFiles(self.root, local=local)
        result = files.open({'client':'next', 'recent':key, 'path':'ignored'})
        self.assertEqual(result['text'], 'latest')
        self.assertEqual(files.remember({**result, 'client':'next'})['recentId'], key)
        self.assertEqual(ExternalFiles(self.root/'other', local=local).recent.items(), {})
        with self.assertRaises(ValueError):
            files.open({'client':'next', 'recent':str(path)})
        path.unlink()
        with self.assertRaises(ValueError):
            files.open({'client':'next', 'recent':key})
        self.assertFalse(path.exists())

    def test_cancelled_and_dropped_files_do_not_grant_path_access(self):
        path, page = self.open('未取込.md', b'cancel')
        self.files.remember({**page,'cancel':True})
        self.assertFalse(self.files.recent.items())
        dropped = self.files.open({'client':'a','name':str(path),'data':'dGVzdA=='})
        key = self.files.remember({'client':'a','ticket':dropped['ticket'], 'path':str(path)})['recentId']
        self.assertTrue(self.files.recent.items()[key]['dropped'])
        with self.assertRaises(ValueError):
            self.files.open({'client':'a', 'recent':key})

    def test_same_filename_distinct_folders_and_history_limit(self):
        recent = self.files.recent
        for i in range(51):
            recent.remember(self.root/str(i)/'same.md','same.md')
        self.assertEqual(len(recent.items()),50)
        self.assertEqual(recent.resolve(next(iter(recent.items()))), self.root/'50'/'same.md')

    def test_conflict_during_save_and_ownership(self):
        path, page = self.open('会議.md', b'# Title\n')
        page['document'] = document('Title', '変更')
        with self.assertRaises(ValueError):
            self.files.save({**page, 'client': 'b'})
        with patch('potion.external.read_original', side_effect=[path.read_bytes(), b'changed']):
            with self.assertRaises(ConflictError):
                self.files.save(page)
        path.write_bytes(b'other writer')
        with self.assertRaises(ConflictError):
            self.files.save(page)
        self.assertEqual(path.read_bytes(), b'other writer')
        self.files.close('a')
        with self.assertRaises(KeyError):
            self.files.save(page)

    def test_drop_cannot_select_native_path(self):
        path = self.root / 'example.md'
        path.write_bytes(b'original')
        page = self.files.open({'client': 'a', 'path': str(path), 'name': path.name,
                                'data': base64.b64encode(b'text').decode()})
        data = self.files.save({**page, 'path': str(path), 'client': 'a', 'assets': {},
                                'document': document('example', 'test')})
        self.assertEqual(base64.b64decode(data['data']), b'test')
        self.assertEqual(path.read_bytes(), b'original')
        self.assertFalse(self.files.open({'client': 'a', 'queued': True}))

    def test_external_markdown_always_uses_the_document_parser(self):
        for source in [b'![alt](file.png)', b'# **README**\n\n---\n#### Steps',
                       b'[docs](./note.md)', b'<details>text</details>']:
            path, page = self.open('README.md', source)
            self.assertEqual(page['kind'], 'markdown')
            self.assertEqual(page['text'], source.decode())
            self.assertEqual(path.read_bytes(), source)

    def test_table_and_html_conversion_do_not_register_an_overwrite_target(self):
        for name, source, rows in [('a.csv', b'key,value\r\n1,"a,b"\r\n2', [['key', 'value'], ['1', 'a,b'], ['2', '']]),
                                   ('a.tsv', b'X\tY\n1\t"two\nlines"', [['X', 'Y'], ['1', 'two\nlines']])]:
            path, page = self.open(name, source)
            self.assertEqual(page['rows'], rows)
            self.assertNotIn('id', page)
            self.assertEqual(path.read_bytes(), source)
        _, invalid = self.open('broken.csv', b'key,"incomplete')
        self.assertEqual(invalid['kind'], 'text')
        self.assertIn('warning', invalid)
        with patch('potion.external.convert_request', return_value={'kind':'markdown','text':'# Hello','name':'a'}):
            _, page = self.open('a.html', b'<h1>Hello</h1><script>noop()</script>')
            self.assertIn('warning', page)
            self.assertNotIn('id', page)
            self.assertEqual(page['text'], '# Hello')

    def test_plain_text_and_unrepresentable_content(self):
        for name, source in [('a.xml', b'<root/>'), ('a.json', b'{}'), ('a.yml', b'abc: 1')]:
            path, page = self.open(name, source)
            self.assertEqual(page['kind'], 'text')
            page['document'] = document('a', source.decode()+'!')
            self.files.save(page)
            self.assertEqual(path.read_bytes(), source+b'!')
        path, page = self.open('報告.txt', '本文'.encode('cp932'))
        for doc in (document('報告', '🍵'), document('報告', 'x', 'heading')):
            with self.assertRaises(ValueError):
                self.files.save({**page, 'document': doc})
        self.assertEqual(path.read_bytes(), '本文'.encode('cp932'))

    def test_conversion_never_overwrites_binary_or_unknown_original(self):
        with patch('potion.external.convert_request', return_value={'text':'body','name':'x'}) as convert:
            path, page = self.open('x.pdf', b'%PDF-')
            self.assertTrue(page['converted'])
            self.assertNotIn('id', page)
            convert.assert_called_once()
            self.assertEqual(path.read_bytes(), b'%PDF-')
        for name in ['a.txt', 'a.potion.json', 'a.html']:
            with self.assertRaises(ValueError):
                self.open(name, b'\x00\x01')

    def test_potion_page_reopens_without_losing_structure(self):
        payload = {'format': 'potion', 'version': 1, 'document': document('見出し', '原本'), 'assets': {}}
        path, page = self.open('案内.potion.json', json.dumps(payload).encode())
        self.assertEqual(page['kind'], 'potion')
        page['document'] = document('見出し', '変更')
        saved = self.files.save(page)
        self.assertEqual(json.loads(path.read_bytes())['metadata'], saved['metadata'])
        self.assertEqual(json.loads(path.read_bytes())['document'], page['document'])
        for invalid in ({**payload, 'version':99}, {**payload, 'extra':True}, {'format':'potion-locked'}):
            with self.assertRaises(ValueError):
                self.open('不明.potion.json', json.dumps(invalid).encode())
