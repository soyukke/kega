#!/usr/bin/env python3
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import mac_stack  # noqa: E402


def setup_isolated_repo(work):
    repo = work / "outer-sample" / "kega"
    (repo / "engine" / "rules").mkdir(parents=True)
    (repo / "games").mkdir(parents=True)
    (repo / "build").mkdir(parents=True)

    shutil.copy2(ROOT / "kega", repo / "kega")
    shutil.copytree(ROOT / "tools", repo / "tools")
    for name in ("kugi.toml", "kugi.lock"):
        src = ROOT / name
        if src.exists():
            os.symlink(src, repo / name)
    shutil.copytree(ROOT / "engine" / "web", repo / "engine" / "web")
    for name in ("kizu", "roblox", "shaders", "assets", "tests", "template", "outside", "cli"):
        src = ROOT / "engine" / name
        if src.exists():
            os.symlink(src, repo / "engine" / name)
    for rule_path in sorted((ROOT / "engine" / "rules").glob("*.json")):
        rule = json.loads(rule_path.read_text(encoding="utf-8"))
        if rule.get("root") != "kega":
            os.symlink(rule_path, repo / "engine" / "rules" / rule_path.name)
    os.symlink(ROOT / "games" / "hello", repo / "games" / "hello")

    built_cli = ROOT / "build" / "kega"
    if built_cli.is_file():
        dst_cli = repo / "build" / "kega"
        shutil.copy2(built_cli, dst_cli)
        dst_cli.touch()

    return repo


def run_kega(repo, *args, env=None):
    merged = os.environ.copy()
    for key in ("KEGA_VERIFY_CHILD", "KEGA_VERIFY_WEB", "KEGA_VERIFY_FAST", "KEGA_VERIFY_FULL", "KEGA_RULES_MODE", "KEGA_RULES_SCOPE", "KEGA_RULE_CACHE", "KEGA_RULE_CONTEXT", "KEGA_IR_FILE"):
        merged.pop(key, None)
    if env:
        merged.update(env)
    return subprocess.run(
        [str(repo / "kega"), *args],
        cwd=repo,
        capture_output=True,
        text=True,
        env=merged,
    )


def combined(result):
    return result.stdout + "\n" + result.stderr


def assert_fail_with(repo, args, token, label):
    res = run_kega(repo, *args)
    out = combined(res)
    if res.returncode == 0:
        raise SystemExit(f"core-separation: {label}: expected FAIL but passed\n{out}")
    if token and token not in out:
        raise SystemExit(f"core-separation: {label}: expected {token!r} in output\n{out}")


def check_outside(repo):
    outer = repo.parent
    strange = run_kega(repo, "new", str(outer.parent))
    if strange.returncode == 0 or "git submodule add" not in combined(strange):
        raise SystemExit(f"core-separation: new must refuse a folder without this kega inside:\n{combined(strange)}")
    made = run_kega(repo, "new", str(outer))
    if made.returncode != 0:
        raise SystemExit(f"core-separation: new outside failed:\n{combined(made)}")
    for name in ("kizu.toml", "tests/app.mjs", "roblox/default.project.json"):
        text = (outer / name).read_text(encoding="utf-8")
        found = re.findall(r"(?:\.\./)*kega/engine/[\w./-]+", text)
        if not found or "../../" in text or any(not ((outer / name).parent / path).exists() for path in found):
            raise SystemExit(f"core-separation: {name} does not reach kega from outside: {found}")
    if "outer-sample" not in (outer / "AGENTS.md").read_text(encoding="utf-8") or not (outer / ".gitignore").is_file():
        raise SystemExit("core-separation: new outside did not write AGENTS.md and .gitignore")
    for name in ("kega.json", "web/index.html", "src/game/text.kizu"):
        text = (outer / name).read_text(encoding="utf-8")
        if "ハロー怪我" in text or "Hello Kega" in text or "OuterSample" not in text:
            raise SystemExit(f"core-separation: {name} still carries the title of the sample")
    core = run_kega(repo, "verify", "--core", str(outer))
    if core.returncode != 0:
        raise SystemExit(f"core-separation: verify --core outside failed:\n{combined(core)}")
    if run_kega(repo, "new", str(outer)).returncode == 0:
        raise SystemExit("core-separation: new must not overwrite a game")


def check_play(repo):
    record = repo / "build" / "moves.play"

    def moves(*words):
        done = run_kega(repo, "play", "my-sample", str(record), *words, "text", env={"KEGA_LANG": "ja"})
        found = re.search(r"歩いた (\d+)", done.stdout)
        if done.returncode != 0 or not found:
            raise SystemExit(f"core-separation: play {words} failed:\n{combined(done)}")
        return int(found[1]), done.stdout

    _, title = moves("new", "button", "100")
    restart = re.search(r"^(\d+) (\d+) やり直し", title, re.M).groups()
    steps = (
        (("new", "click", "889", "512", "type", "<Right><Right>"), 2, "a click starts the game"),
        (("rclick", *restart), 2, "the second button does not press a button"),
        (("type", "<C-r>"), 2, "Ctrl+R is not R"),
        (("click", *restart), 0, "a click presses the button"),
        (("hold", "<Right>", "30"), 1, "a held key"),
        (("type", "r"), 0, "R restarts"),
    )
    for words, expect, label in steps:
        got = moves(*words)[0]
        if got != expect:
            raise SystemExit(f"core-separation: play: {label}: {got} moves, want {expect}\n{record.read_text()}")
    saved = record.read_text()
    for words in (("click", "5"), ("click", "5000", "5"), ("hold", "<Right>"), ("type", "<Q-z>"), ("jump",)):
        assert_fail_with(repo, ("play", "my-sample", str(record), *words), "使える動き", f"play {words}")
    if record.read_text() != saved:
        raise SystemExit("core-separation: a refused play move changed the record")
    assert_fail_with(repo, ("run", "my-sample", "RRx"), "input_known()", "unknown input letter")


def main():
    with tempfile.TemporaryDirectory(prefix="kega-core-sep-") as tmp:
        repo = setup_isolated_repo(Path(tmp).resolve())

        compat = run_kega(repo, "verify", "--core", "hello")
        if compat.returncode != 0:
            raise SystemExit(f"core-separation: backward compat hello failed:\n{combined(compat)}")

        created = run_kega(repo, "new", "my-sample")
        if created.returncode != 0:
            raise SystemExit(f"core-separation: kega new failed:\n{combined(created)}")

        game_dir = repo / "games" / "my-sample"
        state_file = game_dir / "src" / "core" / "state.kizu"
        core_test_file = game_dir / "tests" / "core" / "state_test.kizu"
        legacy_world = game_dir / "src" / "game" / "world.kizu"
        if not state_file.is_file():
            raise SystemExit("core-separation: missing src/core/state.kizu in new template")
        if not core_test_file.is_file():
            raise SystemExit("core-separation: missing tests/core/state_test.kizu in new template")
        if legacy_world.exists():
            raise SystemExit("core-separation: legacy src/game/world.kizu should not exist in new template")

        trace = repo / "build" / "core.trace"

        def check_runs(expected, *args):
            trace.unlink(missing_ok=True)
            result = run_kega(repo, *args, env={"KIZU_TEST_TRACE_FILE": str(trace)})
            actual = trace.read_text().strip() if trace.exists() else "no trace"
            if result.returncode or "verify: core ok" not in result.stdout or actual != expected:
                raise SystemExit(f"core-separation: {args}: expected {expected}, got {actual}\n{combined(result)}")

        command = ("verify", "--core", "my-sample")
        check_runs("cached=0 ran=4 impure=1", *command)

        if (repo / "build" / "my_sample").exists():
            raise SystemExit("core-separation: verify --core unexpectedly built native game binary")
        if (game_dir / "web" / "dist").exists():
            raise SystemExit("core-separation: verify --core unexpectedly built web dist")
        if (repo / "build" / "luau").exists():
            raise SystemExit("core-separation: verify --core unexpectedly built luau")

        check_runs("cached=3 ran=1 impure=1", "verify-core", "my-sample")
        original_state = state_file.read_text(encoding="utf-8")
        state_file.write_text(original_state.replace("return hash;", "return hash + 1;"), encoding="utf-8")
        check_runs("cached=2 ran=2 impure=1", *command)
        state_file.write_text(original_state, encoding="utf-8")
        check_runs("cached=0 ran=4 impure=1", *command, "--full")

        full_ok = run_kega(repo, "verify", "my-sample")
        if full_ok.returncode != 0:
            raise SystemExit(f"core-separation: full verify failed:\n{combined(full_ok)}")
        for required in ("verify: rules ok", "verify: core ok", "verify: test ok", "verify: budgets ok", "verify: states ok", "verify: replays ok", "verify: code ok"):
            if required not in full_ok.stdout:
                raise SystemExit(f"core-separation: missing {required!r} in full verify:\n{full_ok.stdout}")

        if sys.platform == "darwin" and mac_stack.read_stack(repo / "build" / "my_sample") != 32 * 1024 * 1024:
            raise SystemExit("core-separation: the headless binary must carry the stack of kega.json (32 MB)")
        check_play(repo)
        check_outside(repo)

        original_test = core_test_file.read_text(encoding="utf-8")

        try:
            escaped_literal = original_state + '\nfn quoted_word() -> []u8 {\n    return "\\"unsafe";\n}\n'
            state_file.write_text(escaped_literal, encoding="utf-8")
            escaped_ok = run_kega(repo, "verify", "--core", "my-sample")
            if escaped_ok.returncode != 0:
                raise SystemExit(f"core-separation: escaped quote literal falsely failed:\n{combined(escaped_ok)}")
        finally:
            state_file.write_text(original_state, encoding="utf-8")

        negative_cases = [
            ("engine-ref", original_state + "\nfn leak_engine() -> i64 {\n    let f = engine::new_frame();\n    return f.cursor;\n}\n", "[core-no-engine]", True),
            ("engine-import", "import my_sample::engine;\n" + original_state, "[core-no-engine]", False),
            ("presentation-import", "import my_sample::game;\n" + original_state, "[core-no-presentation]", False),
            ("presentation-ref", original_state + "\nfn leak_game() -> void {\n    let _a = game::new_app(false);\n}\n", "[core-no-presentation]", True),
            ("unsafe-code", original_state + "\nfn leak_unsafe() -> i64 {\n    return unsafe 1;\n}\n", "[core-no-unsafe]", False),
            ("io-import", "import std::fs;\n" + original_state, "[core-no-io]", False),
            ("io-print", original_state + "\nfn leak_print() -> void {\n    print(\"nope\");\n}\n", "[core-no-io]", False),
            ("io-print-after-char-quote", original_state + "\nfn leak_char_quote(c: u8) -> void {\n    if c == '\"' { print(\"hi\"); }\n}\n", "[core-no-io]", False),
            ("io-print-multiline", original_state + "\nfn leak_print_nl() -> void {\n    print\n        (\"nope\");\n}\n", "[core-no-io]", False),
            ("allocator", original_state + "\nfn leak_alloc() -> void {\n    let a = std::mem::page_allocator();\n}\n", "[core-no-allocator]", False),
            ("allocator-region", original_state + "\nfn leak_region() -> void {\n    var r = mem::region(mem::page_backing());\n    let _p = r.alloc_bytes(8);\n    r.deinit();\n}\n", "[core-no-allocator]", False),
            ("extern", original_state + "\nextern \"c\" fn leak_ext() -> void\n", "[core-no-extern]", False),
        ]

        for label, mutated, expected_rule, check_full_verify in negative_cases:
            try:
                state_file.write_text(mutated, encoding="utf-8")
                assert_fail_with(repo, ("verify", "--core", "my-sample"), expected_rule, f"{label} (--core)")
                if check_full_verify:
                    full_fail = run_kega(repo, "verify", "my-sample")
                    full_out = combined(full_fail)
                    if full_fail.returncode == 0 or expected_rule not in full_out:
                        raise SystemExit(f"core-separation: {label} (normal verify): expected FAIL with {expected_rule}\n{full_out}")
                    if "build-native" in full_out or "build-web" in full_out:
                        raise SystemExit(f"core-separation: {label} (normal verify): did not fail fast before build\n{full_out}")
            finally:
                state_file.write_text(original_state, encoding="utf-8")

        try:
            state_file.write_text(original_state.replace("    return hash;", "  return   hash;"), encoding="utf-8")
            if run_kega(repo, "fmt", "my-sample").returncode != 0 or state_file.read_text(encoding="utf-8") != original_state:
                raise SystemExit("core-separation: kega fmt did not restore the formatting")
            core_test_file.write_text(original_test.replace("admitted.moves == 15", "admitted.moves == 999"), encoding="utf-8")
            assert_fail_with(repo, command, "admitted after hurt", "broken core assertion (--core)")
            assert_fail_with(repo, ("verify", "my-sample"), "verify: core FAIL", "broken core assertion (normal verify with warm cache)")
            if "テンプレート (hello) のまま" in combined(run_kega(repo, *command)):
                raise SystemExit("core-separation: a game with the sample's own rules must not be told to rewrite its checks")
            state_file.write_text(original_state.replace("return hash;", "return hash + 1;"), encoding="utf-8")
            assert_fail_with(repo, command, "tests/app.mjs・replays/admitted.json", "the files left from the sample are named")
            state_file.write_text(original_state, encoding="utf-8")
        finally:
            core_test_file.write_text(original_test, encoding="utf-8")

        recovered = run_kega(repo, "verify", "--core", "my-sample")
        if recovered.returncode != 0:
            raise SystemExit(f"core-separation: recovery check failed:\n{combined(recovered)}")

        legacy = core_test_file.with_name("main.kizu")
        legacy.write_text('pub fn main() -> void {\n    print("legacy ran");\n}\n', encoding="utf-8")
        mixed = run_kega(repo, *command)
        if mixed.returncode or "legacy ran" not in mixed.stdout or "kizu test ok" not in mixed.stdout:
            raise SystemExit(f"core-separation: legacy and Kizu tests must both run:\n{combined(mixed)}")
        core_test_file.unlink()
        legacy.write_text("import std;\n\npub fn main() -> std::process::ExitStatus {\n    return std::process::ExitStatus::Failure;\n}\n", encoding="utf-8")
        assert_fail_with(repo, command, "main.kizu が終了コード", "legacy failure")
        legacy.unlink()
        check_only_ok = run_kega(repo, "verify", "--core", "my-sample")
        if check_only_ok.returncode != 0 or "src/core/ 単体チェック ok" not in check_only_ok.stdout:
            raise SystemExit(f"core-separation: src/core without tests/core failed:\n{combined(check_only_ok)}")

        probe_collision = game_dir / "src" / "core" / "__kega_core_probe_0.kizu"
        try:
            probe_collision.write_text("pub fn bad_probe() -> i64 {\n    return true;\n}\n", encoding="utf-8")
            assert_fail_with(repo, ("verify", "--core", "my-sample"), "src/core/ の単体チェックが失敗した", "probe filename collision")
        finally:
            probe_collision.unlink(missing_ok=True)

        state_file.write_text(original_state + "\nfn broken_type() -> i64 {\n    return true;\n}\n", encoding="utf-8")
        assert_fail_with(repo, ("verify", "--core", "my-sample"), "src/core/ の単体チェックが失敗した", "src/core type error without tests/core")

    print("core-separation: ok")


if __name__ == "__main__":
    main()
