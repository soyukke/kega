"""Content-addressed PASS records. Unknown or changing inputs fail closed."""

import hashlib
import json
import os
import platform
import shutil
import stat
import sys
import tempfile
import threading
from pathlib import Path


SKIP = {'.git', '__pycache__', '.verify-cache'}
NON_RUNTIME_GAME_ENTRIES = {
    '.venv', '.ruff_cache', '.mypy_cache', '.pytest_cache',
    '.claude', '.agents', 'build', '.kizu', '.kugi', 'node_modules',
    'rules', 'docs', 'README.md', 'AGENTS.md', 'CLAUDE.md',
}
WEB_STAGES = {'test', 'budgets'}
LIVE_RULES = {'kega-pin', 'engine-files-tracked', 'leak-check'}
LOGIC_STAGES = {'states', 'replays', 'balance', 'trace-mbt', 'trace', 'mbt', 'code'}
ASSET_STAGES = {'assets', 'layout', 'text'}
RUNTIME_EXACT_ENV = {
    'PATH', 'KIZU', 'WASM_OPT', 'CHROME', 'PLAYWRIGHT_CORE',
    'LLVM_MINGW', 'LUAU_LSP', 'LANG', 'LC_ALL', 'TZ', 'NO_COLOR',
}
RUNTIME_IGNORE_KEGA_ENV = {
    'KEGA_VERIFY_FULL', 'KEGA_VERIFY_WEB', 'KEGA_VERIFY_FAST', 'KEGA_VERIFY_CORE',
    'KEGA_VERIFY_CHILD', 'KEGA_VERIFY_ENGINE', 'KEGA_RULES_MODE',
    'KEGA_RULES_SCOPE', 'KEGA_RULES_META', 'KEGA_RULE_CACHE',
    'KEGA_RULE_CONTEXT', 'KEGA_RULE_WORKERS', 'KEGA_STATES_FILE',
    'KEGA_IR_FILE', 'KEGA_WEB_WAT', 'KEGA_SLOT_HELD',
}


def engine_rule(path, rule, root):
    return (path.parent == root / 'engine' / 'rules'
            and rule.get('root') == 'kega'
            and rule.get('kind') in {'command', 'fmt', 'comments', 'pattern'}
            and rule.get('id') not in LIVE_RULES)


def digest(paths, extra=(), *, exclude=()):
    h = hashlib.sha256()

    def add(value):
        data = str(value).encode()
        h.update(len(data).to_bytes(8, 'big'))
        h.update(data)

    def visit(path, ancestors):
        add(str(path))
        if not path.exists():
            add('missing')
            return
        resolved = path.resolve()
        if resolved in ancestors:
            raise ValueError('cyclic input symlink')
        add(stat.S_IMODE(path.stat().st_mode))
        if path.is_dir():
            add('directory')
            for child in sorted(path.iterdir()):
                if child.name not in SKIP and child not in exclude:
                    visit(child, ancestors | {resolved})
        else:
            add('file')
            add(path.stat().st_size)
            with path.open('rb') as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                    h.update(chunk)
            add('end')

    for path in paths:
        visit(Path(path), set())
    add(json.dumps(extra, sort_keys=True))
    return h.hexdigest()


def source_paths(root):
    excluded = SKIP | {'build', '.kizu', '.kugi', 'node_modules'}
    return sorted(p for p in root.iterdir() if p.name not in excluded and not (p.name == 'kega' and p.is_dir()))


def _runtime_env():
    out = {}
    for k, v in os.environ.items():
        if k in RUNTIME_EXACT_ENV or k.startswith('KIZU_'):
            out[k] = v
        elif k.startswith('KEGA_') and k not in RUNTIME_IGNORE_KEGA_ENV:
            out[k] = v
    return out


def runtime():
    env = _runtime_env()
    paths = [Path(sys.executable)]
    for name in ('kizu', 'node', 'luau', 'python3', 'tlc', 'java', 'nix', 'ffmpeg'):
        found = shutil.which(name)
        if found:
            paths.append(Path(found))
    for name in ('KEGA_KIZU', 'KIZU_LIB_DIR', 'CHROME', 'PLAYWRIGHT_CORE', 'KEGA_CHROME_HEADLESS_SHELL', 'KEGA_WEBKIT_EXECUTABLE'):
        value = env.get(name)
        if value and Path(value).exists():
            paths.append(Path(value))
    if not env.get('CHROME') and not env.get('KEGA_CHROME_HEADLESS_SHELL'):
        chrome = Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
        if chrome.exists():
            paths.append(chrome)
    return digest(paths, (env, platform.platform(), sys.version))


def engine_key(root, context):
    paths = [root / name for name in ('engine', 'tools', 'kugi.toml', 'kugi.lock', 'kega', 'docs', 'AGENTS.md')]
    exclude = []
    # WHY: Engine tests compile the bundled games as fixtures; include their source and assets,
    # excluding generated web/dist and web/engine outputs written during game builds.
    for game in sorted((root / 'games').iterdir()):
        if game.is_dir():
            paths.extend(source_paths(game))
            exclude.extend((game / 'web' / 'dist', game / 'web' / 'engine'))
    return digest(paths, context, exclude=tuple(exclude))


def _game_entries(game, exclude_names):
    excluded = SKIP | {'build', '.kizu', '.kugi', 'node_modules'} | exclude_names
    return sorted(p for p in game.iterdir() if p.name not in excluded and not (p.name == 'kega' and p.is_dir()))


def stage_keys(root, game, headless, steps, context):
    base_paths = [root / 'tools', root / 'engine', root / 'kugi.lock', root / 'kugi.toml']
    identity = (context, str(game.resolve()))
    keys = {}
    for step in {'spec', 'koto'}.intersection(steps):
        inputs = base_paths + [game / 'states.json', game / 'machines.json']
        if os.environ.get('KEGA_KOTO_SRC'):
            inputs.append(Path(os.environ['KEGA_KOTO_SRC']))
        keys[step] = digest(inputs, (identity, step))

    if 'core' in steps:
        core_paths = [
            root / 'tools' / 'verify.py',
            root / 'tools' / 'games.py',
            root / 'tools' / 'kizu',
            root / 'engine' / 'rules',
            root / 'kugi.lock',
            root / 'kugi.toml',
            game / 'kizu.toml',
            game / 'verify.json',
            game / 'src' / 'core',
            game / 'tests' / 'core',
        ]
        if (game / 'rules').is_dir():
            core_paths.append(game / 'rules')
        keys['core'] = digest(core_paths, identity)

    headless_path = Path(headless)
    assets_path = Path(str(headless) + '-assets')

    logic = LOGIC_STAGES.intersection(steps)
    if logic:
        # WHY: Logic checks depend only on headless, spec/replay configs, src, and non-media web texts.
        logic_paths = base_paths + [
            headless_path,
            game / 'kega.json',
            game / 'kizu.toml',
            game / 'verify.json',
            game / 'states.json',
            game / 'machines.json',
            game / 'mbt.json',
            game / 'balance.json',
            game / 'replays',
            game / 'src',
            game / 'web',
        ]
        logic_exclude = (
            game / 'web' / 'dist',
            game / 'web' / 'engine',
            game / 'web' / 'audio',
            game / 'web' / 'images',
            game / 'web' / 'models',
            game / 'web' / 'stream',
            game / 'web' / 'brand',
            game / 'web' / 'licenses',
        )
        common = digest(logic_paths, identity, exclude=logic_exclude)
        keys.update(dict.fromkeys(logic, common))

    asset = ASSET_STAGES.intersection(steps)
    if asset:
        # WHY: Asset/layout/text checks read headless, baked meshes, and web runtime assets without non-runtime dirs.
        asset_paths = base_paths + [
            headless_path,
            assets_path,
            game / 'kega.json',
            game / 'kizu.toml',
            game / 'verify.json',
            game / 'states.json',
            game / 'machines.json',
            game / 'src',
            game / 'web',
        ]
        asset_exclude = [
            game / 'web' / 'dist',
            game / 'web' / 'engine',
            game / 'web' / 'models',
            game / 'web' / 'stream',
        ]
        if assets_path.is_dir():
            for name in ('fonts', 'audio', 'images', 'texts'):
                link = assets_path / name
                target = game / 'web' / name
                if link.is_symlink() and target.exists() and link.resolve() == target.resolve():
                    asset_exclude.append(link)
        common = digest(asset_paths, identity, exclude=tuple(asset_exclude))
        keys.update(dict.fromkeys(asset, common))

    other_native = set(steps) - WEB_STAGES - {'spec', 'koto', 'core'} - LOGIC_STAGES - ASSET_STAGES
    if other_native:
        other_paths = base_paths + source_paths(game) + [headless_path, assets_path]
        common = digest(other_paths, identity, exclude=(game / 'web' / 'dist', game / 'web' / 'engine'))
        keys.update(dict.fromkeys(other_native, common))

    if 'budgets' in steps:
        wat = root / 'build' / f'{headless_path.name}-web.wat'
        budget_paths = base_paths + [
            headless_path,
            game / 'kega.json',
            game / 'verify.json',
            game / 'web' / 'dist',
            wat,
        ]
        keys['budgets'] = digest(budget_paths, identity)

    if 'test' in steps:
        test_paths = base_paths + _game_entries(game, NON_RUNTIME_GAME_ENTRIES) + [
            headless_path,
            assets_path,
            root / 'build' / 'luau',
        ]
        keys['test'] = digest(test_paths, identity)

    return keys


def stage_key(root, game, headless, step, context):
    return stage_keys(root, game, headless, [step], context)[step]


def _file_state(game_dir, rel, cache):
    if rel in cache:
        return cache[rel]
    path = game_dir / rel
    try:
        lst = path.lstat()
    except OSError:
        cache[rel] = 'missing'
        return 'missing'
    if stat.S_ISLNK(lst.st_mode):
        try:
            resolved = path.resolve()
        except OSError:
            cache[rel] = 'missing'
            return 'missing'
        if not resolved.exists():
            cache[rel] = 'missing'
            return 'missing'
    try:
        st = path.stat()
    except OSError:
        cache[rel] = 'missing'
        return 'missing'
    if stat.S_ISDIR(st.st_mode):
        cache[rel] = 'dir'
        return 'dir'
    if stat.S_ISREG(st.st_mode):
        h = hashlib.sha256()
        with path.open('rb') as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                h.update(chunk)
        state = f'file:{stat.S_IMODE(st.st_mode)}:{st.st_size}:{h.hexdigest()}'
        cache[rel] = state
        return state
    cache[rel] = 'other'
    return 'other'


def _dir_state(game_dir, rel, cache):
    if rel in cache:
        return cache[rel]
    path = game_dir / rel
    try:
        entries = []
        with os.scandir(path) as it:
            for entry in it:
                if entry.name in SKIP:
                    continue
                kind = 2 if entry.is_symlink() else (1 if entry.is_dir(follow_symlinks=False) else 0)
                entries.append(f'{entry.name}:{kind}')
        entries.sort()
        state = hashlib.sha256(json.dumps(entries, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    except OSError:
        state = 'missing'
    cache[rel] = state
    return state


def _wide_stat_fingerprint(game_dir):
    h = hashlib.sha256()

    def add(value):
        data = str(value).encode()
        h.update(len(data).to_bytes(8, 'big'))
        h.update(data)

    def walk(cur, ancestors):
        try:
            resolved = cur.resolve()
        except OSError:
            return
        if resolved in ancestors:
            return
        next_anc = ancestors | {resolved}
        try:
            entries = sorted(os.scandir(cur), key=lambda e: e.name)
        except OSError:
            return
        for entry in entries:
            if entry.name in SKIP:
                continue
            if cur == game_dir and (entry.name in NON_RUNTIME_GAME_ENTRIES or (entry.name == 'kega' and entry.is_dir(follow_symlinks=False))):
                continue
            p = Path(entry.path)
            rel = p.relative_to(game_dir).as_posix()
            try:
                st = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            add(f'{rel}:{st.st_mode}:{st.st_size}:{st.st_mtime_ns}:{st.st_ctime_ns}:{st.st_ino}')
            if entry.is_dir(follow_symlinks=False):
                walk(p, next_anc)

    if game_dir.is_dir():
        walk(game_dir, set())
    return h.hexdigest()


def _wide_content_digest(snap):
    if snap['wide_digest'] is None:
        paths = _game_entries(snap['game_dir'], NON_RUNTIME_GAME_ENTRIES)
        snap['wide_digest'] = digest(paths, (snap['common'], 'wide-v4'))
    return snap['wide_digest']


def _wide_test_key(snap, test_name):
    return digest([], (snap['common'], 'wide-v4', test_name, _wide_content_digest(snap)))


def _luau_test_key(snap, test_name):
    return digest([], (snap['common'], 'luau-v4', test_name, snap['luau']))


def _canonical_variants(raw_path):
    lex = Path(os.path.normpath(str(raw_path)))
    res = lex.resolve()
    parent_res = lex.parent.resolve() / lex.name
    return lex, parent_res, res


def tests_snapshot(root, game, headless, context):
    game_dir = Path(game).resolve()
    tests_dir = (game_dir / 'tests').resolve()
    base_paths = [root / 'tools', root / 'engine', root / 'kugi.lock', root / 'kugi.toml']
    identity = (context, str(game_dir))
    headless_path = Path(headless)
    assets_path = Path(str(headless) + '-assets')
    common_paths = base_paths + [
        headless_path,
        assets_path,
        root / 'build' / 'luau',
        game / 'kega.json',
        game / 'kizu.toml',
        game / 'verify.json',
        game / 'web' / 'dist',
        game / 'web' / 'engine',
    ]
    common = digest(common_paths, (identity, 'test-v4'))

    file_cache = {}
    tests_files = {}
    tests_dirs = set()

    def walk_tests(cur, ancestors):
        resolved = cur.resolve()
        if resolved in ancestors:
            raise ValueError('cyclic input symlink')
        next_anc = ancestors | {resolved}
        for child in sorted(cur.iterdir()):
            if child.name in SKIP:
                continue
            rel = child.relative_to(game_dir).as_posix()
            if child.is_dir():
                tests_dirs.add(rel)
                walk_tests(child, next_anc)
            else:
                tests_files[rel] = _file_state(game_dir, rel, file_cache)

    if tests_dir.is_dir():
        walk_tests(tests_dir, set())

    tests_wide = digest([], (common, 'tests-wide', sorted(tests_dirs), sorted(tests_files.items())))
    luau = digest([], (common, 'luau-v4', [(k, v) for k, v in sorted(tests_files.items()) if k.endswith('.luau')]))
    return {
        'common': common,
        'game_dir': game_dir,
        'tests_dir': tests_dir,
        'tests_files': tests_files,
        'tests_dirs': tests_dirs,
        'tests_wide': tests_wide,
        'wide_stat': _wide_stat_fingerprint(game_dir),
        'wide_digest': None,
        'luau': luau,
        'file_cache': file_cache,
        'dir_cache': {},
    }


def test_hit(record, test_name, snap):
    # WHY: 決定的な test は、それまでに読んだ物が同じなら次に読む物も同じなので、読んだ物が全部同じなら結果も同じになる。
    if not isinstance(record, dict) or not isinstance(record.get('output'), str):
        return False
    kind = record.get('kind')
    if test_name.endswith('.luau'):
        return kind == 'luau' and record.get('key') == _luau_test_key(snap, test_name)
    if kind == 'wide':
        return record.get('key') == _wide_test_key(snap, test_name)
    if kind == 'trace':
        files = record.get('files')
        dirs = record.get('dirs', {})
        if record.get('common') != snap['common'] or not isinstance(files, dict) or not files or not isinstance(dirs, dict):
            return False
        game_dir = snap['game_dir']
        for rel, expected in files.items():
            if not isinstance(rel, str) or not isinstance(expected, str):
                return False
            if _file_state(game_dir, rel, snap['file_cache']) != expected:
                return False
        for rel, expected in dirs.items():
            if not isinstance(rel, str) or not isinstance(expected, str):
                return False
            if _dir_state(game_dir, rel, snap['dir_cache']) != expected:
                return False
        return True
    return False


def _parse_trace(trace_path):
    if trace_path is None:
        return None
    try:
        data = json.loads(Path(trace_path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    wide = data.get('wide')
    paths = data.get('paths')
    dirs = data.get('dirs')
    files = data.get('files')
    dir_states = data.get('dirStates')
    if (not isinstance(wide, bool) or not isinstance(paths, list) or not isinstance(dirs, list)
            or not isinstance(files, dict) or not isinstance(dir_states, dict)):
        return None
    if not all(isinstance(p, str) for p in paths) or not all(isinstance(d, str) for d in dirs):
        return None
    if not all(isinstance(k, str) and isinstance(v, str) for k, v in files.items()):
        return None
    if not all(isinstance(k, str) and isinstance(v, str) for k, v in dir_states.items()):
        return None
    return wide, paths, dirs, files, dir_states


def test_record(test_name, raw_output, snap_before, snap_after, trace_path=None):
    if snap_after['common'] != snap_before['common']:
        return None
    if test_name.endswith('.luau'):
        if snap_after['luau'] != snap_before['luau']:
            return None
        return {'kind': 'luau', 'key': _luau_test_key(snap_before, test_name), 'output': raw_output}

    game_dir = snap_before['game_dir']
    tests_dir = snap_before['tests_dir']
    parsed = _parse_trace(trace_path)
    is_wide = parsed is None
    before_files = {}
    before_dirs = {}

    if not is_wide:
        wide_flag, traced_paths, traced_dirs, before_files, before_dirs = parsed
        is_wide = wide_flag

    if not is_wide:
        try:
            entry_lex, entry_parent, entry_res = _canonical_variants(tests_dir / test_name)
            if (entry_lex.is_symlink() and not entry_res.is_relative_to(game_dir)) or not entry_parent.is_relative_to(tests_dir):
                is_wide = True
            else:
                entry_rel = entry_parent.relative_to(game_dir).as_posix()
                if entry_rel not in before_files:
                    is_wide = True
        except OSError:
            is_wide = True

    if not is_wide:
        for raw_dir in traced_dirs:
            try:
                _, parent_res, res = _canonical_variants(raw_dir)
            except OSError:
                is_wide = True
                break
            for cand in (parent_res, res):
                if cand == game_dir or game_dir.is_relative_to(cand):
                    is_wide = True
                    break
                if cand == tests_dir or cand.is_relative_to(tests_dir) or tests_dir.is_relative_to(cand):
                    is_wide = True
                    break
            if is_wide:
                break

    if not is_wide:
        for raw_path in traced_paths:
            try:
                lex, parent_res, res = _canonical_variants(raw_path)
            except OSError:
                is_wide = True
                break
            for cand, check_link in ((parent_res, True), (res, False)):
                if cand == game_dir:
                    if not (parent_res == game_dir and res == game_dir and before_files.get('.') == 'dir'):
                        is_wide = True
                        break
                    continue
                if cand.is_relative_to(game_dir):
                    if check_link and lex.is_symlink() and not res.is_relative_to(game_dir):
                        is_wide = True
                        break
                    rel = cand.relative_to(game_dir).as_posix()
                    if rel not in before_files:
                        is_wide = True
                        break
            if is_wide:
                break

    if is_wide:
        if snap_after['tests_wide'] != snap_before['tests_wide'] or snap_after['wide_stat'] != snap_before['wide_stat']:
            return None
        return {'kind': 'wide', 'key': _wide_test_key(snap_after, test_name), 'output': raw_output}

    if not before_files:
        return None
    recorded_files = {}
    for rel in sorted(before_files):
        if any(part in SKIP for part in Path(rel).parts):
            return None
        before_state = before_files[rel]
        if rel.startswith('tests/'):
            snap_state = snap_before['tests_files'].get(rel, 'dir' if rel in snap_before['tests_dirs'] else 'missing')
            if snap_state != before_state:
                return None
        after_state = _file_state(game_dir, rel, snap_after['file_cache'])
        if before_state != after_state:
            return None
        recorded_files[rel] = before_state

    recorded_dirs = {}
    for rel in sorted(before_dirs):
        if any(part in SKIP for part in Path(rel).parts):
            return None
        before_state = before_dirs[rel]
        after_state = _dir_state(game_dir, rel, snap_after['dir_cache'])
        if before_state != after_state:
            return None
        recorded_dirs[rel] = before_state

    record = {'kind': 'trace', 'common': snap_before['common'], 'files': recorded_files, 'output': raw_output}
    if recorded_dirs:
        record['dirs'] = recorded_dirs
    return record


class Cache:
    def __init__(self, path, full=False):
        self.path = path
        self.full = full or os.environ.get('KEGA_VERIFY_FULL') == '1'
        self.lock = threading.Lock()
        self.hits = set()
        try:
            self.records = json.loads(path.read_text())
            if not isinstance(self.records, dict):
                self.records = {}
        except (OSError, ValueError):
            self.records = {}

    def hit(self, step, key):
        item = self.records.get(step)
        return not self.full and isinstance(item, dict) and item.get('key') == key and isinstance(item.get('output'), str)

    def begin(self, keys):
        with self.lock:
            found = {}
            dirty = False
            for step, key in keys.items():
                if self.hit(step, key):
                    self.hits.add(step)
                    found[step] = (True, 0.0, self.records[step]['output'])
                elif step in self.records:
                    del self.records[step]
                    dirty = True
            if dirty:
                self.save()
            return found

    def finish(self, before, after, results):
        with self.lock:
            dirty = False
            for step, key in before.items():
                ok, _, output = results[step]
                if step not in self.hits and ok and after[step] == key:
                    self.records[step] = {'key': key, 'output': output}
                    dirty = True
            if dirty:
                self.save()

    def begin_tests(self, tests, snap):
        with self.lock:
            found = {}
            dirty = False
            for name in tests:
                step = f'test:{name}'
                if not self.full and test_hit(self.records.get(step), name, snap):
                    self.hits.add(step)
                    found[name] = self.records[step]['output']
                elif step in self.records:
                    del self.records[step]
                    dirty = True
            if dirty:
                self.save()
            return found

    def finish_tests(self, records):
        with self.lock:
            dirty = False
            for name, rec in records.items():
                step = f'test:{name}'
                if step not in self.hits and rec is not None:
                    self.records[step] = rec
                    dirty = True
            if dirty:
                self.save()

    def save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(dir=self.path.parent, prefix='.pass-')
        try:
            with os.fdopen(fd, 'w') as out:
                json.dump(self.records, out, ensure_ascii=False)
            os.replace(name, self.path)
        finally:
            if os.path.exists(name):
                os.unlink(name)

    def run(self, step, key_fn, fn, *args, cacheable=None, **kwargs):
        key = key_fn()
        with self.lock:
            if self.hit(step, key):
                self.hits.add(step)
                return True, 0.0, self.records[step]['output']
            self.records.pop(step, None)
            self.save()
        result = fn(*args, **kwargs)
        if result[0] and (cacheable is None or cacheable(result[2])) and key_fn() == key:
            with self.lock:
                self.records[step] = {'key': key, 'output': result[2]}
                self.save()
        return result
