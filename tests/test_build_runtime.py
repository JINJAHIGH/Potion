"""PATH上の他アプリのDLLを配布物へ混入させない。"""
import importlib.util
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).absolute().parents[1]
spec=importlib.util.spec_from_file_location('build_runtime',ROOT/'scripts/build_runtime.py')
runtime=importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)

@unittest.skipUnless(os.name=='nt','Windows専用')
class RuntimeTests(unittest.TestCase):
    def test_actual_resolver_excludes_foreign_dll_and_keeps_parent_path(self):
        from PyInstaller.depend.bindepend import resolve_library_path
        with tempfile.TemporaryDirectory() as folder:
            source=Path(os.environ['SystemRoot'])/'System32/msvcp140.dll'
            foreign=Path(folder)/source.name
            shutil.copyfile(source,foreign)
            inherited=folder+os.pathsep+os.environ['PATH']
            with patch.dict(os.environ,PATH=inherited):
                self.assertEqual(Path(resolve_library_path(source.name)),foreign)
                env=runtime.build_environment()
                self.assertEqual(os.environ['PATH'],inherited)
                with patch.dict(os.environ,env,clear=True):
                    self.assertEqual(Path(resolve_library_path(source.name)),source)

    def test_toc_rejects_foreign_runtime_and_accepts_system_and_vendor_names(self):
        with tempfile.TemporaryDirectory() as folder:
            toc=Path(folder)/'Analysis-00.toc'
            system=Path(os.environ['SystemRoot'])/'System32/msvcp140.dll'
            valid=[('msvcp140.dll',str(system),'BINARY'),('numpy.libs/msvcp140-hash.dll',str(Path(folder)/'vendor.dll'),'BINARY')]
            toc.write_text(repr(([],valid)),encoding='utf-8')
            self.assertEqual(runtime.verify_runtime_sources(toc),[valid[0][:2]])
            invalid=valid+[('vcruntime140.dll',str(Path(folder)/'java/vcruntime140.dll'),'BINARY')]
            toc.write_text(repr(([],invalid)),encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'他アプリ由来'):runtime.verify_runtime_sources(toc)
            toc.write_text('([], [])',encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'確認できません'):runtime.verify_runtime_sources(toc)
