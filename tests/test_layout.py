import base64
import tempfile
import subprocess
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock
from potion.storage import Store,blank,validate
from potion.image_references import ImageReferences
from potion.conversion_worker import convert_bytes
from potion.html_export import render_html
from potion.markdown import markdown

class LayoutTests(unittest.TestCase):
 def test_link_reference_restore_missing_and_export(self):
  with tempfile.TemporaryDirectory() as folder:
   store=Store(folder);refs=ImageReferences(store)
   image=Path(folder)/'sample.png';image.write_bytes(Path('assets/potion-purple-48.png').read_bytes())
   with patch('potion.image_references.choose_image',return_value=str(image)):registered=refs.choose()
   doc=blank();doc['content'][1]={'type':'image','attrs':{'src':registered['key'],'reference':registered['reference'],'alt':'代替テキスト','width':160,'align':'right'}}
   page=store.create(doc,{})
   restored=store.read(page['id']);self.assertEqual(restored['assets'],{})
   self.assertIn(registered['key'],ImageReferences(store).previews(restored['document']))
   self.assertNotIn('base64',store.path(page['id']).read_text(encoding='utf-8'))
   self.assertIn('margin-right:0',render_html(doc,{}));self.assertIn('sample.png',markdown(doc,{}))
   image.unlink();self.assertEqual(refs.previews(doc),{});self.assertEqual(store.read(page['id'])['document'],doc)
   with patch('potion.image_references.choose_image',return_value=None):self.assertTrue(refs.choose()['cancelled'])
 def test_columns_validate_save_and_html(self):
  with tempfile.TemporaryDirectory() as folder:
   store=Store(folder);doc=blank();doc['content'][1]={'type':'columns','content':[{'type':'column','content':[{'type':'paragraph','content':[{'type':'text','text':str(i)}]}]} for i in range(3)]}
   page=store.create(doc);self.assertEqual(store.read(page['id'])['document'],doc)
   self.assertIn('display:flex',markdown(doc,{}))
   doc['content'][1]['content']=[]
   with self.assertRaises(ValueError):validate(doc,{})
 def test_nested_columns_and_toggle_colors(self):
  doc=blank()
  col=lambda w:{'type':'column','attrs':{'weight':w},'content':[{'type':'paragraph'}]}
  columns={'type':'columns','content':[col(375),col(1625)]}
  toggle={'type':'details','attrs':{'open':True,'ink':'brown','tone':'default'},'content':[
    {'type':'detailsSummary'},{'type':'detailsContent','content':[columns]}]}
  doc['content'][1]={'type':'callout','attrs':{'icon':'','tone':'default','ink':'purple'},'content':[toggle]}
  validate(doc,{})
  html=render_html(doc,{})
  self.assertIn('flex:375;',html)
  self.assertIn('color:#9f6b53',html)
  self.assertNotIn('<span></span>',html)
  for bad in [0,1.5,True,100001,'1;']:
   columns['content'][0]=col(bad)
   with self.assertRaises(ValueError):validate(doc,{})
  columns['content'][0]=col(375)
  toggle['attrs']['ink']='bad'
  with self.assertRaises(ValueError):validate(doc,{})

 def test_binary_rejected_in_text_modes(self):
  for mode in ['html','text','markdown']:
   with self.subTest(mode=mode),self.assertRaisesRegex(ValueError,'一致しません'):convert_bytes(b'%PDF-1.7 fake','sample.pdf',mode)

 def test_open_export_only_registered_unchanged_file(self):
  with tempfile.TemporaryDirectory() as folder:
   store=Store(folder);page=store.create();result=store.export(page['id'],'text')
   original=subprocess.Popen;calls=[]
   def launch(args,**kwargs):
    if args[0].endswith('explorer.exe'):calls.append(args);return MagicMock()
    return original(args,**kwargs)
   with patch('potion.storage.os.startfile') as start,patch('potion.storage.subprocess.Popen',side_effect=launch):
    store.open_export(result['exportId'],'file');start.assert_called_once_with(result['path'],'open')
    store.open_export(result['exportId'],'folder');self.assertEqual(len(calls),1)
    self.assertEqual(calls[0][1],str(store.root/'exports'))
   with self.assertRaises(ValueError):store.open_export('../outside','file')
   Path(result['path']).write_text('changed')
   with patch('potion.storage.os.startfile') as start:
    with self.assertRaises(ValueError):store.open_export(result['exportId'],'file')
    start.assert_not_called()
