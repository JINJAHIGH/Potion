import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from potion.config import DEFAULTS, load_runtime_config


class UserConfigTests(unittest.TestCase):
    def test_shared_binary_uses_each_users_local_paths(self):
        with tempfile.TemporaryDirectory() as folder:
            for name in ('alice', 'bob'):
                home = Path(folder) / name
                (home / 'Potion').mkdir(parents=True)
                with patch.dict('os.environ', {'LOCALAPPDATA': str(home)}), patch(
                        'potion.config.load_config', return_value={**DEFAULTS, '保存先フォルダ': folder}):
                    self.assertEqual(load_runtime_config()['保存先フォルダ'], '')
            config = Path(folder) / 'alice/Potion/potion_config.py'
            config.write_text(f'保存先フォルダ = {str(Path(folder) / "alice-notes")!r}', encoding='utf-8')
            with patch('potion.config.load_config', return_value=DEFAULTS.copy()):
                with patch.dict('os.environ', {'LOCALAPPDATA': str(Path(folder) / 'alice')}):
                    self.assertEqual(load_runtime_config()['保存先フォルダ'], str(Path(folder) / 'alice-notes'))
                with patch.dict('os.environ', {'LOCALAPPDATA': str(Path(folder) / 'bob')}):
                    self.assertEqual(load_runtime_config()['保存先フォルダ'], '')

    def test_invalid_personal_config_is_not_rewritten(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict('os.environ', {'LOCALAPPDATA': folder}), patch(
                'potion.config.load_config', return_value=DEFAULTS.copy()):
            directory = Path(folder) / 'Potion'
            directory.mkdir()
            source = directory / 'potion_config.py'
            for text in ('未知 = 1', '通知領域に常駐 = False', '保存先フォルダ = "relative"'):
                source.write_text(text, encoding='utf-8')
                with self.assertRaises(ValueError):
                    load_runtime_config()
                self.assertEqual(source.read_text(encoding='utf-8'), text)
