"""Node.jsを使わない資材作成の検証。"""
import os
import json
import shutil
import tempfile
from pathlib import Path
import subprocess
import sys
import unittest
ROOT=Path(__file__).absolute().parents[1]
class BuildToolsTests(unittest.TestCase):
 def test_assets_build_without_node_path(self):
  result=subprocess.run([sys.executable,str(ROOT/'scripts/build_assets.py')],env={**os.environ,'PATH':'' ,'PYTHONUTF8':'1','PYTHONIOENCODING':'utf-8'},capture_output=True)
  self.assertEqual(result.returncode,0,result.stderr)
  self.assertIn('同梱資材から画面を作成しました',result.stdout.decode('utf-8'))
  self.assertEqual((ROOT/'editor/src/app.js').read_bytes(),(ROOT/'potion/web/app.js').read_bytes())
  self.assertIn('type="module"',(ROOT/'potion/web/index.html').read_text(encoding='utf-8'))
 def test_build_has_no_node_command(self):
  source=(ROOT/'scripts/build.ps1').read_text(encoding='utf-8-sig')
  self.assertNotIn('node.exe',source);self.assertNotIn('npm.cmd',source)

 def test_thread_decode_error_is_a_test_failure(self):
  with tempfile.TemporaryDirectory() as folder:
   (Path(folder)/'test_thread.py').write_text("import threading,unittest\nclass Example(unittest.TestCase):\n def test_background(self):\n  def broken():b'\\x93'.decode('utf-8')\n  worker=threading.Thread(target=broken);worker.start();worker.join()\n",encoding='utf-8')
   result=subprocess.run([sys.executable,str(ROOT/'scripts/test_unit.py'),'--directory',folder],env={**os.environ,'PYTHONIOENCODING':'utf-8'},capture_output=True)
   self.assertEqual(result.returncode,1)
   self.assertIn('UnicodeDecodeError',result.stderr.decode('utf-8'))
   self.assertIn('試験中のスレッド例外',result.stderr.decode('utf-8'))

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
            "$code=Invoke-BuildProcess $env:POTION_TEST_PYTHON @($env:POTION_TEST_SOURCE); exit $code", encoding='cp932')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), self.env['POTION_TEST_TEXT'])
        self.assertEqual((self.root / 'build.log').read_text(encoding='utf-8-sig').strip(),
                         self.env['POTION_TEST_TEXT'])

    def test_process_drains_both_streams_preserves_arguments_and_exit(self):
        arguments=['','日本語 path','C:\\space path\\','a"b',r'\\"quoted"','$(nothing) & ! %']
        self.env.update(POTION_TEST_PYTHON=sys.executable,POTION_TEST_LOG=str(self.root/'process.log'),POTION_TEST_ARGS=json.dumps(arguments,ensure_ascii=False))
        script=self.root/'streams.py'
        script.write_text("import sys,json\nfor i in range(1000):\n print('標準出力'+str(i));print('標準エラー'+str(i),file=sys.stderr)\nprint(json.dumps(sys.argv[1:],ensure_ascii=False))\nsys.exit(7)\n",encoding='utf-8')
        self.env['POTION_TEST_SOURCE']=str(script)
        result=self.run_ps("Initialize-BuildEncoding; $ログ=$env:POTION_TEST_LOG; $items=ConvertFrom-Json $env:POTION_TEST_ARGS; $values=@($env:POTION_TEST_SOURCE)+$items; $code=Invoke-BuildProcess $env:POTION_TEST_PYTHON $values; exit $code")
        self.assertEqual(result.returncode,7,result.stderr)
        lines=(self.root/'process.log').read_text(encoding='utf-8').splitlines()
        self.assertEqual(sum(line.startswith('標準出力') for line in lines),1000)
        self.assertEqual(sum(line.startswith('標準エラー') for line in lines),1000)
        self.assertEqual(json.loads(next(line for line in lines if line.startswith('['))),arguments)

    def test_process_rejects_invalid_utf8(self):
        script=self.root/'invalid.py';script.write_text("import sys;sys.stdout.buffer.write(b'\\x93\\n')",encoding='utf-8')
        self.env.update(POTION_TEST_PYTHON=sys.executable,POTION_TEST_LOG=str(self.root/'process.log'),POTION_TEST_SOURCE=str(script))
        result=self.run_ps("$ログ=$env:POTION_TEST_LOG; Invoke-BuildProcess $env:POTION_TEST_PYTHON @($env:POTION_TEST_SOURCE)")
        self.assertNotEqual(result.returncode,0)

    def test_build_browser_tests_are_explicit_and_failure_blocks_packaging(self):
        project=self.root/'build fixture';scripts=project/'scripts';scripts.mkdir(parents=True)
        shutil.copyfile(ROOT/'scripts/build.ps1',scripts/'build.ps1')
        helper=(ROOT/'scripts/build_tools.ps1').read_text(encoding='utf-8-sig')
        helper+='''
function Invoke-BuildProcess([string]$Executable,[string[]]$Arguments) {
 [IO.File]::AppendAllText($env:POTION_TEST_CALLS,(ConvertTo-Json -InputObject @($Arguments) -Compress)+[Environment]::NewLine)
 if($Arguments -contains '--report') { [IO.File]::WriteAllText($Arguments[[Array]::IndexOf($Arguments,'--report')+1],'{"install":[]}') }
 if($env:POTION_TEST_FAIL_BROWSER -eq '1' -and $Arguments[0] -eq 'scripts/test_browser.py'){return 5}
 return 0
}
'''
        (scripts/'build_tools.ps1').write_text(helper,encoding='utf-8-sig')
        shell=str(Path(os.environ['SystemRoot'])/'System32/WindowsPowerShell/v1.0/powershell.exe')
        for browser,fail in [(False,False),(True,False),(True,True)]:
            with self.subTest(browser=browser,fail=fail):
                calls=self.root/f'calls-{browser}-{fail}.jsonl'
                env={**os.environ,'POTION_TEST_CALLS':str(calls),'POTION_TEST_FAIL_BROWSER':str(int(fail))}
                command=[shell,'-NoProfile','-File',str(scripts/'build.ps1'),'-Mode','Development','-Yes','-Python',sys.executable]
                if browser:command.append('-BrowserTests')
                result=subprocess.run(command,env=env,capture_output=True,timeout=20)
                self.assertEqual(result.returncode,1 if fail else 0,result.stderr)
                invoked=[json.loads(line) for line in calls.read_text(encoding='utf-8').splitlines()]
                self.assertEqual(any(args[0]=='scripts/test_browser.py' for args in invoked),browser)
                self.assertEqual(any(args[0]=='scripts/build.py' for args in invoked),not fail)
                self.assertFalse(any('--report' in args for args in invoked))
                self.assertFalse(any(args[0]=='scripts/test_unit.py' for args in invoked))
                if not fail:
                    package=next(args for args in invoked if args[0]=='scripts/build.py')
                    self.assertNotIn('--unit-tests-passed',package)
                if browser:self.assertTrue(any('--browser-tests' in args for args in invoked))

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
