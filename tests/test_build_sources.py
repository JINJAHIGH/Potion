import tempfile
import unittest
from pathlib import Path
from scripts.check_build_sources import REQUIRED, verify_sources


class BuildSourceTests(unittest.TestCase):
    def test_missing_renamed_and_empty_license_fail_before_packaging(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in REQUIRED:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('fixture', encoding='utf-8')
            verify_sources(root)
            (root / 'LICENSE').rename(root / 'LICENSE.txt')
            with self.assertRaisesRegex(ValueError, 'LICENSEは拡張子なし'):
                verify_sources(root)
            (root / 'LICENSE').write_bytes(b'')
            with self.assertRaisesRegex(ValueError, 'LICENSE'):
                verify_sources(root)
