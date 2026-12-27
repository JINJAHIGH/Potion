import tempfile
import unittest
from pathlib import Path
from potion.preferences import Preferences, validate, SETTINGS

class SettingsTests(unittest.TestCase):
 def test_tab_rows_default_range_and_persistence(self):
  with tempfile.TemporaryDirectory() as folder:
   preferences=Preferences(folder)
   preferences.path.write_text('{"version":1,"values":{"theme":"dark"}}',encoding='utf-8')
   self.assertEqual(preferences.read()['tabRows'],2)
   self.assertEqual(SETTINGS['tabRows'],2)
   for rows in range(1,6):
    validate({'tabRows':rows})
   preferences.update({'tabRows':5})
   self.assertEqual(Preferences(folder).read()['tabRows'],5)
   for invalid in [0,6,True,1.5,'2',None]:
    with self.subTest(invalid=invalid), self.assertRaises(ValueError):
     preferences.update({'tabRows':invalid})
   self.assertEqual(preferences.read()['tabRows'],5)
 def test_persistence_and_invalid_preserves_file(self):
  with tempfile.TemporaryDirectory() as folder:
   preferences=Preferences(folder)
   preferences.update({'theme':'dark','textSize':20,'saveInterval':10000,'accent':'#00858c'})
   self.assertEqual(Preferences(folder).read()['textSize'],20)
   original=preferences.path.read_bytes()
   for patch in [{'saveInterval':0},{'animations':'false'},{'textFont':'url(x)'},{'accent':'red'},{'saveIdle':True},{'theme':'unknown'},{'closeToTray':1}]:
    with self.assertRaises(ValueError):preferences.update(patch)
    self.assertEqual(preferences.path.read_bytes(),original)
 def test_old_dark_migrates_and_future_preserved(self):
  with tempfile.TemporaryDirectory() as folder:
   path=Path(folder)/'preferences.json';path.write_text('{"version":1,"values":{"dark":true}}',encoding='utf-8')
   preferences=Preferences(folder);self.assertEqual(preferences.read()['theme'],'dark')
   path.write_text('{"version":2,"values":{}}',encoding='utf-8');original=path.read_bytes()
   with self.assertRaises(ValueError):preferences.update({'theme':'light'})
   self.assertEqual(path.read_bytes(),original)
