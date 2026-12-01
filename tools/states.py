"""状態の移り変わりを図と画面の頁にする (./kega states <ゲーム> [回数] [間])。

    python3 tools/states.py <ゲーム> <headless> [回数] [間]

ゲームの headless の `states [回数] [間]` が自動の遊び手で遊んで出す行を読む:

    machine <名前> <見出し>                    状態の機械 (画面の段階・場面など)
    state <機械> <状態> <見出し>               その機械の状態 (遊びで一度も入らなかった状態も、ここに書けば図に出る)
    label <状態> <見出し>                      state で書かなかった状態の見出し (どの機械でも。遊びで入った時だけ図に出る)
    parent <機械> <親の機械> <親の状態>         入れ子: 俯瞰の図で、機械を親の状態の箱の中に描く
    start <回> <機械> <状態> <tick>             回の始めの状態 (図では ● から矢印)
    move <回> <機械> <前> <後> <きっかけ> <tick>  移り変わり (きっかけは打ったキーか time。tick が - なら撮れない画面)
    run <回>                                   次の行が、その回を流し直す文字 (headless の shot に渡す物)
    shot_delay <tick>                          状態に入ってから何 tick 後を撮るか (省くと 0)

ゲームの側は engine の states.kizu で行を出す。
頁のいちばん上は俯瞰の図 (親を持たない機械から、parent の入れ子をたどって 1 枚に)。その下に機械ごとの図 (矢印にきっかけと回数) と、
状態ごとに初めて入った tick の画面 (headless の `shot`) を並べ、いちばん下にその画面の四隅 (HUD の置き場) を 1.5 倍で並べる。
同じ回の入力列と tick から同じ画面になるので、頁の「流す」の行 (headless の shot) で、その場面を何度でも見られる。
出力は build/<ゲーム>-states/index.html (図は mermaid を CDN から読む)。
"""

import html
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

from games import given, named


def read(lines):
    machines, states, moves, runs = [], defaultdict(list), [], {}
    labels, parents, options = {}, {}, {"shot_delay": 0}
    pending = None
    for line in lines:
        if pending is not None:
            runs[pending] = line.strip()
            pending = None
            continue
        parts = line.rstrip("\n").split(" ")
        head = parts[0]
        if head == "machine":
            machines.append((parts[1], " ".join(parts[2:])))
        elif head == "state":
            states[parts[1]].append((parts[2], " ".join(parts[3:])))
        elif head == "label":
            labels[parts[1]] = " ".join(parts[2:])
        elif head == "parent":
            parents[parts[1]] = (parts[2], parts[3])
        elif head == "start" and len(parts) >= 5:
            run, machine, state, tick = parts[1:5]
            moves.append((int(run), machine, "[*]", state, "start", -1 if tick == "-" else int(tick)))
        elif head == "move" and len(parts) >= 7:
            run, machine, before, after, cause, tick = parts[1:7]
            moves.append((int(run), machine, before, after, cause, -1 if tick == "-" else int(tick)))
        elif head == "run":
            pending = int(parts[1])
        elif head == "shot_delay":
            options["shot_delay"] = int(parts[1])
    return machines, states, moves, runs, labels, parents, options


def mermaid_text(s):
    # mermaid の区切りに使う記号は全角にする。
    return "".join(chr(ord(c) + 0xFEE0) if c in ':;#{}[]()<>"|\\%`' else c for c in s)


def edges_of(moves, machine):
    edges = defaultdict(lambda: defaultdict(int))
    for m in moves:
        if m[1] == machine:
            edges[(m[2], m[3])][m[4]] += 1
    return edges


def states_of(machine, states, edges):
    known = [s for s, _ in states[machine]]
    for (a, b) in edges:
        for s in (a, b):
            if s not in known and s != "[*]":
                known.append(s)
    return known


def state_lines(machine, states, labels, moves, parents, causes, unseen):
    """machine の状態と矢印の行 (子の機械は、親の状態の箱の中へ入れ子に)。causes はきっかけを何個まで書くか。"""
    edges = edges_of(moves, machine)
    own = dict(states[machine])
    seen = {s for (a, b) in edges for s in (a, b)}
    out = []
    for s in states_of(machine, states, edges):
        sid = f"{machine}_{s}"
        out.append(f'state "{mermaid_text(own.get(s, labels.get(s, s)))}" as {sid}')
        children = [c for c, (pm, ps) in parents.items() if pm == machine and ps == s]
        if children:
            out.append(f"state {sid} {{")
            for k, child in enumerate(children):
                if k:
                    out.append("--")
                out.extend(state_lines(child, states, labels, moves, parents, causes, unseen))
            out.append("}")
        if s not in seen:
            unseen.append(sid)
    for (a, b), cs in edges.items():
        total = sum(cs.values())
        if a == "[*]":
            out.append(f"[*] --> {machine}_{b}")
            continue
        top = sorted(cs.items(), key=lambda kv: -kv[1])
        words = ", ".join(mermaid_text(c) for c, _ in top[:causes]) + (" …" if len(top) > causes else "")
        out.append(f"{machine}_{a} --> {machine}_{b} : {words} ×{total}")
    return out


def diagram(roots, states, labels, moves, parents, causes):
    out = ["stateDiagram-v2", "direction LR"]
    unseen = []
    for root in roots:
        out.extend(state_lines(root, states, labels, moves, parents, causes, unseen))
    if unseen:
        out.append("classDef unseen fill:#eee,stroke:#bbb,stroke-dasharray:4 3,color:#999")
        out.append("class " + ",".join(unseen) + " unseen")
    return "\n".join(out)


def corners(shots):
    # 画面の四隅 (HUD の置き場) を 480x220 画素ずつ切り出し、1.5 倍で並べる。小さい字や輪のずれは全体の絵では気づきにくい。
    spots = ["0% 0%", "100% 0%", "0% 100%", "100% 100%"]
    rows = "".join(
        f'<h3>{html.escape(label)}</h3><div class="hud">'
        + "".join(f'<div class="corner" style="background-image:url({name});background-position:{p}"></div>' for p in spots)
        + "</div>"
        for label, name in shots
    )
    return f'<section id="hud"><h2>HUD の四隅</h2><p class="lead">状態ごとの初めの画面の四隅を 1.5 倍で。</p>{rows}</section>'


def shoot(headless, out, log, tick):
    try:
        r = subprocess.run([headless, "shot", str(out), log, str(tick)], capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired:
        return False
    return r.returncode == 0 and out.exists() and "failed" not in r.stdout


def shoot_batch(headless, jobs):
    """複数の静止画を 1 回の `shots @<一覧>` 起動でまとめて撮る。未対応のゲームは 1 枚ずつ shot に落とす。"""
    if not jobs:
        return set()
    for out, _, _ in jobs:
        out.unlink(missing_ok=True)
    list_file = jobs[0][0].parent / ".shots-list.txt"
    list_file.write_text("".join(f"{out}\t{log}\t{tick}\n" for out, log, tick in jobs), encoding="utf-8")
    try:
        r = subprocess.run([headless, "shots", f"@{list_file}"], capture_output=True, text=True, timeout=max(120, 10 * len(jobs)))
        if r.returncode == 0 and "failed" not in r.stdout and all(out.exists() for out, _, _ in jobs):
            return {out for out, _, _ in jobs}
    except subprocess.TimeoutExpired:
        pass
    finally:
        list_file.unlink(missing_ok=True)
    ok = set()
    for out, log, tick in jobs:
        if out.exists() or shoot(headless, out, log, tick):
            ok.add(out)
    return ok


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    game, headless = named(sys.argv[1]), str(Path(sys.argv[2]).resolve())
    extra = sys.argv[3:]
    result = subprocess.run([headless, "states", *extra], capture_output=True, text=True)
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        sys.exit(1)
    machines, states, moves, runs, labels, parents, options = read(result.stdout.splitlines())
    out_dir = Path("build") / f"{game}-states"
    out_dir.mkdir(parents=True, exist_ok=True)

    sections = []
    shots = []
    # 俯瞰: 子を持つ機械のうち、親を持たない物から入れ子で 1 枚に。
    names = [m for m, _ in machines]
    roots = [m for m in names if m not in parents and any(pm == m for pm, _ in parents.values())]
    if roots:
        nested = [m for m in names if m in roots or m in parents]
        sections.append(
            '<section id="overview"><h2>俯瞰</h2>'
            f'<p class="lead">箱の中は、その状態の間だけ動く機械 ({html.escape("・".join(t for m, t in machines if m in nested))})。</p>'
            f'<pre class="mermaid">{html.escape(diagram(roots, states, labels, moves, parents, 1))}</pre></section>'
        )
    # 先に撮る一覧を集めて 1 回の shots 起動で一括撮影する。
    jobs = []
    machine_info = []
    for machine, title in machines:
        mine = [m for m in moves if m[1] == machine]
        if not mine and machine not in parents and machine not in roots:
            machine_info.append((machine, title, mine, None, None, None, None, None))
            continue
        edges = defaultdict(lambda: defaultdict(int))
        entered = defaultdict(int)
        first = {}
        for run, _, before, after, cause, tick in mine:
            edges[(before, after)][cause] += 1
            entered[after] += 1
            if after not in first or (first[after][1] < 0 <= tick):
                first[after] = (run, tick)
        own = dict(states[machine])
        order = [s for s, _ in states[machine]] + sorted({m[3] for m in mine} - {s for s, _ in states[machine]})
        for s in order:
            if s in first and first[s][1] >= 0 and first[s][0] in runs:
                run, tick = first[s]
                jobs.append((out_dir / f"{machine}-{s}.png", runs[run], tick + options["shot_delay"]))
            elif s == "title":
                jobs.append((out_dir / f"{machine}-{s}.png", "title", 0))
        machine_info.append((machine, title, mine, edges, entered, first, own, order))

    shot_ok = shoot_batch(headless, jobs)

    for machine, title, mine, edges, entered, first, own, order in machine_info:
        if edges is None:
            sections.append(f'<section class="quiet" id="{machine}"><h2>{html.escape(title)}</h2><p class="count">一度も動かなかった</p></section>')
            continue
        cards = []
        for s in order:
            label = own.get(s, labels.get(s, s))
            body = ""
            if s in first and first[s][1] >= 0 and first[s][0] in runs:
                run, tick = first[s]
                text = runs[run]
                at = tick + options["shot_delay"]
                png = out_dir / f"{machine}-{s}.png"
                if png in shot_ok:
                    body += f'<img src="{png.name}" alt="{html.escape(label)}">'
                    shots.append((f"{title} / {label}", png.name))
                command = f"./kega run {given(game)} shot <出力.png> '{text}' {at}"
                body += (
                    f'<p class="where">{run + 1} 回目の {tick} で初めて入った</p>'
                    f'<details><summary>流す</summary><textarea readonly rows="3">{html.escape(command)}</textarea></details>'
                )
            elif s == "title":
                png = out_dir / f"{machine}-{s}.png"
                if png in shot_ok:
                    body += f'<img src="{png.name}" alt="{html.escape(label)}">'
                    shots.append((f"{title} / {label}", png.name))
            count = entered.get(s, 0)
            note = f"{count} 回入った" if count else "一度も入らなかった"
            cls = "card" if count or s == "title" else "card unseen"
            cards.append(
                f'<div class="{cls}"><h3>{html.escape(label)} <code>{html.escape(s)}</code></h3>'
                f'<p class="count">{note}</p>{body}</div>'
            )
        rows = "".join(
            f"<tr><td>{html.escape('始まり' if a == '[*]' else own.get(a, labels.get(a, a)))}</td><td>→</td><td>{html.escape(own.get(b, labels.get(b, b)))}</td>"
            f"<td>{html.escape(', '.join(f'{c} ×{n}' for c, n in sorted(cs.items(), key=lambda kv: -kv[1])))}</td></tr>"
            for (a, b), cs in sorted(edges.items(), key=lambda kv: -sum(kv[1].values()))
        )
        sections.append(
            f'<section id="{machine}"><h2>{html.escape(title)}</h2>'
            f'<pre class="mermaid">{html.escape(diagram([machine], states, labels, moves, {}, 3))}</pre>'
            f'<details class="edges"><summary>移り変わりの一覧</summary><table>{rows}</table></details>'
            f'<div class="cards">{"".join(cards)}</div></section>'
        )

    if shots:
        sections.append(corners(shots))
    links = ([("overview", "俯瞰")] if roots else []) + machines + ([("hud", "HUD の四隅")] if shots else [])
    nav = '<nav>' + " ".join(f'<a href="#{m}">{html.escape(t)}</a>' for m, t in links) + "</nav>"
    page = PAGE.replace("{{title}}", html.escape(game)).replace("{{nav}}", nav).replace("{{runs}}", str(len(runs))).replace("{{body}}", "".join(sections))
    (out_dir / "index.html").write_text(page)
    (out_dir / "states.json").write_text(json.dumps({"machines": machines, "states": states, "moves": moves, "runs": runs}, ensure_ascii=False))
    print(out_dir / "index.html")


PAGE = """<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{title}} の状態</title>
<style>
:root { --bg: #fafaf7; --fg: #222; --muted: #777; --card: #fff; --line: #ddd; }
@media (prefers-color-scheme: dark) { :root { --bg: #1b1b1d; --fg: #eee; --muted: #999; --card: #26262a; --line: #3a3a3f; } }
body { margin: 0; padding: 16px 24px 48px; background: var(--bg); color: var(--fg); font: 15px/1.6 -apple-system, "Hiragino Sans", sans-serif; }
h1 { font-size: 22px; margin: 8px 0 4px; }
h2 { font-size: 18px; margin: 32px 0 8px; border-bottom: 1px solid var(--line); padding-bottom: 4px; }
h3 { font-size: 15px; margin: 0 0 4px; }
.lead { color: var(--muted); margin: 0 0 8px; }
pre.mermaid { background: #fff; border-radius: 8px; padding: 12px; overflow-x: auto; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; margin-top: 12px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 10px; }
.card.unseen { opacity: .55; border-style: dashed; }
.card img { width: 100%; border-radius: 4px; display: block; margin: 6px 0; }
.hud { display: grid; grid-template-columns: repeat(2, 720px); gap: 6px; }
.corner { width: 720px; height: 330px; background-size: 1920px 1080px; background-repeat: no-repeat; border-radius: 4px; }
.count, .where { color: var(--muted); margin: 0; font-size: 13px; }
code { font-size: 12px; color: var(--muted); font-weight: normal; }
textarea { width: 100%; box-sizing: border-box; font: 11px ui-monospace, monospace; }
table { border-collapse: collapse; font-size: 13px; }
td { padding: 2px 8px; border-bottom: 1px solid var(--line); }
details { margin-top: 6px; }
nav { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 13px; }
nav a { color: inherit; opacity: .8; }
section.quiet h2 { font-size: 15px; color: var(--muted); margin-top: 20px; }
summary { cursor: pointer; color: var(--muted); font-size: 13px; }
</style>
</head>
<body>
<h1>{{title}} の状態</h1>
<p class="lead">自動の遊び手で {{runs}} 回遊んだ移り変わり。矢印はきっかけ (打ったキーか time) と回数。灰色の点線は一度も入らなかった状態。</p>
{{nav}}
{{body}}
<script type="module">
import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.esm.min.mjs";
mermaid.initialize({ startOnLoad: false, theme: "default", securityLevel: "strict" });
// 1 つずつ別の id で描く (まとめて描かせると id がぶつかって、後の図が空になる)。
const blocks = [...document.querySelectorAll("pre.mermaid")];
for (const [i, pre] of blocks.entries()) {
  const { svg } = await mermaid.render(`states-${i}`, pre.textContent);
  pre.innerHTML = svg;
}
</script>
</body>
</html>
"""

if __name__ == "__main__":
    main()
