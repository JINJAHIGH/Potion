"""Windows PowerShell 5.1で、ビルド用Node.jsの検出を確認する。"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).absolute().parents[1]


@unittest.skipUnless(os.name == 'nt', 'Windows PowerShell専用')
class BuildToolsTests(unittest.TestCase):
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

    def install(self, folder, npm=True):
        folder.mkdir(parents=True)
        (folder / 'node.exe').touch()
        if npm:
            (folder / 'npm.cmd').touch()
        return folder / 'node.exe'

    def run_ps(self, body):
        shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        return subprocess.run(
            [str(shell), '-NoProfile', '-NonInteractive', '-Command',
             "[Console]::OutputEncoding=[Text.UTF8Encoding]::new(); "
             "$ErrorActionPreference='Stop'; "
             "$env:ProgramFiles=$env:POTION_TEST_PROGRAMS; "
             ". $env:POTION_TEST_TOOLS; " + body],
            env=self.env, capture_output=True, encoding='utf-8', timeout=20)

    def test_standard_install_without_path(self):
        node = self.install(self.root / 'programs/nodejs')
        result = self.run_ps("$tools=Resolve-BuildNode; $tools.Node; $tools.Npm; ($env:PATH -split ';')[0]")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(),
                         [str(node), str(node.with_name('npm.cmd')), str(node.parent)])

    def test_path_install_has_priority(self):
        self.install(self.root / 'programs/nodejs')
        node = self.install(self.root / 'path node')
        self.env['PATH'] = str(node.parent)
        result = self.run_ps('(Resolve-BuildNode).Node')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), str(node))

    def test_explicit_install_has_priority(self):
        self.install(self.root / 'programs/nodejs')
        node = self.install(self.root / 'custom node')
        self.env['POTION_TEST_NODE'] = str(node)
        result = self.run_ps('(Resolve-BuildNode -Node $env:POTION_TEST_NODE).Node')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), str(node))

    def test_runtime_without_npm_does_not_hide_complete_install(self):
        node = self.install(self.root / 'programs/nodejs')
        runtime = self.install(self.root / 'runtime', npm=False)
        self.env['PATH'] = str(runtime.parent)
        result = self.run_ps('(Resolve-BuildNode).Node')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), str(node))

    def test_invalid_explicit_path_does_not_fall_back(self):
        self.install(self.root / 'programs/nodejs')
        result = self.run_ps("Resolve-BuildNode -Node 'missing/node.exe'")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('指定したnode.exe', result.stderr)

    def test_missing_node_explains_build_requirement(self):
        result = self.run_ps('Resolve-BuildNode')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Node.jsとnpm', result.stderr)
        self.assertIn('-Node', result.stderr)

    def test_missing_npm_explains_repair(self):
        self.install(self.root / 'programs/nodejs', npm=False)
        result = self.run_ps('Resolve-BuildNode')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('npm.cmd', result.stderr)
        self.assertIn('再導入', result.stderr)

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
            "Write-BuildMessage $text")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), self.env['POTION_TEST_TEXT'])
        self.assertEqual((self.root / 'build.log').read_text(encoding='utf-8-sig').strip(),
                         self.env['POTION_TEST_TEXT'])

    def test_preflight_failure_is_logged_before_dependencies(self):
        result = subprocess.run(
            [str(Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'),
             '-NoProfile', '-File', str(ROOT / 'scripts/build.ps1'),
             '-Mode', 'Development', '-Yes', '-Python', sys.executable,
             '-Node', str(self.root / 'missing/node.exe')],
            capture_output=True, encoding='utf-8', timeout=20)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn('指定したnode.exe', result.stdout)
        self.assertNotIn('依存ライブラリの導入計画', result.stdout)
        log = Path(result.stdout.split('ログ: ')[-1].strip())
        self.assertIn('指定したnode.exe', log.read_text(encoding='utf-8-sig'))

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


if __name__ == '__main__':
    unittest.main()
