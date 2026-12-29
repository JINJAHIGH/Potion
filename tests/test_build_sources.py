import tempfile
import unittest
from pathlib import Path
from scripts.check_build_sources import REQUIRED, verify_sources


class BuildSourceTests(unittest.TestCase):
    def test_sources_required_without_licenses_or_documents(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in REQUIRED:
                path = root / name
                if name == 'LICENSE' or name.startswith('licenses/') or path.suffix in ('.txt', '.md'):
                    continue
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('fixture', encoding='utf-8')
            verify_sources(root)
            icon = root / 'assets/potion.ico'
            icon.rename(root / 'assets/renamed.ico')
            with self.assertRaisesRegex(ValueError, 'assets/potion.ico'):
                verify_sources(root)
            icon.write_bytes(b'')
            with self.assertRaisesRegex(ValueError, 'assets/potion.ico'):
                verify_sources(root)
