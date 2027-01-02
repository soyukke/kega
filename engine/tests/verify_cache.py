#!/usr/bin/env python3
"""Mutation and lifecycle checks for verification PASS records."""

import contextlib
import io
import json
import os
import shutil
import subprocess
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools'))
from verify_cache import Cache, digest, engine_key, engine_rule, stage_key, test_record, tests_snapshot


class VerifyCacheTests(unittest.TestCase):
    def test_verify_all_twice(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'games').mkdir()
            game = root / 'external-game'
            game.mkdir()
            (game / 'kega.json').write_text('{"tests": []}')
            (game / 'verify.json').write_text('{"budgets": {"web_first_load_mb": 1}}')
            (root / 'engine' / 'rules').mkdir(parents=True)
            calls = []
            def run(*args, **kwargs):
                calls.append(args)
                if isinstance(args[0], list) and args[0][2] == 'verify-traces':
                    return True, 0.04, json.dumps({step: [True, 0.02, 'checked\n'] for step in ('trace', 'mbt')})
                return True, 0.01, 'checked\n'
            with patch.object(verify, 'ROOT', root), patch.object(verify, 'game_dir', return_value=game), patch.object(verify, '_run_captured', side_effect=run), patch.object(verify, '_run_game_tests', side_effect=run), patch.object(verify.verify_cache, 'runtime', return_value='fixed'), patch.dict(os.environ, {'KEGA_VERIFY_FULL': '0', 'KEGA_VERIFY_WEB': '0'}), contextlib.redirect_stdout(io.StringIO()) as output:
                def verify_once(web):
                    calls.clear()
                    with patch.dict(os.environ, {'KEGA_VERIFY_WEB': '1' if web else '0'}):
                        self.assertTrue(verify.verify_all('hello', str(root / 'binary'), 'kizu', True, 0, True, '-'))
                    return [args[0][1:] for args in calls if isinstance(args[0], list)]

                daily = verify_once(False)
                self.assertTrue(any(cmd[1] == 'budgets' for cmd in daily))
                self.assertTrue(any(cmd[0].endswith('/text_card.py') for cmd in daily))
                self.assertFalse(any(cmd[0].endswith('/touch_run.py') or cmd[1] == 'first-load' or cmd[-1] == '--web' for cmd in daily))
                self.assertEqual(len(verify_once(False)), 1)
                for cached in (False, True):
                    release = verify_once(True)
                    self.assertEqual(any(cmd[1] == 'budgets' for cmd in release), not cached)
                    self.assertTrue(any(cmd[0].endswith('/touch_run.py') for cmd in release))
                    self.assertTrue(any(cmd[1] == 'first-load' for cmd in release))
                    self.assertTrue(any(cmd[0].endswith('/text_card.py') and cmd[-1] == '--web' for cmd in release))
                    self.assertEqual(sum(cmd[1] == 'rules' for cmd in release), 2)
                self.assertEqual(len(verify_once(False)), 1)
                self.assertIn('verify: mbt ok (0 s, cached)', output.getvalue())
                (game / 'verify.json').write_text('{"budgets": {"web_first_load_mb": 2}}')
                self.assertEqual(sum(cmd[1] == 'rules' for cmd in verify_once(False)), 1)
                tests = game / 'tests' / 'core'
                tests.mkdir(parents=True)
                (tests / 'state_test.kizu').write_text('test "core" {}')
                for fast in ('0', '1'):
                    with patch.dict(os.environ, {'KEGA_VERIFY_FAST': fast}):
                        for _ in range(2):
                            self.assertEqual(sum(cmd[1] == 'core' for cmd in verify_once(False)), 1)

    def test_native_checks_start_before_web_build_finishes(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'games').mkdir()
            game = root / 'sample'
            game.mkdir()
            (game / 'states.json').write_text('{"runs": ["states"], "machines": {}}')
            (root / 'engine' / 'rules').mkdir(parents=True)
            sampling = threading.Event()
            web_ready = threading.Event()

            def run(cmd, env=None):
                if cmd[1] == '_verify-build' and cmd[-1] == 'web':
                    self.assertTrue(sampling.wait(5))
                    web_ready.set()
                if cmd[2] == 'budgets':
                    self.assertTrue(web_ready.is_set())
                return True, 0.0, ''

            def sample(*args, **kwargs):
                sampling.set()
                return subprocess.CompletedProcess(args, 0)

            traces = json.dumps({step: [True, 0, ''] for step in ('trace', 'mbt')})
            with (patch.object(verify, 'ROOT', root),
                  patch.object(verify, 'game_dir', return_value=game),
                  patch.object(verify, 'load_config', return_value={'runs': ['states']}),
                  patch.object(verify, '_run_captured', side_effect=run),
                  patch.object(verify, '_run_game_tests', return_value=(True, 0, '')),
                  patch.object(verify, '_run_traces', return_value=(True, 0, traces)),
                  patch.object(verify.subprocess, 'run', side_effect=sample),
                  patch.object(verify.verify_cache, 'runtime', return_value='fixed'),
                  patch.dict(os.environ, {'KEGA_VERIFY_WEB': '0'}),
                  contextlib.redirect_stdout(io.StringIO())):
                self.assertTrue(verify.verify_all('sample', 'headless', 'kizu', True, 0, None, '-'))

    def test_fmt_checks_later_files_and_invalidates_by_content(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = [root / name for name in ('a.kizu', 'b.kizu')]
            for path in files:
                path.write_text('good')
            rule = {'id': 'fmt', 'files': ['*.kizu'], 'message': 'format'}
            reports = []
            cache = Cache(root / 'cache.json')
            cache.full = False
            def fmt(args, **kwargs):
                paths = [Path(arg) for arg in args[2:] if arg != '--check']
                if '--check' in args:
                    return subprocess.CompletedProcess(args, any(p.read_text() != 'good' for p in paths))
                return subprocess.CompletedProcess(args, 0, b'good')
            with patch.object(verify, 'game_dir', return_value=root), patch.object(verify.shutil, 'which', return_value=__file__), patch.object(verify.subprocess, 'run', side_effect=fmt) as run:
                def check():
                    verify.check_fmt(rule, 'sample', [], 'kizu', lambda *args: reports.append(args), cache)
                    # WHY: Separate rule invocations load a fresh set of cache hits.
                    cache.hits.clear()
                check()
                self.assertEqual(len(run.call_args.args[0]), 5)
                files[1].write_text('bad')
                run.reset_mock()
                check()
                self.assertEqual(reports, [('fmt', 'format', files[1])])
                self.assertEqual([call.args[0][-1] for call in run.call_args_list], [str(files[1])] * 2)

    def test_trace_and_mbt_share_replay_and_validate_it(self):
        import tla
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'replays').mkdir()
            (root / 'replays' / 'finish.json').write_text('{"args":["finish"],"expect":["expected"]}')
            config = {'runs': ['states'], 'machines': {'flow': {'initial': ['a'], 'moves': {'a': ['b'], 'b': []}}}}
            replay = 'set flow a\nstep 0 begin 0\nset flow b\nstep 0 frame 1\nwrong\n'
            with patch.object(tla, 'game_dir', return_value=root), patch.object(tla, 'load_config', return_value=config), patch.object(tla, 'states_lines', return_value=[]), patch.object(tla.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, replay)) as run:
                output = io.StringIO()
                with contextlib.redirect_stdout(output):
                    self.assertFalse(tla.verify_traces('sample', 'headless'))
                results = json.loads(output.getvalue())
                self.assertFalse(results['trace'][0])
                self.assertIn('wrong', results['trace'][2])
                self.assertTrue(results['mbt'][0])
                run.assert_called_once()
                run.reset_mock()

                def states_after_replay():
                    run.assert_called_once()
                    return []

                self.assertFalse(tla.trace_results('sample', 'headless', states_after_replay)['trace'][0])
                run.assert_called_once()

    def test_command_cache_requires_declared_unchanged_inputs(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / 'game'
            (game / 'rules').mkdir(parents=True)
            rule = {'kind': 'command', 'id': 'probe', 'command': ['sh', 'probe.sh'], 'message': 'probe'}
            rule_path = game / 'rules' / 'probe.json'
            rule_path.write_text(json.dumps(rule))
            script = game / 'probe.sh'
            script.write_text('exit 0\n')
            env = {'KEGA_RULE_CACHE': str(root / 'cache'), 'KEGA_RULE_CONTEXT': 'fixture',
                   'KEGA_RULES_MODE': 'all', 'KEGA_RULES_SCOPE': 'all', 'KEGA_VERIFY_FULL': '0'}
            with patch.object(verify, 'ROOT', root), patch.object(verify, 'game_dir', return_value=game), patch.dict(os.environ, env), contextlib.redirect_stdout(io.StringIO()):
                with patch.object(verify, 'check_command', wraps=verify.check_command) as check:
                    self.assertTrue(verify.rules('sample', 'kizu'))
                    self.assertTrue(verify.rules('sample', 'kizu'))
                    self.assertEqual(check.call_count, 2)
                    rule_path.write_text(json.dumps({**rule, 'inputs': ['probe.sh']}))
                    self.assertTrue(verify.rules('sample', 'kizu'))
                    self.assertTrue(verify.rules('sample', 'kizu'))
                    self.assertEqual(check.call_count, 3)
                    script.write_text('exit 1\n')
                    self.assertFalse(verify.rules('sample', 'kizu'))
                    self.assertFalse(verify.rules('sample', 'kizu'))
                    self.assertEqual(check.call_count, 5)

    def test_browser_rules(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            rules = root / 'engine' / 'rules'
            rules.mkdir(parents=True)
            for mode in ('optional', 'required'):
                (rules / f'{mode}.json').write_text(
                    '{"kind": "command", "id": "' + mode + '", "browser": "' + mode + '", "command": ["' + mode + '"]}'
                )
            with patch.object(verify, 'ROOT', root), patch.object(verify, 'game_dir', return_value=root / 'games' / 'hello'), patch.object(verify.subprocess, 'run') as run, contextlib.redirect_stdout(io.StringIO()):
                run.return_value.returncode = 0
                for web, expected in [('0', [['optional', '--no-web']]), ('1', [['optional'], ['required']])]:
                    with patch.dict(os.environ, {'KEGA_VERIFY_WEB': web, 'KEGA_RULES_SCOPE': 'all', 'KEGA_RULES_MODE': 'all'}):
                        self.assertTrue(verify.rules('hello', 'kizu'))
                    self.assertEqual(sorted(call.args[0] for call in run.call_args_list), expected)
                    run.reset_mock()

    def test_cli_web_options(self):
        root = Path(__file__).resolve().parents[2]
        binary = root / 'build' / 'kega'
        if not binary.is_file():
            self.skipTest('run ./kega to build the CLI')
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / 'kega'
            (repo / 'build').mkdir(parents=True)
            (repo / 'engine' / 'cli').mkdir(parents=True)
            (repo / 'tools').mkdir()
            game = Path(tmp) / 'hello'
            game.mkdir()
            (game / 'kizu.toml').write_text('[package]\nname = "hello"\n')
            (game / 'kega.json').write_text('{"title":"Hello","port":8767,"luau_roots":[],"tests":[],"targets":["fixture"]}')
            cli = repo / 'kega'
            shutil.copy2(root / 'kega', cli)
            shutil.copy2(binary, repo / 'build' / 'kega')
            (repo / 'build' / 'kega').touch()
            kizu = repo / 'tools' / 'kizu'
            kizu.write_text('#!/bin/sh\necho v0.48.0\n')
            kizu.chmod(0o755)
            (repo / 'tools' / 'verify.py').write_text(
                'import os, sys\n'
                'print("mode=" + sys.argv[1])\n'
                'print("game=" + sys.argv[2])\n'
                'print("web=" + str("--web" in sys.argv or os.environ.get("KEGA_VERIFY_WEB") == "1"))\n'
                'print("fast=" + str("--fast" in sys.argv or os.environ.get("KEGA_VERIFY_FAST") == "1"))\n'
                'print("full=" + str("--full" in sys.argv))\n'
            )
            for args, env_web, mode, web, fast, full in [
                (['verify', '.'], '0', 'all', False, False, False),
                (['verify', '--web', '.', '--full'], '0', 'all', True, False, True),
                (['verify-web', '.'], '0', 'all', True, False, False),
                (['verify', '.'], '1', 'all', True, False, False),
                (['verify', '--fast', '.'], '0', 'all', False, True, False),
                (['verify-fast', '.', '--full'], '0', 'all', False, True, True),
                (['verify', '--core', '.'], '0', 'core', False, False, False),
                (['verify-core', '.', '--full'], '0', 'core', False, False, True),
            ]:
                with self.subTest(args=args, env_web=env_web):
                    done = subprocess.run([str(cli), *args], cwd=game, capture_output=True, text=True,
                                          env={**os.environ, 'KEGA_KIZU': str(kizu), 'KEGA_VERIFY_WEB': env_web, 'KEGA_VERIFY_FAST': '0'})
                    self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                    self.assertIn(f'mode={mode}\ngame={game.resolve()}\nweb={web}\nfast={fast}\nfull={full}\n', done.stdout)

    def test_game_dependent_rules_are_live(self):
        root = Path('/repo')
        rule = {'root': 'kega', 'kind': 'command', 'id': 'self-test'}
        self.assertTrue(engine_rule(root / 'engine/rules/self.json', rule, root))
        self.assertFalse(engine_rule(root / 'games/sample/rules/self.json', rule, root))
        for kind in ('generated', 'ir-reach'):
            self.assertFalse(engine_rule(root / 'engine/rules/self.json', {**rule, 'kind': kind}, root))
        for name in ('kega-pin', 'leak-check', 'engine-files-tracked'):
            self.assertFalse(engine_rule(root / 'engine/rules/self.json', {**rule, 'id': name}, root))

    def test_orchestration_id_is_not_an_input(self):
        import verify_cache
        with patch.object(verify_cache, 'digest', side_effect=lambda paths, extra: extra), patch.dict(os.environ, {'CODEX_TOOL_CALL_ID': 'first', 'TERM_SESSION_ID': 'sess-a', 'T3_THREAD_ID': 't1'}):
            first = verify_cache.runtime()
            os.environ['CODEX_TOOL_CALL_ID'] = 'second'
            os.environ['TERM_SESSION_ID'] = 'sess-b'
            os.environ['T3_THREAD_ID'] = 't2'
            self.assertEqual(first, verify_cache.runtime())
            with patch.dict(os.environ, {'KEGA_LANG': 'ja'}):
                self.assertNotEqual(first, verify_cache.runtime())

    def test_stage_keys_ignore_unrelated_tests_and_media(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / 'game'
            (game / 'src').mkdir(parents=True)
            (game / 'tests').mkdir()
            (game / 'web' / 'audio').mkdir(parents=True)
            (game / 'src' / 'app.kizu').write_text('one')
            (game / 'tests' / 'app.mjs').write_text('t1')
            (game / 'web' / 'audio' / 'hit.wav').write_bytes(b'a')
            binary = root / 'headless'
            binary.write_bytes(b'bin')
            steps = ('states', 'replays', 'trace-mbt', 'assets', 'layout', 'budgets', 'test')
            def keys():
                return {s: stage_key(root, game, binary, s, 'runtime') for s in steps}
            before = keys()
            (game / 'tests' / 'app.mjs').write_text('t2')
            after = keys()
            for s in ('states', 'replays', 'trace-mbt', 'assets', 'layout', 'budgets'):
                self.assertEqual(before[s], after[s], s)
            self.assertNotEqual(before['test'], after['test'])
            before = after
            (game / 'web' / 'audio' / 'hit.wav').write_bytes(b'b')
            after = keys()
            for s in ('states', 'replays', 'trace-mbt', 'budgets'):
                self.assertEqual(before[s], after[s], s)
            for s in ('assets', 'layout', 'test'):
                self.assertNotEqual(before[s], after[s], s)

    def test_core_stage_key_isolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'tools').mkdir()
            (root / 'engine' / 'rules').mkdir(parents=True)
            game = root / 'game'
            (game / 'src' / 'core').mkdir(parents=True)
            (game / 'src' / 'game').mkdir(parents=True)
            (game / 'tests' / 'core').mkdir(parents=True)
            (game / 'web' / 'audio').mkdir(parents=True)
            (game / 'src' / 'core' / 'state.kizu').write_text('v1')
            (game / 'src' / 'game' / 'draw.kizu').write_text('d1')
            (game / 'tests' / 'core' / 'main.kizu').write_text('t1')
            (game / 'web' / 'audio' / 'hit.wav').write_bytes(b'a')
            binary = root / 'headless'
            binary.write_bytes(b'bin')
            k0 = stage_key(root, game, binary, 'core', 'runtime')
            (game / 'src' / 'game' / 'draw.kizu').write_text('d2')
            (game / 'web' / 'audio' / 'hit.wav').write_bytes(b'b')
            self.assertEqual(k0, stage_key(root, game, binary, 'core', 'runtime'))
            (game / 'src' / 'core' / 'state.kizu').write_text('v2')
            k1 = stage_key(root, game, binary, 'core', 'runtime')
            self.assertNotEqual(k0, k1)
            (game / 'tests' / 'core' / 'main.kizu').write_text('t2')
            k2 = stage_key(root, game, binary, 'core', 'runtime')
            self.assertNotEqual(k1, k2)

    def test_generated_rule_cache_with_inputs(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / 'game'
            (game / 'rules').mkdir(parents=True)
            (game / 'data.txt').write_text('v1')
            (game / 'out.txt').write_text('v1')
            script = game / 'gen.py'
            script.write_text('from pathlib import Path\nPath("out.txt").write_text(Path("data.txt").read_text())\n')
            rule = {
                'kind': 'generated',
                'id': 'gen-out',
                'command': [sys.executable, 'gen.py'],
                'inputs': ['data.txt', 'gen.py'],
                'outputs': ['out.txt'],
                'message': 'out of date',
            }
            (game / 'rules' / 'gen-out.json').write_text(json.dumps(rule))
            env = {'KEGA_RULE_CACHE': str(root / 'cache'), 'KEGA_RULE_CONTEXT': 'fixture',
                   'KEGA_RULES_MODE': 'generated', 'KEGA_RULES_SCOPE': 'all', 'KEGA_VERIFY_FULL': '0'}
            with patch.object(verify, 'ROOT', root), patch.object(verify, 'game_dir', return_value=game), patch.dict(os.environ, env), contextlib.redirect_stdout(io.StringIO()):
                with patch.object(verify, 'check_generated', wraps=verify.check_generated) as check:
                    self.assertTrue(verify.rules('sample', 'kizu'))
                    self.assertTrue(verify.rules('sample', 'kizu'))
                    self.assertEqual(check.call_count, 1)
                    (game / 'data.txt').write_text('v2')
                    self.assertFalse(verify.rules('sample', 'kizu'))
                    self.assertEqual(check.call_count, 2)

    def test_clean_external_submodule_skips_engine_rules_and_fast_mode(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'games').mkdir()
            (root / 'engine' / 'rules').mkdir(parents=True)
            game = root / 'external-game'
            game.mkdir()
            (game / 'kega.json').write_text('{"targets": ["web", "mac", "win"], "tests": []}')
            calls = []
            def run(cmd, env=None, **kwargs):
                calls.append((cmd, env or {}))
                if len(cmd) > 2 and cmd[2] == 'check':
                    return True, 0.01, 'spec: Koto・Python (TLC なし)'
                return True, 0.01, 'ok\n'
            traces = json.dumps({step: [True, 0.0, 'ok\n'] for step in ('trace', 'mbt')})
            with (patch.object(verify, 'ROOT', root),
                  patch.object(verify, 'game_dir', return_value=game),
                  patch.object(verify, 'is_clean_external_submodule', return_value=True),
                  patch.object(verify, '_run_captured', side_effect=run),
                  patch.object(verify, '_run_game_tests', return_value=(True, 0.01, 'test ok\n')),
                  patch.object(verify, '_run_traces', return_value=(True, 0.01, traces)),
                  patch.object(verify.verify_cache, 'runtime', return_value='fixed'),
                  contextlib.redirect_stdout(io.StringIO()) as out):
                with patch.dict(os.environ, {'KEGA_VERIFY_WEB': '0', 'KEGA_VERIFY_FAST': '0', 'KEGA_VERIFY_FULL': '0', 'KEGA_VERIFY_ENGINE': '0'}):
                    self.assertTrue(verify.verify_all('ext', str(root / 'bin'), 'kizu', True, 0, None, str(root / 'build/ext.ir')))
                self.assertIn('rules: engine skipped (clean submodule)', out.getvalue())
                self.assertFalse(any(env.get('KEGA_RULES_SCOPE') == 'engine' for _, env in calls))
                self.assertTrue(any(cmd[1] == '_verify-build' and cmd[-1] == 'ir' for cmd, _ in calls))
                calls.clear()
                with patch.dict(os.environ, {'KEGA_VERIFY_WEB': '0', 'KEGA_VERIFY_FAST': '1', 'KEGA_VERIFY_FULL': '0'}):
                    self.assertTrue(verify.verify_all('ext', str(root / 'bin'), 'kizu', True, 0, None, '-'))
                self.assertTrue(any(cmd[1] == '_verify-build' and cmd[-1] == 'web-fast' for cmd, _ in calls))
                self.assertFalse(any(cmd[1] == '_verify-build' and cmd[-1] in ('web', 'ir') for cmd, _ in calls))
                self.assertTrue(any(env.get('KEGA_RULES_MODE') == 'fast' for _, env in calls))
                self.assertFalse(any(len(cmd) > 2 and cmd[2] in ('budgets', 'states', 'balance') for cmd, _ in calls))
                self.assertFalse(any(cmd[2:3] == ['koto'] for cmd, _ in calls))
                with patch.dict(os.environ, {'KEGA_VERIFY_WEB': '0', 'KEGA_VERIFY_FULL': '0'}):
                    calls.clear()
                    with patch.dict(os.environ, {'KEGA_VERIFY_FAST': '0'}):
                        self.assertTrue(verify.verify_all('ext', str(root / 'bin'), 'kizu', True, 0, None, str(root / 'build/ext.ir')))
                    self.assertTrue(any(cmd[2:3] == ['check'] for cmd, _ in calls))
                    (game / 'states.json').write_text('{}')
                    with patch.dict(os.environ, {'KEGA_VERIFY_FAST': '1'}):
                        for expected in (1, 0, 1):
                            calls.clear()
                            self.assertTrue(verify.verify_all('ext', str(root / 'bin'), 'kizu', True, 0, None, '-'))
                            self.assertEqual(sum(cmd[2:3] == ['koto'] for cmd, _ in calls), expected)
                            if not expected:
                                (game / 'machines.json').write_text('{}')

    def test_tree_mutations(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'engine').mkdir()
            (root / 'games').mkdir()
            path = root / 'engine' / 'sim.kizu'
            path.write_text('one')
            before = engine_key(root, 'runtime')
            path.write_text('two')
            self.assertNotEqual(before, engine_key(root, 'runtime'))
            path.write_text('one')
            self.assertEqual(before, engine_key(root, 'runtime'))
            new = root / 'engine' / 'untracked.kizu'
            new.write_text('new')
            self.assertNotEqual(before, engine_key(root, 'runtime'))
            new.unlink()
            path.rename(path.with_name('renamed.kizu'))
            self.assertNotEqual(before, engine_key(root, 'runtime'))
            (root / 'games' / 'hello' / 'web' / 'dist').mkdir(parents=True)
            stable = engine_key(root, 'runtime')
            (root / 'games' / 'hello' / 'web' / 'dist' / 'app.wasm').write_bytes(b'built')
            self.assertEqual(stable, engine_key(root, 'runtime'))

    def test_stage_inputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / 'game'
            game.mkdir()
            (game / 'src').mkdir()
            sim = game / 'src' / 'sim.kizu'
            sim.write_text('one')
            binary = root / 'headless'
            binary.write_bytes(b'one')
            steps = ('spec', 'mbt', 'states', 'trace', 'layout', 'text', 'test')
            def keys():
                return {s: stage_key(root, game, binary, s, 'runtime') for s in steps}
            before = keys()
            sim.write_text('two')
            after = keys()
            self.assertEqual(before['spec'], after['spec'])
            for s in steps[1:]:
                self.assertNotEqual(before[s], after[s])
            before = after
            (game / 'web').mkdir()
            (game / 'web' / 'texts.txt').write_text('label')
            after = keys()
            self.assertEqual(before['spec'], after['spec'])
            for s in steps[1:]:
                self.assertNotEqual(before[s], after[s])
            before = after
            (root / 'tools').mkdir()
            (root / 'tools' / 'tla.py').write_text('changed')
            for s, value in keys().items():
                self.assertNotEqual(before[s], value)

    def test_pass_only_full_and_mutating_inputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'input'
            source.write_text('a')
            key = lambda: digest([source])
            cache = Cache(root / 'cache.json')
            cache.full = False
            calls = []
            def run():
                calls.append(1)
                return True, 1.0, 'summary\n'
            self.assertTrue(cache.run('mbt', key, run)[0])
            self.assertEqual(cache.run('mbt', key, run), (True, 0.0, 'summary\n'))
            self.assertEqual(len(calls), 1)
            cache.full = True
            cache.run('mbt', key, run)
            self.assertEqual(len(calls), 2)
            cache.run('mbt', key, lambda: (False, 1, 'failed'))
            cache.full = False
            self.assertFalse(cache.hit('mbt', key()))
            def mutate():
                source.write_text('b')
                return run()
            cache.run('mbt', key, mutate)
            self.assertFalse(cache.hit('mbt', key()))
            cache.path.write_text('{broken')
            self.assertEqual(Cache(cache.path).records, {})

    def test_host_slot_limits_threads_and_processes(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            slot_dir = Path(tmp) / 'slots'
            slot_dir.mkdir()
            active = 0
            peak = 0
            guard = threading.Lock()

            def worker():
                nonlocal active, peak
                with verify._host_slot():
                    with guard:
                        active += 1
                        peak = max(peak, active)
                    import time
                    time.sleep(0.08)
                    with guard:
                        active -= 1

            with (patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'})):
                threads = [threading.Thread(target=worker) for _ in range(4)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()
            self.assertEqual(peak, 2)

            log = Path(tmp) / 'events.log'
            child_code = (
                "import os, sys, time\n"
                "from pathlib import Path\n"
                f"sys.path.insert(0, {str(Path(__file__).resolve().parents[2] / 'tools')!r})\n"
                "import verify\n"
                f"verify._slot_dir = lambda: Path({str(slot_dir)!r})\n"
                "verify._host_slot_count = lambda: 2\n"
                "os.environ.pop('KEGA_SLOT_HELD', None)\n"
                "with verify._host_slot():\n"
                f"    with open({str(log)!r}, 'a') as f: f.write(f'+ {{os.getpid()}}\\n'); f.flush()\n"
                "    time.sleep(0.15)\n"
                f"    with open({str(log)!r}, 'a') as f: f.write(f'- {{os.getpid()}}\\n'); f.flush()\n"
            )
            procs = [subprocess.Popen([sys.executable, '-c', child_code]) for _ in range(4)]
            try:
                codes = [p.wait(timeout=15) for p in procs]
            finally:
                for p in procs:
                    if p.poll() is None:
                        p.kill()
                        p.wait()
            self.assertEqual(codes, [0, 0, 0, 0])
            cur = 0
            proc_peak = 0
            for line in log.read_text().splitlines():
                cur += 1 if line.startswith('+') else -1
                proc_peak = max(proc_peak, cur)
            self.assertLessEqual(proc_peak, 2)
            self.assertEqual(cur, 0)

    def test_slot_held_reentrant_and_ignored_by_runtime(self):
        import fcntl
        import verify
        import verify_cache
        with tempfile.TemporaryDirectory() as tmp:
            slot_dir = Path(tmp) / 'slots'
            slot_dir.mkdir()
            locks = []
            for idx in range(2):
                fd = os.open(str(slot_dir / f'slot-{idx}.lock'), os.O_CREAT | os.O_RDWR, 0o600)
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                locks.append(fd)
            try:
                with (patch.object(verify, '_slot_dir', return_value=slot_dir),
                      patch.object(verify, '_host_slot_count', return_value=2),
                      patch.dict(os.environ, {'KEGA_SLOT_HELD': '1'})):
                    entered = False
                    with verify._host_slot():
                        entered = True
                    self.assertTrue(entered)
            finally:
                for fd in locks:
                    os.close(fd)
        self.assertTrue(verify._is_rules_dispatcher([sys.executable, str(Path('tools/verify.py')), 'rules', 'hello', 'kizu']))
        self.assertFalse(verify._is_rules_dispatcher([sys.executable, str(Path('tools/verify.py')), 'budgets', 'hello', 'bin']))
        with patch.object(verify_cache, 'digest', side_effect=lambda paths, extra: extra):
            with patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'}):
                a = verify_cache.runtime()
            with patch.dict(os.environ, {'KEGA_SLOT_HELD': '1'}):
                b = verify_cache.runtime()
            self.assertEqual(a, b)

    def _make_fake_game(self, root, tests_map, *, targets=None):
        (root / 'tools').mkdir(exist_ok=True)
        (root / 'engine').mkdir(exist_ok=True)
        (root / 'build' / 'luau').mkdir(parents=True, exist_ok=True)
        game = root / 'sample-game'
        (game / 'tests').mkdir(parents=True, exist_ok=True)
        (game / 'web' / 'dist').mkdir(parents=True, exist_ok=True)
        (game / 'data').mkdir(parents=True, exist_ok=True)
        (game / 'tools').mkdir(parents=True, exist_ok=True)
        (game / 'web' / 'dist' / 'app.wasm').write_bytes(b'wasm-v1')
        (game / 'data' / 'level.json').write_text('{"v":1}\n')
        (game / 'tools' / 'shared.mjs').write_text('export const S = 1;\n')
        headless = root / 'build' / 'sample-game'
        headless.write_text('#!/bin/sh\necho headless-ok\n')
        headless.chmod(0o755)
        for rel, body in tests_map.items():
            path = game / 'tests' / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body)
        cfg = {'tests': list(tests_map)}
        if targets is not None:
            cfg['targets'] = targets
        (game / 'kega.json').write_text(json.dumps(cfg))
        return game, headless

    def _run_tests_real(self, root, game, headless, cache_path, *, full=False, context='ctx', trace_preload=None):
        import verify
        ran = []
        real_run = subprocess.run

        def spy_run(cmd, **kwargs):
            if cmd[0] == 'luau':
                ran.append(cmd[2])
                return subprocess.CompletedProcess(cmd, 0, f'out:{cmd[2]}\n')
            script_arg = next(arg for arg in cmd[1:] if not arg.startswith('--') and not arg.startswith('file:'))
            name = Path(script_arg).resolve().relative_to((game / 'tests').resolve()).as_posix()
            ran.append(name)
            return real_run(cmd, **kwargs)

        cache = Cache(cache_path, full=full)
        trace_patch = patch.object(verify, '_TEST_TRACE', trace_preload) if trace_preload is not None else contextlib.nullcontext()
        with (patch.object(verify, 'ROOT', root),
              patch.object(verify, 'game_dir', return_value=game),
              patch.object(verify.subprocess, 'run', side_effect=spy_run),
              trace_patch):
            ok, dt, out = verify._run_game_tests('sample-game', str(headless), cache=cache, context=context)
        return ok, dt, out, ran, cache

    def test_per_test_cache_real_node_single_change_and_imports(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game, headless = self._make_fake_game(root, {
                'a.mjs': 'import { H } from "./helper.mjs";\nconsole.log("a:" + H);\n',
                'b.mjs': 'import { S } from "../tools/shared.mjs";\nconsole.log("b:" + S);\n',
                'c.mjs': 'import { createRequire } from "node:module";\nconst req = createRequire(import.meta.url);\nconsole.log("c:" + req("./cjs_helper.cjs"));\n',
                'd.mjs': 'const m = "./dyn.mjs";\nconst { D } = await import(m);\nconsole.log("d:" + D);\n',
                'e.mjs': 'import { readFile } from "node:fs/promises";\nconsole.log("e:" + (await readFile(new URL("./async.txt", import.meta.url), "utf8")).trim());\n',
            })
            (game / 'tests' / 'helper.mjs').write_text('export { V as H } from "./sub/deep.mjs";\n')
            (game / 'tests' / 'sub').mkdir()
            (game / 'tests' / 'sub' / 'deep.mjs').write_text('export const V = 1;\n')
            (game / 'tests' / 'cjs_helper.cjs').write_text(
                'const fs = require("node:fs");\n'
                'const path = require("node:path");\n'
                'module.exports = fs.readFileSync(path.join(__dirname, "cjs_data.txt"), "utf8").trim();\n'
            )
            (game / 'tests' / 'cjs_data.txt').write_text('v1\n')
            (game / 'tests' / 'dyn.mjs').write_text('export const D = 1;\n')
            (game / 'tests' / 'async.txt').write_text('p1\n')
            cache_path = root / 'cache.json'

            ok, _, out, ran, cache = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs', 'e.mjs'])
            self.assertIn('a:1\ntest: a.mjs (', out)
            self.assertNotIn('test', cache.hits)

            ok, dt, out, ran, cache = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(dt, 0.0)
            self.assertEqual(ran, [])
            self.assertIn('a:1\ntest: a.mjs (cached)\n', out)
            self.assertIn('c:v1\ntest: c.mjs (cached)\n', out)
            self.assertIn('d:1\ntest: d.mjs (cached)\n', out)
            self.assertIn('e:p1\ntest: e.mjs (cached)\n', out)
            self.assertIn('test', cache.hits)

            (game / 'tests' / 'b.mjs').write_text('import { S } from "../tools/shared.mjs";\nconsole.log("b:" + (S + 1));\n')
            ok, _, out, ran, cache = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['b.mjs'])
            self.assertIn('test: a.mjs (cached)\n', out)
            self.assertNotIn('test: b.mjs (cached)', out)
            self.assertNotIn('test', cache.hits)

            (game / 'tests' / 'sub' / 'deep.mjs').write_text('export const V = 2;\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['a.mjs'])
            self.assertIn('a:2\n', out)

            (game / 'tests' / 'cjs_data.txt').write_text('v2\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['c.mjs'])
            self.assertIn('c:v2\n', out)

            (game / 'tests' / 'dyn.mjs').write_text('export const D = 2;\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['d.mjs'])
            self.assertIn('d:2\n', out)

            (game / 'tests' / 'async.txt').write_text('p2\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['e.mjs'])
            self.assertIn('e:p2\n', out)

    def test_per_test_cache_real_node_tricky_reads_and_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game, headless = self._make_fake_game(root, {
                'clean.mjs': 'console.log("clean");\n',
                'via_tool_concat.mjs': 'import { readGolden } from "../tools/golden.mjs";\nconsole.log(readGolden("a"));\n',
                'via_tool_list.mjs': 'import { listGolden } from "../tools/golden.mjs";\nconsole.log(listGolden());\n',
                'via_argv3.mjs': 'import { readAt } from "../tools/golden.mjs";\nconsole.log(readAt(process.argv[3] + "/../../tests/golden/a.json"));\n',
                'via_unicode_tool.mjs': 'import { readUnicode } from "../tools/unicode_tool.mjs";\nconsole.log(readUnicode());\n',
                'ternary_fs.mjs': 'import { readFileSync } from "node:fs";\nconst fn = process.argv.length > 0 ? readFileSync : null;\nconsole.log(fn(new URL("./golden/a.json", import.meta.url), "utf8").trim());\n',
                'exists_absent.mjs': 'import { existsSync } from "node:fs";\nconsole.log("exists:" + existsSync(new URL("./absent.txt", import.meta.url)));\n',
            })
            (game / 'tests' / 'golden').mkdir()
            (game / 'tests' / 'golden' / 'a.json').write_text('{"n":1}\n')
            (game / 'tools' / 'golden.mjs').write_text(
                'import { readFileSync, readdirSync } from "node:fs";\n'
                'export const readGolden = (name) => readFileSync(new URL("../tests/golden/" + name + ".json", import.meta.url), "utf8").trim();\n'
                'export const listGolden = () => readdirSync(new URL("../tests/golden", import.meta.url)).join(",");\n'
                'export const readAt = (p) => readFileSync(p, "utf8").trim();\n'
            )
            (game / 'tools' / 'unicode_tool.mjs').write_text(
                'import * as fs from "node:fs";\n'
                'const 値 = new URL("../tests/golden/a.json", import.meta.url);\n'
                'export const readUnicode = () => fs.readFileSync(値, "utf8").trim();\n'
            )
            cache_path = root / 'cache.json'

            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(len(ran), 7)

            (game / 'tests' / 'golden' / 'a.json').write_text('{"n":2}\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(
                sorted(ran),
                ['ternary_fs.mjs', 'via_argv3.mjs', 'via_tool_concat.mjs', 'via_tool_list.mjs', 'via_unicode_tool.mjs'],
            )
            self.assertNotIn('clean.mjs', ran)
            self.assertNotIn('exists_absent.mjs', ran)

            (game / 'tests' / 'golden' / 'b.json').write_text('{"n":3}\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['via_tool_list.mjs'])

            (game / 'tests' / 'absent.txt').write_text('now-present\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['exists_absent.mjs', 'via_tool_list.mjs'])
            self.assertIn('exists:true\n', out)

            out_copy = root / 'copied.json'
            (game / 'tests' / 'two_path.mjs').write_text(
                'import { copyFileSync } from "node:fs";\n'
                f'copyFileSync(new URL("./golden/a.json", import.meta.url), {json.dumps(str(out_copy))});\n'
                'console.log("copied");\n'
            )
            (game / 'kega.json').write_text(json.dumps({'tests': ['clean.mjs', 'two_path.mjs']}))
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['clean.mjs', 'two_path.mjs'])
            (game / 'tests' / 'golden' / 'a.json').write_text('{"n":9}\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['two_path.mjs'])

    def test_per_test_cache_real_node_wide_fallbacks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game, headless = self._make_fake_game(root, {
                'narrow.mjs': 'console.log("narrow");\n',
                'headless_ok.mjs': 'import { execFileSync } from "node:child_process";\nconsole.log(execFileSync(process.argv[2], [], { encoding: "utf8" }).trim());\n',
                'data_list_ok.mjs': 'import { readdirSync } from "node:fs";\nconsole.log(readdirSync(new URL("../data", import.meta.url)).length);\n',
                'other_proc.mjs': 'import { execFileSync } from "node:child_process";\nexecFileSync(process.execPath, ["-e", "0"]);\nconsole.log("proc");\n',
                'worker_wide.mjs': 'import { Worker } from "node:worker_threads";\nconst w = new Worker("0", { eval: true });\nawait new Promise((r) => w.on("exit", r));\nconsole.log("worker");\n',
                'parent_list.mjs': 'import { readdirSync } from "node:fs";\nconsole.log(readdirSync(new URL("..", import.meta.url)).length);\n',
            })
            cache_path = root / 'cache.json'

            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(len(ran), 6)

            (game / 'tests' / 'unrelated.txt').write_text('touch\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['other_proc.mjs', 'parent_list.mjs', 'worker_wide.mjs'])
            self.assertNotIn('narrow.mjs', ran)
            self.assertNotIn('headless_ok.mjs', ran)
            self.assertNotIn('data_list_ok.mjs', ran)

            cache_no_trace = root / 'no-trace-cache.json'
            missing_preload = root / 'does-not-exist.mjs'
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_no_trace, trace_preload=missing_preload)
            self.assertTrue(ok, out)
            self.assertEqual(len(ran), 6)
            (game / 'tests' / 'unrelated.txt').write_text('touch2\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_no_trace, trace_preload=missing_preload)
            self.assertTrue(ok, out)
            self.assertEqual(len(ran), 6)

            snap = tests_snapshot(root, game, headless, 'ctx')
            broken = root / 'broken.json'
            broken.write_text('{bad')
            rec = test_record('narrow.mjs', 'ok\n', snap, snap, broken)
            self.assertEqual(rec['kind'], 'wide')

    def test_per_test_cache_real_node_reads_outside_fs(self):
        golden = 'new URL("./golden/a.json", import.meta.url).pathname'
        spawn = 'import { spawnSync } from "node:child_process";\n'
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            tests = {
                'headless_probe.mjs': spawn + 'spawnSync(process.argv[2], ["probe"]);\n',
                'headless_arg.mjs': spawn + f'spawnSync(process.argv[2], [{golden}]);\n',
                'headless_flag.mjs': spawn + f'spawnSync(process.argv[2], ["--log=" + {golden}]);\n',
                'headless_cwd.mjs': spawn + 'spawnSync(process.argv[2], ["a.json"], { cwd: new URL("./golden", import.meta.url) });\n',
                'headless_env.mjs': spawn + f'process.env.LOG = {golden};\nspawnSync(process.argv[2]);\n',
                'headless_input.mjs': spawn + f'spawnSync(process.argv[2], null, {{ input: {golden} }});\n',
                'env_file.mjs': f'process.loadEnvFile({golden});\n',
                'sqlite.mjs': f'import {{ DatabaseSync }} from "node:sqlite";\nnew DatabaseSync({golden}, {{ open: false }});\n',
            }
            game, headless = self._make_fake_game(root, tests)
            (game / 'tests' / 'golden').mkdir()
            (game / 'tests' / 'golden' / 'a.json').write_text('A=1\n')
            cache_path = root / 'cache.json'
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(len(ran), len(tests))
            (game / 'tests' / 'golden' / 'a.json').write_text('A=2\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), sorted(set(tests) - {'headless_probe.mjs'}))

    def test_per_test_cache_real_node_module_resolution(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game, headless = self._make_fake_game(root, {
                'format.js': 'console.log("format:" + typeof require);\n',
                'guess.cjs': 'console.log("guess:" + require("./part").V);\n',
                'plain.mjs': 'console.log("plain");\n',
            })
            (game / 'tests' / 'part.json').write_text('{"V": 1}\n')
            cache_path = root / 'cache.json'
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertIn('format:function\n', out)
            self.assertIn('guess:1\n', out)
            (game / 'tests' / 'part.js').write_text('exports.V = 2;\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['guess.cjs'])
            self.assertIn('guess:2\n', out)
            (game / 'tests' / 'package.json').write_text('{"type": "module"}\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertIn('format.js', ran)
            self.assertIn('format:undefined\n', out)

    def test_per_test_cache_common_inputs_invalidate_all(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tests = ['plain.mjs', 'reads_data.mjs', 'reads_tool.mjs', 'stats_dirs.mjs']
            game, headless = self._make_fake_game(root, {
                'plain.mjs': 'console.log("plain");\n',
                'reads_data.mjs': 'import { readFileSync } from "node:fs";\nconsole.log(readFileSync(new URL("../data/level.json", import.meta.url), "utf8").trim());\n',
                'reads_tool.mjs': 'import { S } from "../tools/shared.mjs";\nconsole.log("tool:" + S);\n',
                'stats_dirs.mjs': 'import { statSync, realpathSync } from "node:fs";\nstatSync(new URL("..", import.meta.url));\nrealpathSync(new URL(".", import.meta.url));\nconsole.log("stats");\n',
            })
            cache_path = root / 'cache.json'
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), tests)

            common_mutations = [
                lambda: (game / 'web' / 'dist' / 'app.wasm').write_bytes(b'wasm-v2'),
                lambda: headless.write_text('#!/bin/sh\necho headless-v2\n'),
                lambda: (game / 'kega.json').write_text(json.dumps({'tests': tests, 'port': 9000}) + '\n'),
            ]
            for mutate in common_mutations:
                mutate()
                ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
                self.assertTrue(ok, out)
                self.assertEqual(sorted(ran), tests)

            (game / 'data' / 'level.json').write_text('{"v":2}\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['reads_data.mjs'])

            (game / 'tools' / 'shared.mjs').write_text('export const S = 2;\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['reads_tool.mjs'])

            watched_stages = ('states', 'replays', 'balance', 'trace-mbt', 'assets', 'layout', 'text')
            before_keys = {s: stage_key(root, game, headless, s, 'runtime') for s in watched_stages}

            (game / '.venv' / 'bin').mkdir(parents=True)
            (game / '.venv' / 'bin' / 'python').write_text('v1\n')
            (game / 'art').mkdir()
            (game / 'art' / 'concept.png').write_bytes(b'png1')
            (game / 'AGENTS.md').write_text('notes v1\n')
            (game / 'justfile').write_text('default:\n\techo v1\n')
            (game / '.check-state.json').write_text('{"ok":1}\n')

            after_keys = {s: stage_key(root, game, headless, s, 'runtime') for s in watched_stages}
            self.assertEqual(before_keys, after_keys)
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, [])

            (game / '.venv' / 'bin' / 'python').write_text('v2\n')
            (game / 'art' / 'concept.png').write_bytes(b'png2')
            (game / 'AGENTS.md').write_text('notes v2\n')
            (game / 'justfile').write_text('default:\n\techo v2\n')
            (game / '.check-state.json').write_text('{"ok":2}\n')

            after_mut_keys = {s: stage_key(root, game, headless, s, 'runtime') for s in watched_stages}
            self.assertEqual(before_keys, after_mut_keys)
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, [])

    def test_per_test_cache_partial_failure_interrupt_and_midrun_mutation(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            flag = root / 'fail-b'
            flag.write_text('1')
            game, headless = self._make_fake_game(root, {
                'a.mjs': 'console.log("out:a");\n',
                'b.mjs': f'import {{ existsSync }} from "node:fs";\nconsole.log("out:b");\nif (existsSync({json.dumps(str(flag))})) process.exit(1);\n',
                'c.mjs': 'console.log("out:c");\n',
            })
            cache_path = root / 'cache.json'

            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertFalse(ok)
            self.assertEqual(sorted(ran), ['a.mjs', 'b.mjs', 'c.mjs'])
            self.assertIn('1 個のテストが失敗した', out)

            flag.unlink()
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['b.mjs'])
            self.assertIn('out:a\ntest: a.mjs (cached)\n', out)
            self.assertIn('out:c\ntest: c.mjs (cached)\n', out)

            cache_path.unlink()
            seen = threading.Event()
            real_run = subprocess.run

            def interrupt_on_b(cmd, **kwargs):
                if any(str(arg).endswith('a.mjs') for arg in cmd):
                    res = real_run(cmd, **kwargs)
                    seen.set()
                    return res
                if any(str(arg).endswith('b.mjs') for arg in cmd):
                    seen.wait(5)
                    raise KeyboardInterrupt()
                return subprocess.CompletedProcess(cmd, 1, 'interrupted\n')

            with (patch.object(verify, 'ROOT', root),
                  patch.object(verify, 'game_dir', return_value=game),
                  patch.object(verify.subprocess, 'run', side_effect=interrupt_on_b)):
                with self.assertRaises(KeyboardInterrupt):
                    verify._run_game_tests('sample-game', str(headless), cache=Cache(cache_path), context='ctx')

            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertNotIn('a.mjs', ran)
            self.assertIn('b.mjs', ran)

            cache_path.unlink()
            mut_path = game / 'tests' / 'a.mjs'
            mut_path.write_text(
                'import { writeFileSync } from "node:fs";\n'
                'writeFileSync(new URL("./a.mjs", import.meta.url), "console.log(\\"mutated\\");\\n");\n'
                'console.log("first");\n'
            )
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['a.mjs'])

            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path, full=True)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['a.mjs', 'b.mjs', 'c.mjs'])

    def test_per_test_cache_names_helpers_luau_and_legacy_records(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game, headless = self._make_fake_game(root, {
                'a.mjs': 'import { H } from "./helper.mjs";\nconsole.log(H);\n',
                'b.mjs': 'console.log("b");\n',
            })
            (game / 'tests' / 'helper.mjs').write_text('export const H = 1;\n')
            cache_path = root / 'cache.json'
            cache_path.write_text(json.dumps({
                'test': {'key': 'legacy', 'output': 'stale\n'},
                'test:a.mjs': {'key': 'legacy-per-test', 'output': 'stale\n'},
            }))

            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['a.mjs', 'b.mjs'])

            (game / 'tests' / 'helper.mjs').unlink()
            ok, _, _, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertFalse(ok)
            self.assertEqual(ran, ['a.mjs'])

            (game / 'tests' / 'helper.mjs').write_text('export const H = 2;\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['a.mjs'])

            (game / 'tests' / 'c.mjs').write_text('console.log("c");\n')
            (game / 'kega.json').write_text(json.dumps({'tests': ['a.mjs', 'b.mjs', 'c.mjs']}))
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['a.mjs', 'b.mjs', 'c.mjs'])
            self.assertLess(out.index('test: a.mjs'), out.index('test: b.mjs'))
            self.assertLess(out.index('test: b.mjs'), out.index('test: c.mjs'))

            (game / 'kega.json').write_text(json.dumps({'tests': ['c.mjs', 'a.mjs']}))
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['a.mjs', 'c.mjs'])
            self.assertNotIn('b.mjs', out)
            self.assertLess(out.index('test: c.mjs'), out.index('test: a.mjs'))

            (game / 'tests' / 'c.mjs').rename(game / 'tests' / 'd.mjs')
            (game / 'kega.json').write_text(json.dumps({'tests': ['d.mjs', 'a.mjs']}))
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['a.mjs', 'd.mjs'])
            self.assertIn('test: d.mjs', out)

            (game / 'tests' / 'luau_check.luau').write_text('print("ok")\n')
            (root / 'build' / 'luau' / 'check.luau').write_text('print("ok")\n')
            (game / 'kega.json').write_text(json.dumps({'tests': ['d.mjs', 'check.luau']}))
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(sorted(ran), ['check.luau', 'd.mjs'])

            (game / 'tests' / 'd.mjs').write_text('console.log("d2");\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['d.mjs'])

            (game / 'tests' / 'luau_check.luau').write_text('print("ok2")\n')
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['check.luau'])

            (game / 'kega.json').write_text(json.dumps({'targets': ['web'], 'tests': ['d.mjs', 'check.luau']}))
            ok, _, out, ran, _ = self._run_tests_real(root, game, headless, cache_path)
            self.assertTrue(ok, out)
            self.assertEqual(ran, ['d.mjs'])
            self.assertNotIn('check.luau', out)

    def test_tests_snapshot_computes_common_digest_once(self):
        import verify_cache
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game, headless = self._make_fake_game(root, {
                f't{i}.mjs': f'console.log({i});\n' for i in range(6)
            })
            seen_paths = []
            real_digest = verify_cache.digest

            def spy_digest(paths, extra=(), *, exclude=()):
                seen_paths.append(list(paths))
                return real_digest(paths, extra, exclude=exclude)

            with patch.object(verify_cache, 'digest', side_effect=spy_digest):
                snap = tests_snapshot(root, game, headless, 'ctx')
            self.assertEqual(len(snap['tests_files']), 6)
            heavy_calls = [paths for paths in seen_paths if (root / 'engine') in paths]
            self.assertEqual(len(heavy_calls), 1)

    def test_stage_key_test_ignores_non_runtime_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / 'game'
            (game / 'src').mkdir(parents=True)
            (game / 'src' / 'app.kizu').write_text('one')
            binary = root / 'headless'
            binary.write_bytes(b'bin')
            k0 = stage_key(root, game, binary, 'test', 'runtime')
            (game / '.venv' / 'bin').mkdir(parents=True)
            (game / '.venv' / 'bin' / 'py').write_text('1')
            (game / 'AGENTS.md').write_text('notes')
            (game / 'CLAUDE.md').write_text('notes')
            self.assertEqual(k0, stage_key(root, game, binary, 'test', 'runtime'))

    def test_slot_dispatcher_and_run_captured_slot_handling(self):
        import verify
        py = sys.executable
        for cmd in (
            [py, 'tools/verify.py', 'rules', 'hello', 'kizu'],
            [py, 'tools/verify.py', 'replays', 'hello', 'build/hello'],
            [py, 'tools/verify.py', 'balance', 'hello', 'build/hello'],
            [py, 'tools/layout.py', 'hello', 'build/hello'],
        ):
            self.assertTrue(verify._is_slot_dispatcher(cmd), cmd)
        for cmd in (
            [py, 'tools/verify.py', 'budgets', 'hello', 'build/hello'],
            [py, 'tools/verify.py', 'states', 'hello', 'build/hello'],
            [py, 'tools/verify.py', 'assets', 'hello', 'build/hello'],
            [py],
            'not-a-list',
        ):
            self.assertFalse(verify._is_slot_dispatcher(cmd), cmd)

        slot_entries = []

        @contextlib.contextmanager
        def spy_slot():
            slot_entries.append(1)
            yield

        seen_envs = []

        def fake_run(cmd, **kwargs):
            seen_envs.append((cmd, kwargs.get('env')))
            return subprocess.CompletedProcess(cmd, 0, 'ok\n')

        with (patch.object(verify, '_host_slot', side_effect=spy_slot),
              patch.object(verify.subprocess, 'run', side_effect=fake_run),
              patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'})):
            verify._run_captured([py, 'tools/verify.py', 'replays', 'hello', 'bin'], env={'A': '1'})
            verify._run_captured([py, 'tools/layout.py', 'hello', 'bin'], env={'A': '1'})
            self.assertEqual(len(slot_entries), 0)
            self.assertNotIn('KEGA_SLOT_HELD', seen_envs[0][1])
            self.assertNotIn('KEGA_SLOT_HELD', seen_envs[1][1])
            verify._run_captured([py, 'tools/verify.py', 'budgets', 'hello', 'bin'], env={'A': '1'})
            self.assertEqual(len(slot_entries), 1)
            self.assertEqual(seen_envs[2][1].get('KEGA_SLOT_HELD'), '1')

    def test_replays_and_balance_parallel_slot_bounded(self):
        import verify
        import time
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            slot_dir = root / 'slots'
            slot_dir.mkdir()
            game = root / 'sample'
            (game / 'replays').mkdir(parents=True)
            for idx in range(4):
                (game / 'replays' / f'r{idx}.json').write_text(
                    json.dumps({'args': [f'in{idx}'], 'expect': [f'out{idx}'], 'why': 'test'})
                )
            (game / 'balance.json').write_text(json.dumps({
                'checks': [{
                    'name': 'rate-check',
                    'seeds': [1, 2, 3, 4],
                    'runs': [['sim', '{seed}']],
                    'match': r'win',
                    'measure': 'rate',
                    'min': 1.0,
                    'max': 1.0,
                }]
            }))
            active = 0
            peak = 0
            guard = threading.Lock()
            held_flags = []

            def fake_run(cmd, **kwargs):
                nonlocal active, peak
                held_flags.append((kwargs.get('env') or {}).get('KEGA_SLOT_HELD'))
                with guard:
                    active += 1
                    peak = max(peak, active)
                time.sleep(0.05)
                with guard:
                    active -= 1
                if cmd[1] == 'sim':
                    return subprocess.CompletedProcess(cmd, 0, 'win\n')
                return subprocess.CompletedProcess(cmd, 0, f'out{cmd[1][2:]}\n')

            with (patch.object(verify, 'game_dir', return_value=game),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.object(verify.subprocess, 'run', side_effect=fake_run),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'}),
                  contextlib.redirect_stdout(io.StringIO())):
                self.assertTrue(verify.replays('sample', 'headless'))
                self.assertEqual(peak, 2)
                self.assertEqual(held_flags, ['1'] * 4)

                active = peak = 0
                held_flags.clear()
                self.assertTrue(verify.balance('sample', 'headless'))
                self.assertEqual(peak, 2)
                self.assertEqual(held_flags, ['1'] * 4)

            active = peak = 0
            with (patch.object(verify, 'game_dir', return_value=game),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.object(verify.subprocess, 'run', side_effect=fake_run),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '1'}),
                  contextlib.redirect_stdout(io.StringIO())):
                self.assertTrue(verify.replays('sample', 'headless'))
                self.assertEqual(peak, 1)

    def test_trace_prefetch_parallel_order_and_no_outer_slot_wait(self):
        import tla
        import verify
        import time
        from concurrent.futures import Future
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            slot_dir = root / 'slots'
            slot_dir.mkdir()
            game = root / 'sample'
            (game / 'replays').mkdir(parents=True)
            for idx in range(3):
                (game / 'replays' / f'r{idx}.json').write_text(
                    json.dumps({'args': [f'r{idx}'], 'expect': [f'h{idx}']})
                )
            (game / 'mbt.json').write_text(json.dumps({
                'walks': [{'machine': 'flow', 'moves': {'a>b': 'go'}, 'traces': 2, 'steps': 1}],
                'scenarios': [{'name': 's1', 'args': ['sc1']}],
            }))
            config = {'runs': ['states'], 'machines': {'flow': {'initial': ['a'], 'moves': {'a': ['b'], 'b': ['c'], 'c': []}, 'ends': ['c']}}}
            active = 0
            peak = 0
            guard = threading.Lock()
            calls = []

            def fake_trace(cmd, **kwargs):
                nonlocal active, peak
                self.assertEqual((kwargs.get('env') or {}).get('KEGA_SLOT_HELD'), '1')
                calls.append(tuple(cmd[2:]))
                with guard:
                    active += 1
                    peak = max(peak, active)
                time.sleep(0.05)
                with guard:
                    active -= 1
                tag = cmd[2]
                if tag.startswith('r'):
                    body = f'set flow a\nstep 0 begin 0\nset flow b\nstep 0 frame 1\nh{tag[1:]}\n'
                elif tag == 'sc1':
                    body = 'set flow a\nstep 0 begin 0\nset flow b\nstep 0 frame 1\nset flow c\nstep 0 frame 2\nok\n'
                else:
                    body = 'set flow a\nstep 0 begin 0\nset flow b\nstep 0 frame 1\nok\n'
                return subprocess.CompletedProcess(cmd, 0, body)

            states_file = root / 'states.txt'
            states_file.write_text('')
            states_env = Future()
            states_env.set_result({'KEGA_STATES_FILE': str(states_file)})

            with (patch.object(tla, 'game_dir', return_value=game),
                  patch.object(tla, 'load_config', return_value=config),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.object(tla.subprocess, 'run', side_effect=fake_trace),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'})):
                ok, _, raw = verify._run_traces('sample', 'headless', states_env)
            self.assertTrue(ok, raw)
            self.assertEqual(peak, 2)
            self.assertEqual(len(calls), 5)

            with (patch.object(tla, 'game_dir', return_value=game),
                  patch.object(tla, 'load_config', return_value=config),
                  patch.object(tla.subprocess, 'run', side_effect=lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, f'out:{cmd[2:]}\n')),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'})):
                inputs = tla.TraceInputs('sample', 'headless', max_workers=2)
                inputs.prefetch()
            self.assertEqual(list(inputs._traces.keys()), [('r0',), ('r1',), ('r2',), ('sc1',)])
            self.assertEqual(len(inputs._walk_outputs), 2)

            waiting_states = Future()
            outer_slot_busy = False

            def check_slot_free():
                nonlocal outer_slot_busy
                with verify._host_slot():
                    outer_slot_busy = False
                return {'KEGA_STATES_FILE': str(states_file)}

            with (patch.object(tla, 'game_dir', return_value=game),
                  patch.object(tla, 'load_config', return_value=config),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=1),
                  patch.object(tla.subprocess, 'run', side_effect=fake_trace),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'})):
                def fulfill():
                    time.sleep(0.05)
                    waiting_states.set_result(check_slot_free())
                t = threading.Thread(target=fulfill)
                t.start()
                ok, _, _ = verify._run_traces('sample', 'headless', waiting_states)
                t.join()
            self.assertTrue(ok)
            self.assertFalse(outer_slot_busy)

    def test_layout_batch_and_fallback_and_fail_closed(self):
        import layout
        import verify
        import time
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            slot_dir = root / 'slots'
            slot_dir.mkdir()
            game = root / 'sample'
            (game / 'src' / 'headless').mkdir(parents=True)
            (game / 'verify.json').write_text(json.dumps({'layout': {'aspects': [1778, 563], 'languages': ['ja', 'en']}}))
            (game / 'src' / 'headless' / 'headless.kizu').write_text('layout_report "layout-batch" layout_next_job layout_batch_done')
            seen_places = {('title', 0): 'title', ('a', 1): 'flow.play', ('b', 2): 'flow.done'}

            active = 0
            peak = 0
            guard = threading.Lock()
            batch_cmds = []

            def fake_batch(cmd, **kwargs):
                nonlocal active, peak
                self.assertEqual(cmd[1], 'layout-batch')
                self.assertEqual((kwargs.get('env') or {}).get('KEGA_SLOT_HELD'), '1')
                lang = kwargs['env']['KEGA_LANG']
                rows = Path(cmd[2]).read_text(encoding='utf-8').splitlines()
                batch_cmds.append((lang, len(rows)))
                with guard:
                    active += 1
                    peak = max(peak, active)
                time.sleep(0.05)
                with guard:
                    active -= 1
                lines = []
                for row in rows:
                    idx, log, tick, aspect = row.split('\t')
                    lines.append(f'layout-item {idx}')
                    if lang == 'en' and log == 'a' and aspect == '563':
                        lines.append("layout overlap key=1 text='A' key=2 text='B'")
                lines.append(f'layout-batch-done {len(rows)}')
                return subprocess.CompletedProcess(cmd, 0, '\n'.join(lines) + '\n', '')

            out = io.StringIO()
            with (patch.object(layout, 'game_dir', return_value=game),
                  patch.object(layout, 'places', return_value=seen_places),
                  patch.object(layout, '_slot_dir', return_value=slot_dir) if hasattr(layout, '_slot_dir') else contextlib.nullcontext(),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.object(layout.subprocess, 'run', side_effect=fake_batch),
                  patch.object(sys, 'argv', ['layout.py', 'sample', 'headless']),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'}),
                  contextlib.redirect_stdout(out)):
                with self.assertRaises(SystemExit):
                    layout.main()
            self.assertEqual(peak, 2)
            self.assertEqual(sorted(batch_cmds), [('en', 6), ('ja', 6)])
            self.assertIn("overlap key=1 text='A' key=2 text='B'", out.getvalue())
            self.assertIn('flow.play (en、幅 563、tick 1)', out.getvalue())

            with self.assertRaises(SystemExit):
                layout._parse_batch_output('layout-item 0\n', [0])
            with self.assertRaises(SystemExit):
                layout._parse_batch_output('layout-item 0\nlayout-batch-done 2\n', [0, 1])
            with self.assertRaises(SystemExit):
                layout._parse_batch_output("layout overlap key=1 text='A'\nlayout-item 0\nlayout-batch-done 1\n", [0])
            with self.assertRaises(SystemExit):
                layout._parse_batch_output('layout-item 99\nlayout-batch-done 1\n', [0])

            with (patch.object(layout, 'game_dir', return_value=game),
                  patch.object(layout, 'places', return_value=seen_places),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.object(layout.subprocess, 'run', return_value=subprocess.CompletedProcess([], 2, '', 'boom')),
                  patch.object(sys, 'argv', ['layout.py', 'sample', 'headless']),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'})):
                with self.assertRaises(SystemExit):
                    layout.main()

            (game / 'src' / 'headless' / 'headless.kizu').write_text('layout_report "layout-batch"')
            active = peak = 0
            per_job_cmds = []

            def fake_single(cmd, **kwargs):
                nonlocal active, peak
                self.assertEqual(cmd[1], 'layout')
                self.assertEqual((kwargs.get('env') or {}).get('KEGA_SLOT_HELD'), '1')
                per_job_cmds.append(cmd)
                with guard:
                    active += 1
                    peak = max(peak, active)
                time.sleep(0.03)
                with guard:
                    active -= 1
                return subprocess.CompletedProcess(cmd, 0, '', '')

            out = io.StringIO()
            with (patch.object(layout, 'game_dir', return_value=game),
                  patch.object(layout, 'places', return_value=seen_places),
                  patch.object(verify, '_slot_dir', return_value=slot_dir),
                  patch.object(verify, '_host_slot_count', return_value=2),
                  patch.object(layout.subprocess, 'run', side_effect=fake_single),
                  patch.object(sys, 'argv', ['layout.py', 'sample', 'headless']),
                  patch.dict(os.environ, {'KEGA_SLOT_HELD': '0'}),
                  contextlib.redirect_stdout(out)):
                layout.main()
            self.assertEqual(peak, 2)
            self.assertEqual(len(per_job_cmds), 12)
            self.assertIn('layout: 3 画面 x 幅 2 通り x 言語 2 通り、0 件', out.getvalue())


if __name__ == '__main__':
    unittest.main()
