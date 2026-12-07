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
WEB_STAGES = {'test', 'budgets'}
LIVE_RULES = {'kega-pin', 'engine-files-tracked', 'leak-check'}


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


def runtime():
    env = {k: v for k, v in os.environ.items() if k not in {'CODEX_TOOL_CALL_ID', 'KEGA_VERIFY_FULL', 'KEGA_VERIFY_WEB', 'KEGA_RULES_MODE', 'KEGA_RULES_META', 'KEGA_STATES_FILE', 'KEGA_IR_FILE', 'SHLVL', '_', 'TMPDIR'}}
    paths = [Path(sys.executable)]
    for name in ('kizu', 'node', 'luau', 'python3', 'tlc', 'java', 'nix', 'ffmpeg'):
        found = shutil.which(name)
        if found:
            paths.append(Path(found))
    for name in ('KEGA_KIZU', 'KIZU_LIB_DIR', 'CHROME', 'PLAYWRIGHT_CORE', 'KEGA_WEBKIT_EXECUTABLE'):
        value = env.get(name)
        if value and Path(value).exists():
            paths.append(Path(value))
    chrome = Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    if chrome.exists():
        paths.append(chrome)
    return digest(paths, (env, platform.platform(), sys.version))


def engine_key(root, context):
    paths = [root / name for name in ('engine', 'tools', 'kugi.toml', 'kugi.lock', 'kega', 'docs', 'AGENTS.md')]
    # WHY: Engine tests compile the bundled games as fixtures; include their source and assets.
    for game in sorted((root / 'games').iterdir()):
        if game.is_dir():
            paths.extend(source_paths(game))
    return digest(paths, context)


def stage_keys(root, game, headless, steps, context):
    paths = [root / 'tools', root / 'engine', root / 'kugi.lock', root / 'kugi.toml']
    keys = {}
    if 'spec' in steps:
        keys['spec'] = digest(paths + [game / 'states.json', game / 'machines.json'], (context, str(game.resolve())))
    paths.extend(source_paths(game))
    paths.extend((Path(headless), Path(str(headless) + '-assets')))
    identity = (context, str(game.resolve()))
    native = set(steps) - WEB_STAGES - {'spec'}
    if native:
        # WHY: The Web build can replace these generated files during native checks.
        common = digest(paths, identity, exclude=(game / 'web' / 'dist', game / 'web' / 'engine'))
        keys.update(dict.fromkeys(native, common))
    web = WEB_STAGES.intersection(steps)
    if web:
        common = digest(paths, identity)
        if 'budgets' in web:
            wat = root / 'build' / f'{Path(headless).name}-web.wat'
            keys['budgets'] = digest([wat], (common,))
        if 'test' in web:
            keys['test'] = digest([root / 'build' / 'luau'], (common,))
    return keys


def stage_key(root, game, headless, step, context):
    return stage_keys(root, game, headless, [step], context)[step]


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

    def run(self, step, key_fn, fn, *args, **kwargs):
        key = key_fn()
        with self.lock:
            if self.hit(step, key):
                self.hits.add(step)
                return True, 0.0, self.records[step]['output']
            self.records.pop(step, None)
            self.save()
        result = fn(*args, **kwargs)
        if result[0] and key_fn() == key:
            with self.lock:
                self.records[step] = {'key': key, 'output': result[2]}
                self.save()
        return result
