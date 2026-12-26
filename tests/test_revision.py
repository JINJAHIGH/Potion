import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from potion.storage import Store,blank,validate
from potion.tree import PageTree
from potion.markdown import markdown
class RevisionTests(unittest.TestCase):
 def test_style_and_emoji_roundtrip(self):
  with tempfile.TemporaryDirectory() as folder:
   store=Store(folder);doc=blank();doc['attrs']={'icon':'🌟'}
   doc['content'][1]['content']=[{'type':'text','text':'強調','marks':[{'type':'textColor','attrs':{'color':'#7952dc'}},{'type':'highlight'}]}]
   page=store.create(doc,{});self.assertEqual(store.read(page['id'])['document'],doc)
   text=markdown(doc,{});self.assertIn('🌟',text);self.assertIn('<mark',text);self.assertIn('#7952dc',text)
   self.assertIn('background-color:#fff2a8;color:#7952dc',text)
   doc['content'][1]['content'][0]['marks'][0]['attrs']['color']='red;position:fixed'
   with self.assertRaises(ValueError):validate(doc,{})
 def test_highlight_palette(self):
  doc=blank()
  attrs={'color':'#d3e5ff'}
  doc['content'][1]['content']=[{'type':'text','text':'背景','marks':[{'type':'highlight','attrs':attrs}]}]
  validate(doc,{})
  self.assertIn('background-color:#d3e5ff',markdown(doc,{}))
  attrs['color']='red;position:fixed'
  with self.assertRaises(ValueError):validate(doc,{})
  self.assertNotIn('position:fixed',markdown(doc,{}))
 def test_folder_color_persists_and_rejects_bad_values(self):
  with tempfile.TemporaryDirectory() as folder:
   store=Store(folder);tree=PageTree(store);state=tree.update(None,{'operation':'folder','name':'試験','parent':None},[])
   state=tree.update(state['revision'],{'operation':'color','id':state['id'],'color':'#7952dc'},[])
   self.assertEqual(PageTree(store).read([])['nodes'][0]['color'],'#7952dc')
   with self.assertRaises(ValueError):tree.update(state['revision'],{'operation':'color','id':state['id'],'color':'url(x)'},[])
 def test_export_selects_each_time_and_cancel_preserves_files(self):
  with tempfile.TemporaryDirectory() as folder:
   store=Store(Path(folder)/'notes');page=store.create();one=Path(folder)/'one.md';two=Path(folder)/'two.md'
   with patch('potion.export_dialog.choose_export',side_effect=[str(one),None,str(two)]) as choose:
    store.export(page['id'],choose=True)
    self.assertEqual(store.export(page['id'],choose=True),{'cancelled':True})
    store.export(page['id'],choose=True)
    self.assertEqual(choose.call_count,3)
   self.assertTrue(one.is_file());self.assertTrue(two.is_file());self.assertEqual(list((store.root/'exports').iterdir()),[])
