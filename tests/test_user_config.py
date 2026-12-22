import getpass
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from potion.config import DEFAULTS, load_runtime_config
class UserConfigTests(unittest.TestCase):
 def test_local_storage_ignores_old_personal_config(self):
  with tempfile.TemporaryDirectory() as folder, patch('potion.config.load_config',return_value=DEFAULTS.copy()):
   for name in ('alice','bob'):
    home=Path(folder)/name; (home/'Potion').mkdir(parents=True)
    old=home/'Potion/potion_config.py';old.write_text('未知 = 1',encoding='utf-8')
    with patch.dict('os.environ',{'LOCALAPPDATA':str(home)}):
     self.assertEqual(load_runtime_config()['保存先フォルダ'],str(home/'Potion'/'保管庫'/getpass.getuser()))
     self.assertEqual(old.read_text(encoding='utf-8'),'未知 = 1')

 def test_vault_has_windows_login_subfolder(self):
  with tempfile.TemporaryDirectory() as folder, patch('potion.config.load_config', return_value={**DEFAULTS,'保管庫フォルダ':folder}), patch('getpass.getuser',return_value='alice'):
   self.assertEqual(load_runtime_config()['保存先フォルダ'],str(Path(folder)/'alice'))
