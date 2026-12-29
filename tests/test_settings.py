import tempfile
import unittest
from pathlib import Path
from potion.preferences import Preferences, validate, upgrade, SETTINGS
from unittest.mock import patch
from potion.startup import startup

class SettingsTests(unittest.TestCase):
 def test_appearance_defaults_and_previous_version(self):
  with tempfile.TemporaryDirectory() as folder:
   prefs=Preferences(folder)
   self.assertEqual(prefs.read()['theme'],'system')
   self.assertEqual(prefs.read()['openExport'],'folder')
   old='{"version":1,"values":{"theme":"light","openExport":"none","launchAnimation":true,"season":"auto","accent":"#145c9d"}}'
   prefs.path.write_text(old,encoding='utf-8')
   updated=prefs.read()
   self.assertEqual((updated['theme'],updated['openExport'],updated['accent']),('system','folder','#145c9d'))
   self.assertFalse({'season','launchAnimation'}&updated.keys())
   self.assertEqual(prefs.path.read_text(encoding='utf-8'),old)
   prefs.path.write_text(old.replace('light','dark'),encoding='utf-8')
   self.assertEqual((prefs.read()['theme'],prefs.read()['openExport']),('dark','none'))
   self.assertEqual(upgrade({'season':'spring','launchAnimation':False,'theme':'light'}),{'theme':'light'})
   with self.assertRaises(ValueError):upgrade({'season':'unknown'})
 def test_windows_font_and_recent_times(self):
  with tempfile.TemporaryDirectory() as folder:
   prefs=Preferences(folder)
   values={'uiFont':'win:Segoe UI','textFont':'win:メイリオ','recentOpened':{'a'*32:1760000000000}}
   prefs.update(values)
   updated=prefs.read()
   for key in values:self.assertEqual(updated[key],values[key])
   for name in ['win:','win: font','win:A"B','win:\n','win:'+129*'a','win:bad;url(http)','win:a\\b']:
    with self.assertRaises(ValueError):validate({'textFont':name})
   for opened in [{str(i):0 for i in range(51)},{'':0},{'id':-1},{'id':True},{'id':8640000000000001},[]]:
    with self.assertRaises(ValueError):validate({'recentOpened':opened})
 def test_favorite_updates_target_only_and_validates_ids(self):
  with tempfile.TemporaryDirectory() as folder:
   prefs=Preferences(folder)
   a,b='a'*32,'b'*32
   shared='shared:'+a+':'+b
   self.assertEqual(prefs.favorite(a,True),{'favorites':[a]})
   self.assertEqual(prefs.favorite(shared,True),{'favorites':[shared,a]})
   self.assertEqual(prefs.favorite(a,True),{'favorites':[a,shared]})
   prefs.favorite(shared,False)
   prefs.update({'favoritesCollapsed':True,'startupPages':[b,a]})
   self.assertEqual(prefs.read()['favorites'],[a])
   original=prefs.path.read_bytes()
   for bad in [[],None,'file:'+a,'shared:'+a,'../'+a,a+'\n',a.upper()]:
    with self.assertRaises(ValueError):prefs.favorite(bad,True)
   with self.assertRaises(ValueError):prefs.favorite(a,1)
   for kwargs in [{'favorites':[a,a]},{'startupPages':[shared]},{'favoritesCollapsed':1},
                  {'startupPages':[f'{n:032x}' for n in range(33)]}]:
    with self.assertRaises(ValueError):prefs.update(kwargs)
   self.assertEqual(prefs.path.read_bytes(),original)
 def test_favorites_and_preference_file_budgets_preserve_original(self):
  with tempfile.TemporaryDirectory() as folder:
   prefs=Preferences(folder)
   favorites=[f'shared:{0:032x}:{n:032x}' for n in range(500)]
   prefs.update({'favorites':favorites})
   original=prefs.path.read_bytes()
   with self.assertRaises(ValueError):prefs.favorite('a'*32,True)
   with self.assertRaises(ValueError):prefs.update({'collapsedFolders':['x'*64]*1000})
   self.assertEqual(prefs.path.read_bytes(),original)
   self.assertEqual(prefs.read()['favorites'],favorites)
 def test_developer_and_local_pages_excluded_from_transfer(self):
  self.assertFalse(set(SETTINGS)&{'favorites','developer','startupPages','recentPages','tabs'})
  for key in ['verticalTabs','compactTabs','showTabs','showUnread','showUnreadCount',
              'updateNotice','keepHistory','hideWindowTitle','developer','showModified',
              'confirmBulkClose','confirmPublish','confirmDuplicate']:
   validate({key:True})
   with self.assertRaises(ValueError):validate({key:1})
 def test_sign_in_is_explicit_and_respects_other_installations(self):
  with tempfile.TemporaryDirectory() as folder:
   target=Path(folder)/'配布 % & !'/'Potion.exe'
   target.parent.mkdir()
   target.touch()
   directory=Path(folder)/'Startup'
   link=directory/'Potion.lnk'
   with (patch('sys.frozen',True,create=True),
         patch('potion.startup._FOLDER','$env:POTION_TEST_FOLDER'),
         patch.dict('os.environ',POTION_TEST_FOLDER=str(directory)),
         patch('potion.startup.release.launcher_path',return_value=target) as launcher):
    self.assertEqual(startup(),{'enabled':False})
    self.assertFalse(directory.exists())
    with self.assertRaises(ValueError):startup(1)
    self.assertTrue(startup(True)['enabled'])
    original=link.read_bytes()
    launcher.return_value=Path(folder)/'Potion.exe'
    with self.assertRaises(ValueError):startup(False)
    self.assertEqual(link.read_bytes(),original)
    launcher.return_value=target
    self.assertTrue(startup()['enabled'])
    self.assertFalse(startup(False)['enabled'])
    self.assertFalse(list(directory.iterdir()))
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
