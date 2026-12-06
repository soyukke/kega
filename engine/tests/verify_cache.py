#!/usr/bin/env python3
"""Mutation and lifecycle checks for verification PASS records."""

import contextlib
import io
import os
import shutil
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools'))
from verify_cache import Cache, digest, engine_key, engine_rule, stage_key


class VerifyCacheTests(unittest.TestCase):
    def test_verify_all_twice(self):
        import verify
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            game = root / 'games' / 'hello'
            game.mkdir(parents=True)
            (game / 'kega.json').write_text('{"tests": []}')
            (game / 'verify.json').write_text('{"budgets": {"web_first_load_mb": 1}}')
            (root / 'engine' / 'rules').mkdir(parents=True)
            calls = []
            def run(*args, **kwargs):
                calls.append(args)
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
            kizu.write_text('#!/bin/sh\necho v0.15.1\n')
            kizu.chmod(0o755)
            (repo / 'tools' / 'verify.py').write_text(
                'import os, sys\n'
                'print("game=" + sys.argv[2])\n'
                'print("web=" + str("--web" in sys.argv or os.environ.get("KEGA_VERIFY_WEB") == "1"))\n'
                'print("full=" + str("--full" in sys.argv))\n'
            )
            for args, env_web, web, full in [
                (['verify', '.'], '0', False, False),
                (['verify', '--web', '.', '--full'], '0', True, True),
                (['verify-web', '.'], '0', True, False),
                (['verify', '.'], '1', True, False),
            ]:
                with self.subTest(args=args, env_web=env_web):
                    done = subprocess.run([str(cli), *args], cwd=game, capture_output=True, text=True,
                                          env={**os.environ, 'KEGA_KIZU': str(kizu), 'KEGA_VERIFY_WEB': env_web})
                    self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                    self.assertIn(f'game={game.resolve()}\nweb={web}\nfull={full}\n', done.stdout)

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
        with patch.object(verify_cache, 'digest', side_effect=lambda paths, extra: extra), patch.dict(os.environ, {'CODEX_TOOL_CALL_ID': 'first'}):
            first = verify_cache.runtime()
            os.environ['CODEX_TOOL_CALL_ID'] = 'second'
            self.assertEqual(first, verify_cache.runtime())
            with patch.dict(os.environ, {'KEGA_LANG': 'ja'}):
                self.assertNotEqual(first, verify_cache.runtime())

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


if __name__ == '__main__':
    unittest.main()
