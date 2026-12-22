"""Node.jsを使わない資材作成の検証。"""
import os
import shutil
import tempfile
from pathlib import Path
import subprocess
import sys
import unittest
ROOT=Path(__file__).absolute().parents[1]
class BuildToolsTests(unittest.TestCase):
 def test_assets_build_without_node_path(self):
  result=subprocess.run([sys.executable,str(ROOT/'scripts/build_assets.py')],env={**os.environ,'PATH':'' ,'PYTHONUTF8':'1'},capture_output=True,text=True,encoding='utf-8')
  self.assertEqual(result.returncode,0,result.stderr)
  self.assertEqual((ROOT/'editor/src/app.js').read_bytes(),(ROOT/'potion/web/app.js').read_bytes())
  self.assertIn('type="module"',(ROOT/'potion/web/index.html').read_text(encoding='utf-8'))
 def test_build_has_no_node_command(self):
  source=(ROOT/'scripts/build.ps1').read_text(encoding='utf-8-sig')
  self.assertNotIn('node.exe',source);self.assertNotIn('npm.cmd',source)

@unittest.skipUnless(os.name == "nt", "Windows PowerShell専用")
class BuildEncodingAndBatchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='potion build ')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.env = dict(os.environ)
        self.env.update(PATH='', PROGRAMFILES=str(self.root / 'programs'),
                        LOCALAPPDATA=str(self.root / 'local'))
        self.env['PROGRAMFILES(X86)'] = str(self.root / 'x86')
        self.env['POTION_TEST_PROGRAMS'] = str(self.root / 'programs')
        self.env['POTION_TEST_TOOLS'] = str(ROOT / 'scripts/build_tools.ps1')

    def run_ps(self, body, encoding='utf-8'):
        shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        return subprocess.run(
            [str(shell), '-NoProfile', '-NonInteractive', '-Command',
             "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); "
             "$ErrorActionPreference='Stop'; "
             "$env:ProgramFiles=$env:POTION_TEST_PROGRAMS; "
             ". $env:POTION_TEST_TOOLS; " + body],
            env=self.env, capture_output=True, encoding=encoding, timeout=20)

    def test_log_append_when_another_handle_denies_reads(self):
        self.env['POTION_TEST_LOG'] = str(self.root / 'build.log')
        self.env['POTION_TEST_TEXT'] = '固定依存を確認しました。'
        (self.root / 'build.log').write_text('既存の行\n', encoding='utf-8')
        result = self.run_ps(
            "$ログ=$env:POTION_TEST_LOG; "
            "$handle=[IO.File]::Open($ログ,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::Write,[IO.FileShare]::Write); "
            "try { Write-BuildMessage $env:POTION_TEST_TEXT } finally { $handle.Dispose() }")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), self.env['POTION_TEST_TEXT'])
        self.assertEqual((self.root / 'build.log').read_text(encoding='utf-8-sig').splitlines(),
                         ['既存の行', self.env['POTION_TEST_TEXT']])

    def test_log_failure_preserves_message_and_uses_local_fallback(self):
        blocked = self.root / 'unwritable.log'
        blocked.mkdir()
        self.env['POTION_TEST_LOG'] = str(blocked)
        self.env['POTION_TEST_TEXT'] = '元のビルドエラーを表示'
        result = self.run_ps("$ログ=$env:POTION_TEST_LOG; Write-BuildMessage $env:POTION_TEST_TEXT; Write-BuildMessage 'second'")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(self.env['POTION_TEST_TEXT'], result.stdout)
        logs = list((self.root / 'local/Potion/build-logs').glob('*.log'))
        self.assertEqual(len(logs), 1)
        self.assertIn(self.env['POTION_TEST_TEXT'], logs[0].read_text(encoding='utf-8-sig'))
        self.assertIn('second', logs[0].read_text(encoding='utf-8-sig'))

    def test_all_log_locations_fail_without_hiding_original_error(self):
        blocked = self.root / 'unwritable.log'
        blocked.mkdir()
        local = self.root / 'not-a-folder'
        local.write_text('fixture', encoding='utf-8')
        self.env.update(POTION_TEST_LOG=str(blocked), LOCALAPPDATA=str(local))
        result = self.run_ps("$ログ=$env:POTION_TEST_LOG; Write-BuildMessage 'original failure'; Write-BuildMessage 'still visible'; exit 7")
        self.assertEqual(result.returncode, 7)
        self.assertIn('original failure', result.stdout)
        self.assertIn('still visible', result.stdout)
        self.assertEqual(result.stderr, '')

    def test_log_directory_creation_failure_uses_local_fallback(self):
        blocked = self.root / 'not-a-folder'
        blocked.write_text('fixture', encoding='utf-8')
        self.env['POTION_TEST_LOG'] = str(blocked / 'logs')
        result = self.run_ps("Initialize-BuildLog $env:POTION_TEST_LOG; Write-BuildMessage 'continued'")
        self.assertEqual(result.returncode, 0, result.stderr)
        logs = list((self.root / 'local/Potion/build-logs').glob('*.log'))
        self.assertEqual(len(logs), 1)
        self.assertIn('continued', logs[0].read_text(encoding='utf-8-sig'))

    def test_encoding_initialization_preserves_host_code_page(self):
        result = self.run_ps("[Console]::OutputEncoding=[Text.Encoding]::GetEncoding(932); Initialize-BuildEncoding; [Console]::OutputEncoding.CodePage")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), '932')

    def test_japanese_output_and_log_from_legacy_console(self):
        self.env['POTION_TEST_PYTHON'] = sys.executable
        self.env['POTION_TEST_LOG'] = str(self.root / 'build.log')
        self.env['POTION_TEST_TEXT'] = '固定依存を確認しました。'
        source = self.root / 'output.py'
        source.write_text('import os; print(os.environ["POTION_TEST_TEXT"])', encoding='utf-8')
        self.env['POTION_TEST_SOURCE'] = str(source)
        result = self.run_ps(
            "[Console]::OutputEncoding=[Text.Encoding]::GetEncoding(932); "
            "Initialize-BuildEncoding; $ログ=$env:POTION_TEST_LOG; "
            "$text=& $env:POTION_TEST_PYTHON $env:POTION_TEST_SOURCE; "
            "Write-BuildMessage $text", encoding='cp932')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), self.env['POTION_TEST_TEXT'])
        self.assertEqual((self.root / 'build.log').read_text(encoding='utf-8-sig').strip(),
                         self.env['POTION_TEST_TEXT'])

    def test_batch_keeps_selected_directory_and_exit_code(self):
        project = self.root / '日本語 project'
        (project / 'scripts').mkdir(parents=True)
        (project / 'scripts/build.ps1').write_text(
            "param([string]$Mode, [switch]$Yes)\n"
            "[Console]::OutputEncoding=[Text.UTF8Encoding]::new()\n"
            "Write-Output $PSScriptRoot\nWrite-Output $Mode\nexit 7\n",
            encoding='utf-8-sig')
        for filename, mode in [('ビルド実行_開発用.bat', 'Development'),
                               ('ビルド実行_リリース用.bat', 'Release')]:
            with self.subTest(mode=mode):
                batch = project / filename
                shutil.copyfile(ROOT / filename, batch)
                result = subprocess.run(
                    [os.environ['COMSPEC'], '/d', '/c', str(batch), '-Yes'],
                    cwd=self.root, input='\n', capture_output=True,
                    encoding='utf-8', errors='replace', timeout=20)
                self.assertEqual(result.returncode, 7, result.stdout + result.stderr)
                self.assertEqual(Path(result.stdout.splitlines()[0]).resolve(),
                                 (project / 'scripts').resolve())
                self.assertIn(mode, result.stdout)
