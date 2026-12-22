"""目次、段階読込み、削除時の競合と復旧を検証する。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from potion.storage import Store, blank, ConflictError
from potion.tree import PageTree
from potion.markdown import markdown
from potion.html_export import render_html
from potion.preferences import Preferences


class FeatureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = Store(self.temp.name)
        self.tree = PageTree(self.store)

    def test_names_do_not_read_pages_and_summary_is_separate(self):
        page = self.store.create()
        fresh = Store(self.temp.name)
        with patch.object(fresh, 'read', side_effect=AssertionError('本文は読まない')):
            items = fresh.names()
        self.assertEqual(items[0]['id'], page['id'])
        self.assertTrue(items[0]['pending'])
        self.assertEqual(fresh.summary(page['id'])['title'], '無題')

    def test_toc_links_escape_text_and_follow_nested_headings(self):
        doc = blank()
        doc['content'] += [{'type': 'tableOfContents'}, {'type': 'heading', 'attrs': {'level': 1}, 'content': [{'type': 'text', 'text': '<見出し>'}]},
                           {'type': 'blockquote', 'content': [{'type': 'heading', 'attrs': {'level': 2}, 'content': [{'type': 'text', 'text': '詳細'}]}]}]
        saved = self.store.create(doc)
        self.assertEqual(self.store.read(saved['id'])['document'], doc)
        for output in (markdown(doc, {}), render_html(doc, {})):
            self.assertIn('href="#potion-heading-1"', output)
            self.assertIn('id="potion-heading-1"', output)
            self.assertIn('href="#potion-heading-2"', output)
            self.assertIn('id="potion-heading-2"', output)
            self.assertIn('&lt;見出し&gt;', output)
            self.assertNotIn('<見出し>', output)

    def folder_page(self):
        page = self.store.create()
        tree = self.tree.read(self.store.names())
        folder = self.tree.update(tree['revision'], {'operation': 'folder', 'name': '削除試験', 'parent': None}, self.store.names())
        self.tree.update(folder['revision'], {'operation': 'move', 'id': page['id'], 'parent': folder['id'], 'index': 0}, self.store.names())
        return folder['id'], page

    def test_delete_stops_after_page_changes(self):
        folder, page = self.folder_page()
        plan = self.tree.delete_plan(folder)
        doc = blank(); doc['content'][0]['content'] = [{'type': 'text', 'text': '変更'}]
        self.store.save(page['id'], page['revision'], doc, {})
        with self.assertRaises(ConflictError): self.tree.delete(folder, plan['revision'], plan['pages'])
        self.assertEqual(self.store.read(page['id'])['document'], doc)

    def test_delete_removes_files_and_retains_recovery_copy(self):
        folder, page = self.folder_page()
        plan = self.tree.delete_plan(folder)
        result = self.tree.delete(folder, plan['revision'], plan['pages'])
        self.assertIn(page['id'], result['deleted'])
        self.assertEqual(self.store.names(), [])
        self.assertEqual(self.tree.read([])['nodes'], [])
        self.assertEqual(len(list((self.store.root/'deleted').glob('*/*.potion.json'))), 1)
        with self.assertRaises(ConflictError): self.store.save(page['id'], page['revision'], blank(), {})

    def test_tree_write_failure_rolls_back_deleted_pages(self):
        folder, page = self.folder_page()
        plan = self.tree.delete_plan(folder)
        with patch('potion.tree.atomic_write', side_effect=OSError('模擬失敗')):
            with self.assertRaises(OSError): self.tree.delete(folder, plan['revision'], plan['pages'])
        self.assertEqual(self.store.read(page['id'])['revision'], page['revision'])

    def test_invalid_document_can_be_explicitly_deleted_without_overwriting(self):
        page = self.store.create()
        self.store.path(page['id']).write_bytes(b'unknown-format')
        plan = self.tree.delete_plan(page['id'])
        self.tree.delete(page['id'], plan['revision'], plan['pages'])
        self.assertEqual(self.store.names(), [])
        self.assertEqual(next((self.store.root/'deleted').glob('*/*.potion.json')).read_bytes(), b'unknown-format')

    def test_recent_settings_persist_and_limit(self):
        settings = Preferences(self.temp.name)
        self.assertEqual(settings.read()['recentPageCount'], 5)
        settings.update({'recentPageCount': 9, 'recentPages': ['a'*32]})
        self.assertEqual(Preferences(self.temp.name).read()['recentPages'], ['a'*32])
        for count in (-1, 51, True):
            with self.assertRaises(ValueError): settings.update({'recentPageCount': count})
