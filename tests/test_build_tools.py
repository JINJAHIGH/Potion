"""Node.jsを使わない資材作成の検証。"""
import io
import os
import json
import shutil
import tempfile
from pathlib import Path
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from scripts import build
from scripts.build_console import Console, width
from scripts.build_log import Build, BuildError, FREEZE_STEPS, safe_text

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
        self.local = self.root / 'local'
        self.enterContext(patch.dict(os.environ, LOCALAPPDATA=str(self.local)))
        self.console = Mock()
        self.job = Build(self.root, self.console)
        self.addCleanup(self.job.log.close)

    def test_log_reuses_open_handle(self):
        self.job.log.write('先頭')
        path = self.job.log.path
        self.job.log.write('追記')
        self.assertEqual(len(list(path.parent.iterdir())), 1)
        self.assertIn('追記', path.read_text(encoding='utf-8'))
        self.assertFalse(self.local.exists())
        self.console.notice.assert_not_called()

    def test_append_failure_switches_to_local_and_keeps_previous_log(self):
        self.job.log.write('既存の行')
        path = self.job.log.path
        with patch.object(self.job.log.file, 'write', side_effect=OSError):
            self.job.log.write('元のビルドエラーを表示')
        self.job.log.write('second')
        logs = list((self.local / 'Potion/build-logs').glob('*.log'))
        self.assertEqual(len(logs), 1)
        self.assertIn('既存の行', path.read_text(encoding='utf-8'))
        self.assertIn('元のビルドエラーを表示', logs[0].read_text(encoding='utf-8'))
        self.assertIn('second', logs[0].read_text(encoding='utf-8'))
        self.console.notice.assert_called_once()

    def test_all_log_locations_fail_without_hiding_original_error(self):
        (self.root / 'build').touch()
        self.local.touch()
        with patch.object(build, 'package', side_effect=BuildError('original failure', 7)):
            self.assertEqual(build.execute(self.job, SimpleNamespace(prepare=False, mode='Release')), 7)
        self.assertIn('original failure', str(self.console.notice.call_args))
        self.assertEqual(self.console.result.call_args.args[2], {})

    def test_log_directory_creation_failure_uses_local_fallback(self):
        (self.root / 'build').touch()
        self.job.log.write('continued')
        self.assertEqual(self.job.log.path.parent, self.local / 'Potion/build-logs')
        self.assertIn('continued', self.job.log.path.read_text(encoding='utf-8'))

    def test_encoding_and_flags_from_legacy_console(self):
        scripts = self.root / 'scripts'
        scripts.mkdir()
        shutil.copyfile(ROOT/'scripts/build.ps1', scripts/'build.ps1')
        (scripts/'build.py').write_text(
            'import json, sys; print(json.dumps(sys.argv, ensure_ascii=False)); sys.exit(7)', encoding='utf-8')
        shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        body = ("[Console]::OutputEncoding=[Text.Encoding]::GetEncoding(932); "
                "& $env:PS_BUILD -Mode development -Python指定 $env:TEST_PYTHON -StageOnly -FullTests -Yes -Clean; "
                "$code=$LASTEXITCODE; [Console]::OutputEncoding.CodePage; exit $code")
        result = subprocess.run([shell, '-NoProfile', '-NonInteractive', '-Command', body],
                                env={**os.environ, 'PS_BUILD': str(scripts/'build.ps1'), 'TEST_PYTHON': sys.executable},
                                capture_output=True, encoding='utf-8', timeout=20)
        self.assertEqual(result.returncode, 7, result.stderr)
        argv, codepage = result.stdout.splitlines()
        self.assertEqual(json.loads(argv)[1:], ['--prepare', '--mode', 'Development', '--yes',
                                                '--stage-only', '--full-tests', '--clean'])
        self.assertEqual(codepage, '932')

    def test_process_drains_both_streams_preserves_arguments_and_exit(self):
        arguments = ['', '日本語 path', 'C:\\space path\\', 'a"b', r'\\"quoted"', '$(nothing) & ! %']
        script = self.root / 'streams.py'
        script.write_text("import sys,json\nfor i in range(1000):\n print('標準出力'+str(i));"
                          "print('標準エラー'+str(i),file=sys.stderr)\n"
                          "print(json.dumps(sys.argv[1:],ensure_ascii=False))\nsys.exit(7)\n", encoding='utf-8')
        with self.assertRaises(BuildError) as caught:
            self.job.run([sys.executable, script, *arguments])
        self.assertEqual(caught.exception.code, 7)
        lines = self.job.log.path.read_text(encoding='utf-8').splitlines()
        self.assertEqual(sum('標準出力' in line for line in lines), 1000)
        self.assertEqual(sum('標準エラー' in line for line in lines), 1000)
        self.assertEqual(json.loads(next(line[20:] for line in lines if line[20:].startswith('['))), arguments)

    def test_process_rejects_invalid_utf8(self):
        with self.assertRaises(UnicodeDecodeError):
            self.job.run([sys.executable, '-c', r"import sys;sys.stdout.buffer.write(b'\x93\n')"])

    def test_two_line_error_includes_filename_and_guidance(self):
        with self.assertRaisesRegex(BuildError, 'assets/potion.ico.*戻してください'):
            self.job.run([sys.executable, '-c', r"raise SystemExit('資材不足 assets/potion.ico\n戻してください')"])

    def test_version_check_uses_only_complete_stdout(self):
        result = self.job.run([sys.executable, '-c',
                               "import sys; print('debug'); print('other'); print('Potion 1.0.0', file=sys.stderr)"],
                              capture=True)
        self.assertEqual(result.stdout, 'debug\nother\n')
        self.assertIn('Potion 1.0.0', self.job.log.path.read_text(encoding='utf-8'))

    def test_interrupted_child_cancels_even_when_check_is_optional(self):
        with self.assertRaises(BuildError) as caught:
            self.job.run([sys.executable, '-c', 'raise SystemExit(130)'], check=False)
        self.assertEqual(caught.exception.code, 130)

    def test_build_runs_only_optional_unit_tests_and_stops_on_failure(self):
        def simulate(command, **options):
            if fail and command[1] == 'scripts/test_unit.py':
                raise BuildError('unit', 5)
            return subprocess.CompletedProcess(command, 0, 'ok')

        for full, fail in [(False, False), (True, False), (True, True)]:
            with self.subTest(full=full, fail=fail), patch.object(build, 'package') as package, \
                    patch.object(self.job, 'run', side_effect=simulate) as run:
                args = SimpleNamespace(mode='Development', prepare=True, in_use=False, full_tests=full)
                self.assertEqual(build.execute(self.job, args), 5 if fail else 0)
                invoked = [call.args[0][1:] for call in run.call_args_list]
                expected = [['scripts/check_dependencies.py', '--environment-only'],
                            ['scripts/check_build_sources.py'], ['scripts/check_dependencies.py'],
                            ['scripts/check_dependencies.py'], ['-m', 'pip', 'check'], ['scripts/build_assets.py']]
                if full:
                    expected.append(['scripts/test_unit.py'])
                self.assertEqual(invoked, expected)
                self.assertEqual(package.called, not fail)

    def test_declined_install_removes_plan_and_stops_before_build(self):
        def simulate(command, **options):
            if '--report' in command:
                plan = Path(command[command.index('--report') + 1])
                plan.write_text('{"install":[{"metadata":{"name":"sample","version":"1"}}]}', encoding='utf-8')
            return subprocess.CompletedProcess(command, int(not options.get('check', True)), 'ok')

        args = SimpleNamespace(mode='Release', prepare=True, yes=False, in_use=False)
        with patch.object(self.job, 'run', side_effect=simulate) as run, patch.object(build, 'package') as package, \
                patch('sys.stdin', io.StringIO()):
            self.assertEqual(build.execute(self.job, args), 130)
            self.assertEqual(self.console.result.call_args.args[0], '中止')
            self.assertFalse(Path(run.call_args.args[0][-3]).exists())
            package.assert_not_called()

    def test_log_and_console_strip_control_sequences_and_secrets(self):
        self.job.run([sys.executable, '-c',
                      r"print('\033[31mWARNING: https://user:pwd@site.invalid/file?sig=priv\033[0m')"])
        self.job.output(safe_text('ERROR: Authorization: Bearer fake-test-credential'), False)
        log = self.job.log.path.read_text(encoding='utf-8')
        for value in (log, str(self.console.notice.call_args_list)):
            self.assertNotIn('fake-test-credential', value)
            self.assertNotIn('user:pwd', value)
            self.assertNotIn('sig=priv', value)
            self.assertNotIn('\033', value)
        self.assertEqual([call.args[0] for call in self.console.notice.call_args_list], ['警告', 'エラー'])

    def test_freeze_ignores_duplicate_and_skipped_stages_and_never_reaches_100_on_error(self):
        for _, _, label in FREEZE_STEPS:
            self.assertLessEqual(width(label), 28)
        with patch('sys.stdout', io.StringIO()) as output:
            self.job.console = Console()
            self.job.step(24, 'PyInstaller の準備')
            for msg in ('Analyzing modules for base_library.zip', 'Analyzing C:\\app\\potion.py',
                        'hook-pandas.py', 'hook-pandas.py', 'hook-PIL.py', 'Building PKG', 'Building EXE'):
                self.job.output('123 INFO: ' + msg, True)
            self.job.step(98, '成果物の配置')
            self.job.result('失敗', '1.2秒', '試験エラー')
        lines = output.getvalue().splitlines()
        self.assertEqual([int(line.split('·')[1].partition('%')[0]) for line in lines if '%' in line],
                         [24, 28, 34, 63, 84, 88, 98])
        self.assertIn('ビルド失敗', output.getvalue())
        self.assertIn('試験エラー', output.getvalue())

    def test_batch_keeps_selected_directory_and_exit_code(self):
        project = self.root / '日本語 project'
        (project / 'scripts').mkdir(parents=True)
        (project / 'scripts/build.ps1').write_text(
            "param([string]$Mode, [switch]$Yes, [switch]$PauseOnExit)\n"
            "[Console]::OutputEncoding=[Text.UTF8Encoding]::new()\n"
            "Write-Output $PSScriptRoot\nWrite-Output $Mode\nif(-not $PauseOnExit){exit 1}\nexit 7\n",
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
