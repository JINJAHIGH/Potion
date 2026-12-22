import json
import tempfile
import unittest
from pathlib import Path
from potion.storage import Store, blank
from potion.preferences import Preferences
from potion.markdown import markdown
from potion.config import load_config
from unittest.mock import patch


def paragraph(text):
    return {'type':'paragraph','content':[{'type':'text','text':text}]}


class TabStorageTests(unittest.TestCase):
    def test_two_recovery_pages_and_retry_after_lost_response(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Store(folder)
            a,b=store.create(),store.create()
            document=blank();document['content'].append(paragraph('応答が届く前に保存済み'))
            for page in [a,b]:store.draft('client',{**page,'document':document,'assets':{}})
            self.assertEqual(len(store.recoveries()),2)
            result=store.save(a['id'],a['revision'],document,{})
            self.assertEqual(store.save(a['id'],a['revision'],document,{}),result)
            store.clear_draft('client',a['id'],document,{})
            self.assertEqual(len(store.recoveries()),1)
            self.assertEqual(store.read_draft(store.recoveries()[0]['id'])['id'],b['id'])

    def test_newer_departure_draft_is_not_removed_by_older_save(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Store(folder);page=store.create()
            newer=blank();newer['content'].append(paragraph('保存中の追加編集'))
            store.draft('client',{**page,'document':newer,'assets':{}})
            store.clear_draft('client',page['id'],blank(),{})
            self.assertEqual(len(store.recoveries()),1)
            self.assertEqual(store.read_draft(store.recoveries()[0]['id'])['document'],newer)

    def test_preferences_roundtrip_and_unknown_file_is_preserved(self):
        with tempfile.TemporaryDirectory() as folder:
            preferences=Preferences(folder)
            preferences.update({'recentEmoji':['😀','🌏'],'sidebarPinned':False,'tabs':['a'*32]})
            self.assertEqual(Preferences(folder).read()['recentEmoji'],['😀','🌏'])
            preferences.update({'dark':True})
            self.assertEqual(preferences.read()['tabs'],['a'*32])
            raw=b'{"version":999,"values":{}}';preferences.path.write_bytes(raw)
            with self.assertRaises(ValueError):preferences.update({'dark':False})
            self.assertEqual(preferences.path.read_bytes(),raw)

    def test_clone_runs_with_sample_and_actual_config_overrides_it(self):
        with tempfile.TemporaryDirectory() as folder,patch('potion.config.ROOT',Path(folder)):
            (Path(folder)/'potion_config.example.py').write_text('通知領域に常駐 = True',encoding='utf-8')
            self.assertTrue(load_config()['通知領域に常駐'])
            (Path(folder)/'potion_config.py').write_text('通知領域に常駐 = False',encoding='utf-8')
            self.assertFalse(load_config()['通知領域に常駐'])


class MarkdownTests(unittest.TestCase):
    def test_embedded_html_preserves_details_marks_and_table_dimensions(self):
        doc=blank()
        doc['content'] += [
            {'type':'details','attrs':{'open':True},'content':[
                {'type':'detailsSummary','content':[{'type':'text','text':'見出し','marks':[{'type':'bold'},{'type':'underline'}]}]},
                {'type':'detailsContent','content':[paragraph('<script>alert(1)</script>')]}]},
            {'type':'table','content':[{'type':'tableRow','content':[{'type':'tableCell','attrs':{'colspan':2,'rowspan':2,'colwidth':[100,120],'align':'right'},'content':[paragraph('結合')]}]}]},
            {'type':'codeBlock','attrs':{'lines':True,'wrap':True,'language':'html'},'content':[{'type':'text','text':'<img>\n&'}]},
            {'type':'rawBlock','content':[{'type':'text','text':'<script>unsafe</script>'}]}]
        result=markdown(doc,{})
        self.assertIn('<summary><u><strong>見出し</strong></u></summary>',result)
        for fragment in ['<details open>','colspan="2"','rowspan="2"','width:220px','text-align:right','white-space:pre-wrap','<li><code>&lt;img&gt;</code></li>']:self.assertIn(fragment,result)
        self.assertNotIn('<script>',result)

    def test_simple_content_remains_markdown(self):
        doc=blank();doc['content'][0]['content']=[{'type':'text','text':'題名'}]
        doc['content'][1]=paragraph('本文')
        doc['content'][1]['content'][0]['marks']=[{'type':'bold'}]
        self.assertEqual(markdown(doc,{}),'# 題名\n\n**本文**\n')
