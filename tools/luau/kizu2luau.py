"""kizu の IR (`kizu ir` の text 出力) を Luau のモジュールに変換する。

    python3 tools/luau/kizu2luau.py <ir> --root <関数名> [--root ...] -o <out.luau>

root から呼ばれる関数だけを変換し、root を名前で引けるテーブルを返すモジュールにする。

値の持ち方:
- 整数 (i64 など) と f64 は Luau の数。i64 は 2^53 未満で使う約束 (AGENTS.md)。割り算と余りは 0 方向へ切る。
- u64 は上位 32 bit と下位 32 bit の 2 つの数に分け、計算は補助関数 (runtime.luau) で正確に行う。
- bool は boolean、enum は番号、[]u8 は文字列 (読むだけ。[N]u8 の as_bytes はその時の中身の文字列を作る)。関数の値 (fn) はその関数の名前の文字列で、持ち運ぶだけ
  (呼ぶ所は変換できずに止まる。その関数は変換しない)。
- struct は名前付きの table、[N]T は 1 始まりの table。値として渡すので、書き換えられる場所 (local.slot、
  struct のフィールドへの代入、参照からの読み出し) へ入れる時だけ複製する。
- 参照 (&var) は、struct と配列ならその table。数などへの参照は「table とキー」の式のまま使う。

制御フロー: IR の基本ブロックから if / while true / break / continue / return に戻す。kizu の if・while・for・
match・論理演算から来る形 (分岐は直後支配点で合流し、ループの出口は 1 つ) だけを扱い、それ以外は止まる。

Luau の local は 1 関数 200 個までなので、一度しか使わない計算は使う所に埋め込み、残りの値は
生きている範囲が重ならなければ同じ変数を使い回す。メモリを読む計算 (読み出しと、それを埋め込んだ計算) は、
使う所までの間に書き換えや呼び出しがあれば埋め込まない (書き換えの後の値を読んでしまうため)。
"""

import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

RUNTIME = Path(__file__).with_name("runtime.luau")
MAX_REGISTERS = 180

INT_TYPES = {"i8", "i16", "i32", "i64", "u8", "u16", "u32", "usize", "isize"}
SCALAR_TYPES = INT_TYPES | {"f32", "f64", "bool", "void"}

TYPE = r"(?:&var |&)?\?*(?:\[\d*\])*(?:fn\([^()]*\) -> \?*(?:\[\d*\])*[A-Za-z_!][\w:<>!]*|[A-Za-z_!][\w:<>!]*)"
OPERAND = re.compile(r'(%[\w.]+|"(?:[^"\\]|\\.)*"|[-\w.+]+): (' + TYPE + r")")


class Fail(Exception):
    pass


# --- 読む ---------------------------------------------------------------------


class Instr:
    def __init__(self, dest, dtype, op, rest, line):
        self.dest = dest  # "%3" か None
        self.dtype = dtype
        self.op = op  # "binary.+" "call.hello::game::replay" など
        self.rest = rest
        self.line = line

    def operands(self):
        return [(v, t) for v, t in OPERAND.findall(self.rest)]

    def __repr__(self):
        return self.line


class Block:
    def __init__(self, label):
        self.label = label
        self.instrs = []

    @property
    def term(self):
        return self.instrs[-1]


class Function:
    def __init__(self, name, params, ret):
        self.name = name
        self.params = params  # [(name, type)]
        self.ret = ret
        self.blocks = []


def parse(text):
    functions = {}
    current = None
    block = None
    for line in text.splitlines():
        if line.startswith("fn "):
            m = re.match(r"fn (.+?)\((.*)\) -> (.+) \{$", line)
            if not m:
                raise Fail(f"cannot parse header: {line}")
            params = [(v, t) for v, t in OPERAND.findall(m.group(2))]
            current = Function(m.group(1), params, m.group(3))
            functions[current.name] = current
            block = None
        elif line == "}":
            current = None
        elif current is None:
            continue
        elif re.match(r"^[\w.]+:$", line):
            block = Block(line[:-1])
            current.blocks.append(block)
        elif line.startswith("  "):
            body = line.strip()
            m = re.match(r"^(%[\w.]+): (" + TYPE + r") = (\S+)\s*(.*)$", body)
            if m:
                block.instrs.append(Instr(m.group(1), m.group(2), m.group(3), m.group(4), body))
            else:
                op, _, rest = body.partition(" ")
                block.instrs.append(Instr(None, None, op, rest, body))
    return functions


# --- 型 -----------------------------------------------------------------------


class Types:
    """IR には型の定義が出ないので、使われ方から struct と enum を見分ける。"""

    def __init__(self, functions):
        self.structs = {}  # 名前 → {フィールド: 型}
        self.enums = set()
        for f in functions.values():
            for b in f.blocks:
                for i in b.instrs:
                    if i.op == "struct.new":
                        fields = {}
                        for name, value, ty in re.findall(r"(\w+): (%[\w.]+|[-\w.+\"]+): (" + TYPE + ")", i.rest):
                            fields[name] = ty
                        self.structs[i.dtype] = fields
                    for value, ty in i.operands():
                        if not value.startswith("%") and self.named(ty) and not value.startswith('"'):
                            self.enums.add(ty)
                    if i.op == "const" and self.named(i.dtype):
                        self.enums.add(i.dtype)

    @staticmethod
    def named(t):
        return not t.startswith(("[", "&", "fn(", "?")) and t not in SCALAR_TYPES and t not in ("u64",) and "!" not in t

    def is_aggregate(self, t):
        t = self.deref(t)
        if t.startswith("[") and not t.startswith("[]"):
            return True
        return t in self.structs

    @staticmethod
    def deref(t):
        if t.startswith("&var "):
            return t[5:]
        if t.startswith("&"):
            return t[1:]
        return t

    @staticmethod
    def is_ref(t):
        return t.startswith("&")

    @staticmethod
    def element(t):
        m = re.match(r"\[(\d*)\](.+)$", t)
        return int(m.group(1)) if m.group(1) else None, m.group(2)

    def zero(self, t):
        """型の 0 の値の Luau の式。"""
        if t.startswith("?"):
            return "false"
        if t == "bool":
            return "false"
        if t in INT_TYPES or t in ("f32", "f64") or t in self.enums or (self.named(t) and t not in self.structs):
            return "0"
        if t == "u64":
            raise Fail("u64 inside an aggregate zero value is not supported")
        if t == "[]u8" or t.startswith("fn("):
            return '""'
        if t.startswith("[") and not t.startswith("[]"):
            n, e = self.element(t)
            if self.is_aggregate(e):
                return f"kz_fill_with({n}, function() return {self.zero(e)} end)"
            return f"table.create({n}, {self.zero(e)})"
        if t in self.structs:
            parts = []
            for name, ft in self.structs[t].items():
                if ft == "u64":
                    parts.append(f"{name}_hi = 0, {name}_lo = 0")
                else:
                    parts.append(f"{key(name)} = {self.zero(ft)}")
            return "{" + ", ".join(parts) + "}"
        raise Fail(f"no zero value for {t}")


# --- 名前 ---------------------------------------------------------------------


KEYWORDS = {"and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in", "local",
            "nil", "not", "or", "repeat", "return", "then", "true", "until", "while"}


def dot(base, field):
    """base.field の式 (Luau の予約語の名前は ["..."] で)。"""
    return f'{base}["{field}"]' if field in KEYWORDS else f"{base}.{field}"


def key(field):
    """table の作り方の中のキー。"""
    return f'["{field}"]' if field in KEYWORDS else field


def mangle(name):
    """変換した関数は 1 つの table F に入れる (モジュールの local は 200 個までなので)。"""
    return "F.f_" + re.sub(r"[^A-Za-z0-9]", "_", name)


def local_name(v):
    return "p_" + re.sub(r"[^A-Za-z0-9]", "_", v[1:])


def luau_number(text, t):
    if t in ("f64", "f32"):
        x = float(text)
        if x != x:
            return "(0/0)"
        if x in (float("inf"), float("-inf")):
            return "math.huge" if x > 0 else "-math.huge"
        r = repr(x)
        return f"({r})" if r.startswith("-") else r
    n = int(text)
    return f"({n})" if n < 0 else str(n)


def split_u64(text):
    n = int(text) % (1 << 64)
    return str(n >> 32), str(n & 0xFFFFFFFF)


def lua_string(s):
    raw = bytes(s[1:-1], "utf-8").decode("unicode_escape").encode("latin-1")
    out = []
    for b in raw:
        if b in (34, 92):
            out.append("\\" + chr(b))
        elif 32 <= b < 127:
            out.append(chr(b))
        else:
            out.append(f"\\{b:03d}")
    return '"' + "".join(out) + '"'


# --- 1 つの関数 ---------------------------------------------------------------

PURE_OPS = ("const", "binary", "unary", "cast", "field.addr", "buffer.addr", "slice.len", "slice.index", "float", "opt")


class FunctionWriter:
    def __init__(self, fn, types, signatures):
        self.fn = fn
        self.types = types
        self.signatures = signatures
        self.blocks = {b.label: b for b in fn.blocks}
        self.defs = {}  # 値 → (block, index, instr)
        self.types_of = {}  # 値 → 型
        for v, t in fn.params:
            self.types_of[v] = t
        for b in fn.blocks:
            for k, i in enumerate(b.instrs):
                if i.dest:
                    self.defs[i.dest] = (b.label, k, i)
                    self.types_of[i.dest] = i.dtype
        self.succ = {b.label: self.successors(b) for b in fn.blocks}
        self.pred = defaultdict(list)
        for b in fn.blocks:
            for s in self.succ[b.label]:
                self.pred[s].append(b.label)
        self.lines = []
        self.depth = 1
        self.find_bounds_checks()
        self.find_slots()
        self.find_inplace_sets()
        self.count_uses()
        self.find_shared_reads()
        self.choose_inline()
        self.allocate()

    # --- CFG ---

    @staticmethod
    def successors(b):
        t = b.term
        if t.op == "jump":
            return [t.rest.strip()]
        if t.op == "branch":
            parts = [p.strip() for p in t.rest.split(",")]
            return [parts[-2], parts[-1]]
        return []

    def postdominators(self):
        labels = [b.label for b in self.fn.blocks]
        exit_ = "<exit>"
        pdom = {l: set(labels) | {exit_} for l in labels}
        pdom[exit_] = {exit_}
        changed = True
        while changed:
            changed = False
            for l in reversed(labels):
                succ = self.succ[l] or [exit_]
                inter = set.intersection(*(pdom[s] for s in succ))
                new = inter | {l}
                if new != pdom[l]:
                    pdom[l] = new
                    changed = True
        ipdom = {}
        for l in labels:
            strict = pdom[l] - {l}
            # 直後支配点: 厳密な後支配点のうち、ほかのすべてに後支配されるもの。
            for c in strict:
                if all(c == d or d in pdom[c] for d in strict):
                    ipdom[l] = None if c == exit_ else c
                    break
        return ipdom

    def dominators(self):
        labels = [b.label for b in self.fn.blocks]
        entry = labels[0]
        dom = {l: set(labels) for l in labels}
        dom[entry] = {entry}
        changed = True
        while changed:
            changed = False
            for l in labels[1:]:
                preds = self.pred[l]
                if not preds:
                    continue
                new = set.intersection(*(dom[p] for p in preds)) | {l}
                if new != dom[l]:
                    dom[l] = new
                    changed = True
        return dom

    # --- 範囲チェックの形を見つける ---

    def find_bounds_checks(self):
        """cast i64→u64 二つを >= で比べて cond_fail bounds する形を、数の比較 1 回にまとめる。"""
        self.bounds = {}  # cond_fail の instr id → (index の値, 長さの値)
        self.skip = set()  # 出さない値
        uses = defaultdict(int)
        for b in self.fn.blocks:
            for i in b.instrs:
                for v, _ in i.operands():
                    if v.startswith("%"):
                        uses[v] += 1
        for b in self.fn.blocks:
            for i in b.instrs:
                if i.op != "cond_fail" or "bounds(" not in i.rest:
                    continue
                cond = i.operands()[0][0]
                d = self.defs.get(cond)
                if not d or d[2].op != "binary.>=" or uses[cond] != 1:
                    continue
                (a, ta), (n, tn) = d[2].operands()
                if ta != "u64" or tn != "u64":
                    continue
                da, dn = self.defs.get(a), self.defs.get(n)
                if not (da and dn and da[2].op == "cast" and dn[2].op == "cast"):
                    continue
                (ia, ita) = da[2].operands()[0]
                (in_, itn) = dn[2].operands()[0]
                if ita != "i64" or itn != "i64":
                    continue
                self.bounds[id(i)] = ((ia, "i64"), (in_, "i64"))
                self.skip.add(cond)
                if uses[a] == 1:
                    self.skip.add(a)
                if uses[n] == 1:
                    self.skip.add(n)

    # --- 数の slot を変数にする (mem2reg) ---

    def find_slots(self):
        """数などの local.slot で、ref.load / ref.store にしか使われないものは、ただの変数にする。"""
        self.slots = set()
        candidates = {i.dest for b in self.fn.blocks for i in b.instrs
                      if i.op == "local.slot" and not self.types.is_aggregate(i.dtype)}
        for b in self.fn.blocks:
            for i in b.instrs:
                for k, (v, _) in enumerate(i.operands()):
                    if v in candidates:
                        if i.op in ("ref.load",) or (i.op == "ref.store" and k == 0):
                            continue
                        candidates.discard(v)
        self.slots = candidates

    def find_inplace_sets(self):
        """`base.f.g.h = x` は IR では「base.f を読む → .g を読む → h を変えた値を作る → g を変えた値を作る →
        base.f に書く」になる。間にほかの書き換えが無ければ、Luau でもその場で base.f.g.h に書く
        (f が大きな struct だと、読む・変える・書くたびに丸ごと複製して、1 フレームに数 ms かかっていた)。"""
        self.inplace = {}  # id(書く instr) → (base, 型, [f, g, h], x, x の型)
        counts = defaultdict(int)
        for b in self.fn.blocks:
            for i in b.instrs:
                for v, _ in i.operands():
                    counts[v] += 1
        for b in self.fn.blocks:
            index = {id(i): k for k, i in enumerate(b.instrs)}
            for k, store in enumerate(b.instrs):
                if not store.op.startswith("field.ref.set."):
                    continue
                f = store.op.split(".")[-1]
                (base, bt), (w, _) = store.operands()
                found = self.update_chain(w, b, counts)
                if not found:
                    continue
                root, path, x, xt, chain = found
                dr = self.defs.get(root)
                if not dr or dr[0] != b.label or dr[2].op != f"field.ref.{f}" or dr[2].operands()[0][0] != base:
                    continue
                chain = chain + [dr[2]]
                # chain の中の値は chain の中でしか使わない。
                inside = {i.dest for i in chain}
                uses = defaultdict(int)
                for i in chain:
                    for v, _ in i.operands():
                        uses[v] += 1
                uses[w] += 1
                if any(counts[v] != uses[v] for v in inside):
                    continue
                between = [i for i in b.instrs[dr[1] + 1:k] if id(i) not in {id(c) for c in chain}]
                if any(self.has_effect(i) for i in between) or xt == "u64":
                    continue
                self.inplace[id(store)] = (base, bt, [f] + path, x, xt)
                self.skip.update(inside)

    def update_chain(self, w, b, counts):
        """w が「r の .g を x に変えた値」(field.set.g r, x) なら (r, [g, ...], x, x の型, 関わる instr)。
        x がさらに「r.g の .h を変えた値」なら、path を伸ばす。"""
        d = self.defs.get(w)
        if not d or d[0] != b.label or not d[2].op.startswith("field.set."):
            return None
        change = d[2]
        g = change.op.split(".")[-1]
        (r, _), (x, xt) = change.operands()
        inner = self.update_chain(x, b, counts) if x.startswith("%") else None
        if inner:
            y, path, value, vt, chain = inner
            dy = self.defs.get(y)
            if dy and dy[0] == b.label and dy[2].op == f"field.{g}":
                source = dy[2].operands()[0][0]
                if source == r:
                    return r, [g] + path, value, vt, [change, dy[2]] + chain
                # IR は同じ場所をもう一度読み直すことがある (base.f を 2 回読む)。同じ読み出しなら同じ値。
                ds, dr = self.defs.get(source), self.defs.get(r)
                if ds and dr and ds[0] == b.label and ds[2].op == dr[2].op and ds[2].op.startswith("field.ref.") \
                        and ds[2].operands()[0][0] == dr[2].operands()[0][0]:
                    return r, [g] + path, value, vt, [change, dy[2], ds[2]] + chain
        return r, [g], x, xt, [change]

    # --- 使われ方 ---

    def operand_values(self, i):
        """i が読む SSA の値 (phi は除く)。範囲チェックのまとめと、数への参照の展開を反映する。"""
        if i.op == "phi":
            return []
        if id(i) in self.inplace:
            base, _, _, x, _ = self.inplace[id(i)]
            return [v for v in (base, x) if v.startswith("%")]
        if id(i) in self.bounds:
            (a, _), (n, _) = self.bounds[id(i)]
            return [v for v in (a, n) if v.startswith("%")]
        out = []
        for v, _ in i.operands():
            if v.startswith("%"):
                out.append(v)
        return out

    def count_uses(self):
        self.uses = defaultdict(list)  # 値 → [(block, index)]
        self.phi_uses = defaultdict(list)
        for b in self.fn.blocks:
            for k, i in enumerate(b.instrs):
                if i.op == "phi":
                    for pred, v, t in re.findall(r"\[([\w.]+), (%[\w.]+|[-\w.+\"]+): (" + TYPE + r")\]", i.rest):
                        if v.startswith("%"):
                            self.phi_uses[v].append(pred)
                    continue
                if i.dest in self.skip:
                    continue
                for v in self.operand_values(i):
                    self.uses[v].append((b.label, k))

    def find_shared_reads(self):
        """集合体の読み出し (field.ref / ref.load) のうち、同じ block の中で、書き換えや呼び出しを挟まずに
        フィールドを読むだけのものは複製しない。app.world.tick のような読み出しのたびに World を丸ごと
        複製すると、それだけで 1 フレームに数 ms かかっていた。"""
        self.shared = set()
        for b in self.fn.blocks:
            for k, i in enumerate(b.instrs):
                if not i.dest or not self.is_read(i) or not self.types.is_aggregate(i.dtype):
                    continue
                last = self.last_field_read(i.dest, b, k)
                if last is not None and not any(self.has_effect(x) for x in b.instrs[k + 1:last]):
                    self.shared.add(i.dest)

    def last_field_read(self, v, b, k):
        """v を使うのが同じ block のフィールドの読み出し (と、その結果の集合体のフィールドの読み出し) だけなら、
        その最後の位置。ほかの使い方があれば None。"""
        if self.phi_uses[v] or not self.uses[v]:
            return None
        last = k
        for label, index in self.uses[v]:
            use = b.instrs[index] if label == b.label else None
            if use is None or index <= k:
                return None
            if not use.op.startswith("field.") or use.op.startswith(("field.ref.", "field.addr.", "field.set.")):
                return None
            last = max(last, index)
            if self.types.is_aggregate(use.dtype):
                inner = self.last_field_read(use.dest, b, index)
                if inner is None:
                    return None
                last = max(last, inner)
        return last

    def is_pure(self, i):
        return i.op.split(".")[0] in PURE_OPS and i.op not in ("buffer.new",)

    def is_read(self, i):
        return i.op == "ref.load" or i.op == "buffer.as_bytes" and i.dtype == "[]u8" or i.op.startswith("field.ref.") and not i.op.startswith("field.ref.set.")

    def has_effect(self, i):
        return i.op.startswith(("call.", "ref.store", "field.ref.set", "field.set", "slice.store", "local.slot",
                                "buffer.new", "struct.new")) or i.op in ("panic.fail", "cond_fail")

    def choose_inline(self):
        """一度しか使わない計算を使う所に埋め込む (local を減らすため)。"""
        self.inline = set()
        # 埋め込んだ式のうち、中でメモリを読む物 (読み出しそのものか、それを埋め込んだ計算)。使う所までの間に書き換えがあると、
        # 埋め込むと書き換えの後の値を読んでしまう (let m = s.at + 1; s.at = 0; return m が s.at = 0 の後で読んでいた)。
        reading = set()
        for b in self.fn.blocks:
            for k, i in enumerate(b.instrs):
                v = i.dest
                if not v or v in self.skip or v in self.slots:
                    continue
                if i.dtype == "u64" and i.op != "const":
                    continue
                if i.op == "const":
                    self.inline.add(v)
                    continue
                uses = self.uses[v]
                if self.phi_uses[v] or len(uses) != 1 or uses[0][0] != b.label:
                    continue
                use_index = uses[0][1]
                between = b.instrs[k + 1:use_index]
                if self.is_pure(i):
                    if any(w in reading for w in self.operand_values(i)):
                        if any(self.has_effect(x) for x in between):
                            continue
                        reading.add(v)
                    self.inline.add(v)
                elif self.is_read(i) and not self.types.is_aggregate(i.dtype):
                    if not any(self.has_effect(x) for x in between):
                        self.inline.add(v)
                        reading.add(v)
        # 数への参照 (field.addr / buffer.addr) は式のまま使う。
        for v, (_, _, i) in self.defs.items():
            if i.op.startswith(("field.addr.", "buffer.addr")) and not self.types.is_aggregate(i.dtype):
                self.inline.add(v)

    # --- 変数の割り当て ---

    def allocate(self):
        """生きている範囲が重ならない値に同じ変数を割り当てる。u64 は 2 つ使う。"""
        needs = []  # 変数が要る値
        for b in self.fn.blocks:
            for i in b.instrs:
                if i.dest and i.dest not in self.inline and i.dest not in self.skip:
                    needs.append(i.dest)
        need = set(needs)
        # 埋め込んだ値の中で読む値を、使う所まで生かす。
        expand = {}

        def reads(v):
            if v in expand:
                return expand[v]
            out = set()
            if v in self.inline and v in self.defs:
                for w in self.operand_values(self.defs[v][2]):
                    out |= reads(w) if w in self.inline else {w}
            else:
                out = {v}
            expand[v] = out
            return out

        live_in = {b.label: set() for b in self.fn.blocks}
        live_out = {b.label: set() for b in self.fn.blocks}

        def block_uses(b):
            gen, kill = set(), set()
            for i in b.instrs:
                if i.op != "phi" and i.dest not in self.skip:
                    for w in self.operand_values(i):
                        for x in reads(w):
                            if x not in kill:
                                gen.add(x)
                if i.dest:
                    kill.add(i.dest)
            return gen, kill

        gens = {b.label: block_uses(b) for b in self.fn.blocks}
        phi_from = defaultdict(set)  # pred → 値 (phi で読まれる)
        for b in self.fn.blocks:
            for i in b.instrs:
                if i.op == "phi":
                    for pred, v, t in re.findall(r"\[([\w.]+), (%[\w.]+|[-\w.+\"]+): (" + TYPE + r")\]", i.rest):
                        if v.startswith("%"):
                            for x in reads(v):
                                phi_from[pred].add(x)
        changed = True
        while changed:
            changed = False
            for b in reversed(self.fn.blocks):
                out = set(phi_from[b.label])
                for s in self.succ[b.label]:
                    out |= live_in[s] - {i.dest for i in self.blocks[s].instrs if i.op == "phi"}
                gen, kill = gens[b.label]
                inn = gen | (out - kill)
                if out != live_out[b.label] or inn != live_in[b.label]:
                    live_out[b.label] = out
                    live_in[b.label] = inn
                    changed = True
        # 衝突: 定義の時点で生きている値とは同じ変数にできない。
        interfere = defaultdict(set)
        for b in self.fn.blocks:
            live = set(live_out[b.label])
            for i in reversed(b.instrs):
                if i.dest and i.dest in need:
                    for x in live:
                        if x != i.dest and x in need:
                            interfere[i.dest].add(x)
                            interfere[x].add(i.dest)
                    live.discard(i.dest)
                if i.op != "phi" and i.dest not in self.skip:
                    for w in self.operand_values(i):
                        live |= {x for x in reads(w) if x in need}
            # 同じブロックの phi どうしは同時に決まるので衝突させる。
            phis = [i.dest for i in b.instrs if i.op == "phi" and i.dest in need]
            for x in phis:
                for y in phis + list(live_in[b.label] & need):
                    if x != y:
                        interfere[x].add(y)
                        interfere[y].add(x)
        self.reg = {}
        width = lambda v: 2 if self.types_of[v] == "u64" else 1
        count = 0
        for v in needs:
            taken = set()
            for x in interfere[v]:
                if x in self.reg:
                    taken |= set(self.reg[x])
            regs = []
            r = 0
            while len(regs) < width(v):
                if r not in taken and r not in regs:
                    regs.append(r)
                r += 1
            self.reg[v] = regs
            count = max(count, max(regs) + 1)
        if count > MAX_REGISTERS:
            raise Fail(f"{self.fn.name}: needs {count} locals")
        self.register_count = count

    # --- 式 ---

    def ty(self, v, t=None):
        return t or self.types_of.get(v)

    def reg_name(self, v, k=0):
        return f"r{self.reg[v][k]}"

    def scalar(self, v, t):
        """1 つの数・bool・table の式。"""
        if not v.startswith("%"):
            if v.startswith('"'):
                return lua_string(v)
            if v in ("true", "false"):
                return v
            if v == "void":
                return "nil"
            return luau_number(v, "f64" if t in ("f64", "f32") else "i64")
        if v in self.slots:
            return self.reg_name(v)
        if v in self.inline:
            return "(" + self.expr(self.defs[v][2]) + ")"
        if v in self.reg:
            return self.reg_name(v)
        if any(v == p for p, _ in self.fn.params):
            return local_name(v)
        raise Fail(f"{self.fn.name}: no value for {v}")

    def pair(self, v, t="u64"):
        """u64 の (上位, 下位) の式。"""
        if not v.startswith("%"):
            return split_u64(v)
        if v in self.inline:
            i = self.defs[v][2]
            if i.op == "const":
                return split_u64(i.rest.strip())
            raise Fail(f"inlined u64 {v}")
        if v in self.reg:
            return self.reg_name(v, 0), self.reg_name(v, 1)
        if any(v == p for p, _ in self.fn.params):
            return local_name(v) + "_hi", local_name(v) + "_lo"
        raise Fail(f"{self.fn.name}: no u64 value for {v}")

    def lvalue(self, v):
        """数への参照の、代入できる式。"""
        if v in self.slots:
            return self.reg_name(v)
        d = self.defs.get(v)
        if not d:
            raise Fail(f"{self.fn.name}: scalar reference parameter {v} is not supported")
        i = d[2]
        if i.op.startswith("field.addr."):
            field = i.op[len("field.addr."):]
            (base, bt), = i.operands()
            return dot(self.scalar(base, bt), field)
        if i.op == "buffer.addr":
            (base, bt), (index, it) = i.operands()
            return f"{self.scalar(base, bt)}[{self.scalar(index, it)} + 1]"
        raise Fail(f"{self.fn.name}: reference {v} from {i.op}")

    def expr(self, i):
        """1 つの値になる instr の Luau の式 (u64 を返すものは除く)。"""
        op = i.op
        ops = i.operands()
        if op == "const":
            text = i.rest.strip()
            if text.startswith('"'):
                return lua_string(text)
            if text in ("true", "false"):
                return text
            return luau_number(text, i.dtype)
        if op.startswith("binary."):
            sym = op[len("binary."):]
            (a, ta), (b, tb) = ops
            if ta == "u64":
                ah, al = self.pair(a)
                bh, bl = self.pair(b)
                cmp = {"==": "kz_u64_eq", "!=": "kz_u64_ne", "<": "kz_u64_lt", "<=": "kz_u64_le",
                       ">": "kz_u64_gt", ">=": "kz_u64_ge"}
                if sym in cmp:
                    return f"{cmp[sym]}({ah}, {al}, {bh}, {bl})"
                raise Fail(f"u64 {sym} as expression")
            x, y = self.scalar(a, ta), self.scalar(b, tb)
            if sym in ("+", "-", "*") or (sym == "/" and ta in ("f64", "f32")):
                return f"{x} {sym} {y}"
            if sym == "/":
                return f"kz_idiv({x}, {y})"
            if sym == "%":
                if ta in ("f64", "f32"):
                    return f"math.fmod({x}, {y})"
                return f"kz_irem({x}, {y})"
            if sym in ("==", "<", "<=", ">", ">="):
                return f"{x} {sym} {y}"
            if sym == "!=":
                return f"{x} ~= {y}"
            if sym == "&":
                return f"kz_band({x}, {y})"
            if sym == "|":
                return f"kz_bor({x}, {y})"
            if sym == "^":
                return f"kz_bxor({x}, {y})"
            if sym == "<<":
                return f"kz_shl({x}, {y})"
            if sym == ">>":
                return f"kz_shr({x}, {y})"
            raise Fail(f"binary {sym} {ta}")
        if op.startswith("unary."):
            sym = op[len("unary."):]
            (a, ta), = ops
            if sym == "-":
                return f"-{self.scalar(a, ta)}"
            if sym == "!":
                return f"not {self.scalar(a, ta)}"
            raise Fail(f"unary {sym} {ta}")
        if op == "opt.null":
            return "false"
        if op == "opt.some":
            (a, ta), = ops
            if ta == "u64":
                h, l = self.pair(a)
                return f"{{{h}, {l}}}"
            v = self.scalar(a, ta)
            if self.types.is_aggregate(ta):
                v = f"kz_copy({v})"
            return f"{{{v}}}"
        if op == "opt.has":
            (a, ta), = ops
            return f"({self.scalar(a, ta)} ~= false)"
        if op == "opt.value":
            (a, ta), = ops
            x = self.scalar(a, ta)
            val = f"kz_copy({x}[1])" if self.types.is_aggregate(i.dtype) else f"{x}[1]"
            return f"(if {x} ~= false then {val} else {self.types.zero(i.dtype)})"
        if op == "cast":
            (a, ta), = ops
            to = i.rest.rsplit(",", 1)[1].strip()
            ta_scalar = ta in INT_TYPES or (self.types.named(ta) and ta not in self.types.structs)
            to_scalar = to in INT_TYPES or (self.types.named(to) and to not in self.types.structs)
            if ta == "u64":
                h, l = self.pair(a)
                if to == "f64":
                    return f"kz_u64_to_f64({h}, {l})"
                if to_scalar:
                    return f"kz_wrap_{to}(kz_u64_to_i64({h}, {l}))" if to in INT_TYPES and to not in ("i64", "usize", "isize") else f"kz_u64_to_i64({h}, {l})"
                raise Fail(f"cast u64 -> {to}")
            x = self.scalar(a, ta)
            if ta.startswith("&var ") and to == "&" + self.types.deref(ta) and self.types.is_aggregate(ta):
                return x
            if to == ta or (ta_scalar and (to in ("i64", "isize", "usize") or (to_scalar and to not in INT_TYPES)) and ta not in ("i64",)) or (to in ("f64", "f32") and ta_scalar):
                return x
            if ta in ("f64", "f32") and to_scalar:
                return f"kz_ftoi({x})" if to not in INT_TYPES or to in ("i64", "isize", "usize") else f"kz_wrap_{to}(kz_ftoi({x}))"
            if ta in ("f64", "f32") and to in ("f64", "f32"):
                return x
            if to_scalar:
                return f"kz_wrap_{to}({x})" if to in INT_TYPES and to not in ("i64", "isize", "usize") else x
            raise Fail(f"cast {ta} -> {to}")
        if op.startswith("field.addr."):
            field = op[len("field.addr."):]
            (base, bt), = ops
            return dot(self.scalar(base, bt), field)
        if op.startswith("field.set."):
            # フィールドを 1 つ変えた新しい値 (元の値はそのまま)。
            field = op[len("field.set."):]
            (base, bt), (v, vt) = ops
            if vt == "u64":
                h, l = self.pair(v)
                return f"kz_with2({self.scalar(base, bt)}, \"{field}_hi\", {h}, \"{field}_lo\", {l})"
            return f"kz_with({self.scalar(base, bt)}, \"{field}\", {self.scalar(v, vt)})"
        if op.startswith("field.ref.") or op.startswith("field."):
            field = op.split(".")[-1]
            (base, bt), = ops
            value = dot(self.scalar(base, bt), field)
            if op.startswith("field.ref.") and self.types.is_aggregate(i.dtype) and i.dest not in self.shared:
                return f"kz_copy({value})"
            return value
        if op == "buffer.addr":
            (base, bt), (index, it) = ops
            return f"{self.scalar(base, bt)}[{self.scalar(index, it)} + 1]"
        if op == "ref.load":
            (r, rt), = ops
            if self.types.is_aggregate(i.dtype):
                if i.dest in self.shared:
                    return self.scalar(r, rt)
                return f"kz_copy({self.scalar(r, rt)})"
            return self.lvalue(r)
        if op == "slice.compare":
            (a, ta), (b, tb) = ops
            return f"kz_compare({self.scalar(a, ta)}, {self.scalar(b, tb)})"
        if op == "slice.len":
            (s, st), = ops
            return f"#{self.scalar(s, st)}"
        if op == "slice.index":
            (s, st), (index, it) = ops
            if st != "[]u8":
                # 文字列でない slice は配列の table そのもの (buffer.as_bytes)。
                value = f"{self.scalar(s, st)}[{self.scalar(index, it)} + 1]"
                if self.types.is_aggregate(i.dtype) and i.dest not in self.shared:
                    return f"kz_copy({value})"
                return value
            return f"string.byte({self.scalar(s, st)}, {self.scalar(index, it)} + 1)"
        if op == "buffer.as_bytes":
            (a, ta), = ops
            return f"kz_bytes({self.scalar(a, ta)})" if i.dtype == "[]u8" else self.scalar(a, ta)
        if op == "slice.slice":
            (s, st), (start, at), (end, et) = ops
            if i.dtype == "[]u8":
                return f"string.sub({self.scalar(s, st)}, {self.scalar(start, at)} + 1, {self.scalar(end, et)})"
            return f"kz_slice({self.scalar(s, st)}, {self.scalar(start, at)}, {self.scalar(end, et)})"
        if op == "float.sqrt":
            return f"math.sqrt({self.scalar(*ops[0])})"
        if op == "float.trunc":
            return f"kz_trunc({self.scalar(*ops[0])})"
        if op == "float.floor":
            return f"math.floor({self.scalar(*ops[0])})"
        if op == "float.ceil":
            return f"math.ceil({self.scalar(*ops[0])})"
        if op == "float.abs":
            return f"math.abs({self.scalar(*ops[0])})"
        if op == "float.from_bits":
            h, l = self.pair(ops[0][0])
            return f"kz_from_bits({h}, {l})"
        if op == "int.clz":
            return f"bit32.countlz({self.scalar(*ops[0])})"
        if op == "int.ctz":
            return f"bit32.countrz({self.scalar(*ops[0])})"
        if op == "int.mul_wide":
            (a, ta), (b, tb) = ops
            ah, al = self.pair(a)
            bh, bl = self.pair(b)
            return f"kz_u64_mul_wide({ah}, {al}, {bh}, {bl})"
        if op.startswith("func.addr."):
            return json.dumps(op[len("func.addr."):])
        if op == "struct.new":
            parts = []
            for name, value, t in re.findall(r"(\w+): (%[\w.]+|[-\w.+\"]+): (" + TYPE + ")", i.rest):
                if t == "u64":
                    h, l = self.pair(value)
                    parts.append(f"{name}_hi = {h}, {name}_lo = {l}")
                else:
                    parts.append(f"{key(name)} = {self.scalar(value, t)}")
            return "{" + ", ".join(parts) + "}"
        if op == "buffer.new":
            return self.types.zero(i.dtype)
        if op == "local.slot":
            (a, ta), = ops
            if self.types.is_aggregate(i.dtype):
                return f"kz_copy({self.scalar(a, ta)})"
            return self.scalar(a, ta)
        if op.startswith("call."):
            return self.call(i)
        raise Fail(f"{self.fn.name}: cannot translate {i.line}")

    def args(self, i):
        out = []
        for v, t in i.operands():
            if t == "u64":
                out.extend(self.pair(v))
            elif t == "void":
                continue
            else:
                out.append(self.scalar(v, t))
        return out

    def call(self, i):
        name = i.op[len("call."):]
        if name not in self.signatures:
            raise Fail(f"{self.fn.name}: call to unknown {name}")
        return f"{mangle(name)}({', '.join(self.args(i))})"

    # --- 文 ---

    def emit(self, text):
        self.lines.append("  " * self.depth + text)

    def assign(self, v, text):
        if v in self.slots:
            self.emit(f"{self.reg_name(v)} = {text}")
        else:
            self.emit(f"{self.reg_name(v)} = {text}")

    def statement(self, i):
        op = i.op
        if i.dest:
            if i.dest in self.skip or i.dest in self.inline:
                return
            if op == "phi":
                return
            if i.dtype == "u64":
                self.u64_statement(i)
                return
            if op == "local.slot" and i.dest in self.slots:
                (a, ta), = i.operands()
                self.emit(f"{self.reg_name(i.dest)} = {self.scalar(a, ta)}")
                return
            self.assign(i.dest, self.expr(i))
            return
        ops = i.operands()
        if op == "ref.store":
            (r, rt), (v, vt) = ops
            if self.types.is_aggregate(vt):
                self.emit(f"kz_assign({self.scalar(r, rt)}, {self.scalar(v, vt)})")
            elif vt == "u64":
                raise Fail("u64 ref.store")
            else:
                self.emit(f"{self.lvalue(r)} = {self.scalar(v, vt)}")
        elif id(i) in self.inplace:
            base, bt, path, x, xt = self.inplace[id(i)]
            value = self.scalar(x, xt)
            if self.types.is_aggregate(xt):
                value = f"kz_copy({value})"
            target = self.scalar(base, bt)
            for field in path:
                target = dot(target, field)
            self.emit(f"{target} = {value}")
        elif op.startswith("field.ref.set."):
            field = op.split(".")[-1]
            (r, rt), (v, vt) = ops
            if vt == "u64":
                h, l = self.pair(v)
                self.emit(f"{self.scalar(r, rt)}.{field}_hi, {self.scalar(r, rt)}.{field}_lo = {h}, {l}")
            elif self.types.is_aggregate(vt):
                self.emit(f"{dot(self.scalar(r, rt), field)} = kz_copy({self.scalar(v, vt)})")
            else:
                self.emit(f"{dot(self.scalar(r, rt), field)} = {self.scalar(v, vt)}")
        elif op == "opt.value":
            (a, ta), = ops
            x = self.scalar(a, ta)
            self.emit(f"if {x} ~= false then {dh}, {dl} = {x}[1], {x}[2] else {dh}, {dl} = 0, 0 end")
        elif op.startswith("call."):
            self.emit(self.call(i))
        elif op == "cond_fail":
            if id(i) in self.bounds:
                (a, ta), (n, tn) = self.bounds[id(i)]
                x, y = self.scalar(a, ta), self.scalar(n, tn)
                self.emit(f"if {x} < 0 or {x} >= {y} then kz_fail_bounds({x}, {y}) end")
            else:
                (c, ct) = ops[0]
                kind = i.rest.split(",", 1)[1].strip() if "," in i.rest else "check"
                self.emit(f"if {self.scalar(c, ct)} then kz_fail({lua_string(chr(34) + kind.split('(')[0] + chr(34))}) end")
        elif op == "panic.fail":
            (m, mt), = ops
            self.emit(f"error({self.scalar(m, mt)})")
        elif op == "unreachable":
            self.emit('error("unreachable")')
        elif op in ("jump", "branch", "return"):
            pass
        else:
            raise Fail(f"{self.fn.name}: cannot translate {i.line}")

    def u64_statement(self, i):
        op = i.op
        ops = i.operands()
        dh, dl = self.reg_name(i.dest, 0), self.reg_name(i.dest, 1)
        target = f"{dh}, {dl}"
        if op == "const":
            h, l = split_u64(i.rest.strip())
            self.emit(f"{target} = {h}, {l}")
        elif op.startswith("binary."):
            sym = op[len("binary."):]
            (a, ta), (b, tb) = ops
            ah, al = self.pair(a)
            bh, bl = self.pair(b)
            name = {"+": "add", "-": "sub", "*": "mul", "&": "band", "|": "bor", "^": "bxor",
                    "<<": "shl", ">>": "shr", "/": "div", "%": "rem"}[sym]
            self.emit(f"{target} = kz_u64_{name}({ah}, {al}, {bh}, {bl})")
        elif op == "unary.~":
            (a, _), = ops
            ah, al = self.pair(a)
            self.emit(f"{target} = kz_u64_bnot({ah}, {al})")
        elif op == "int.clz":
            (a, _), = ops
            ah, al = self.pair(a)
            self.emit(f"{target} = kz_u64_clz({ah}, {al})")
        elif op == "int.ctz":
            (a, _), = ops
            ah, al = self.pair(a)
            self.emit(f"{target} = kz_u64_ctz({ah}, {al})")
        elif op == "cast":
            (a, ta), = ops
            if ta == "u64":
                ah, al = self.pair(a)
                self.emit(f"{target} = {ah}, {al}")
            elif ta in ("f64", "f32"):
                self.emit(f"{target} = kz_u64_from_f64({self.scalar(a, ta)})")
            else:
                self.emit(f"{target} = kz_u64_from_i64({self.scalar(a, ta)})")
        elif op == "float.bits":
            (a, ta), = ops
            self.emit(f"{target} = kz_bits({self.scalar(a, ta)})")
        elif op.startswith("field.") and not op.startswith("field.addr"):
            field = op.split(".")[-1]
            (base, bt), = ops
            b = self.scalar(base, bt)
            self.emit(f"{target} = {b}.{field}_hi, {b}.{field}_lo")
        elif op == "opt.value":
            (a, ta), = ops
            x = self.scalar(a, ta)
            self.emit(f"if {x} ~= false then {dh}, {dl} = {x}[1], {x}[2] else {dh}, {dl} = 0, 0 end")
        elif op.startswith("call."):
            self.emit(f"{target} = {self.call(i)}")
        elif op == "ref.load":
            raise Fail("u64 ref.load")
        else:
            raise Fail(f"{self.fn.name}: u64 {i.line}")

    # --- phi の移し替え ---

    def moves(self, frm, to):
        """frm から to へ移る時の phi の代入 (同時に行う)。"""
        dests = []
        srcs = []
        for i in self.blocks[to].instrs:
            if i.op != "phi":
                break
            if i.dest not in self.reg:
                continue
            for pred, v, t in re.findall(r"\[([\w.]+), (%[\w.]+|[-\w.+\"]+): (" + TYPE + r")\]", i.rest):
                if pred == frm:
                    if t == "u64":
                        h, l = self.pair(v)
                        dests += [self.reg_name(i.dest, 0), self.reg_name(i.dest, 1)]
                        srcs += [h, l]
                    else:
                        dests.append(self.reg_name(i.dest))
                        srcs.append(self.scalar(v, t))
        pairs = [(d, s) for d, s in zip(dests, srcs) if d != s]
        if pairs:
            # Luau の多重代入は右辺を全部先に評価するので、そのまま同時の代入になる。
            self.emit(", ".join(d for d, _ in pairs) + " = " + ", ".join(s for _, s in pairs))

    # --- 構造化 ---

    def write(self):
        self.ipdom = self.postdominators()
        self.dom = self.dominators()
        self.loop_headers = set()
        for b in self.fn.blocks:
            for s in self.succ[b.label]:
                if s in self.dom[b.label]:
                    self.loop_headers.add(s)
        params = []
        for v, t in self.fn.params:
            if t == "u64":
                params += [local_name(v) + "_hi", local_name(v) + "_lo"]
            else:
                params.append(local_name(v))
        header = f"{mangle(self.fn.name)} = function({', '.join(params)})"
        self.lines.append(header)
        if self.register_count:
            names = [f"r{k}" for k in range(self.register_count)]
            for k in range(0, len(names), 40):
                self.emit("local " + ", ".join(names[k:k + 40]))
        self.region(self.fn.blocks[0].label, None, None)
        self.lines.append("end")
        return "\n".join(self.lines)

    def loop_body(self, header):
        """自然ループ: 戻りの辺の元から、頭を通らずに逆にたどれるブロック。"""
        body = {header}
        stack = [l for l in self.pred[header] if header in self.dom[l]]
        while stack:
            x = stack.pop()
            if x in body:
                continue
            body.add(x)
            stack.extend(self.pred[x])
        return body

    def reach(self, start):
        seen = set()
        stack = [start]
        while stack:
            x = stack.pop()
            if x in seen:
                continue
            seen.add(x)
            stack.extend(self.succ[x])
        return seen

    def loop_exit(self, header):
        """ループの出口。return で終わるだけの出口 (ループの中にそのまま書く) は数えない。"""
        body = self.loop_body(header)
        exits = {s for l in body for s in self.succ[l] if s not in body}
        # ほかの出口から合流される出口が本当の出口。どこからも合流されないものは、return で終わるかを見る。
        joined = {e for e in exits if any(e in self.reach(o) for o in exits if o != e)}
        candidates = joined or {e for e in exits if not self.returns_only(e, body)}
        if len(candidates) > 1:
            raise Fail(f"{self.fn.name}: loop {header} has exits {sorted(exits)}")
        return next(iter(candidates), None), body

    def returns_only(self, start, body):
        """start から先が、ループに戻らずに必ず return (か止まる) で終わるか。"""
        for x in self.reach(start):
            if x in body:
                return False
        return True

    def region(self, start, stop, loop):
        """start から stop (含まない) までを出す。loop は (header, exit, body) か None。"""
        cur = start
        while cur is not None and cur != stop:
            if cur in self.loop_headers and (loop is None or loop[0] != cur):
                exit_, body = self.loop_exit(cur)
                self.emit("while true do")
                self.depth += 1
                self.block(cur, (cur, exit_, body), stop=None, entering_loop=True)
                self.depth -= 1
                self.emit("end")
                cur = exit_
                continue
            nxt = self.block(cur, loop, stop)
            cur = nxt
        return

    def edge(self, frm, to, loop, stop):
        """frm から to へ移る。続けて出すブロックを返す (None ならここで終わり)。"""
        self.moves(frm, to)
        if loop is not None:
            header, exit_, body = loop
            if to == header:
                self.emit("continue")
                return None
            if to == exit_:
                self.emit("break")
                return None
        if to == stop:
            return None
        return to

    def block(self, label, loop, stop, entering_loop=False):
        b = self.blocks[label]
        for i in b.instrs[:-1]:
            self.statement(i)
        t = b.term
        if t.op == "return":
            ops = t.operands()
            if not ops or ops[0][1] == "void":
                self.emit("return")
            elif ops[0][1] == "u64":
                h, l = self.pair(ops[0][0])
                self.emit(f"return {h}, {l}")
            else:
                self.emit(f"return {self.scalar(*ops[0])}")
            return None
        if t.op in ("unreachable", "panic.fail"):
            self.statement(t)
            return None
        if t.op == "jump":
            to = t.rest.strip()
            nxt = self.edge(label, to, loop, stop)
            if entering_loop and nxt is not None:
                self.region(nxt, None, loop)
                return None
            return nxt
        if t.op == "branch":
            (c, ct), = t.operands()[:1]
            parts = [p.strip() for p in t.rest.split(",")]
            yes, no = parts[-2], parts[-1]
            merge = self.ipdom.get(label)
            if loop is not None and merge is not None and merge not in loop[2]:
                merge = None  # 合流がループの外: 枝の中で break / continue する
            if loop is not None and merge == loop[0]:
                merge = None
            self.emit(f"if {self.scalar(c, ct)} then")
            self.depth += 1
            n = self.edge(label, yes, loop, merge)
            if n is not None:
                self.region(n, merge, loop)
            self.depth -= 1
            self.emit("else")
            self.depth += 1
            n = self.edge(label, no, loop, merge)
            if n is not None:
                self.region(n, merge, loop)
            self.depth -= 1
            self.emit("end")
            if entering_loop:
                if merge is not None:
                    self.region(merge, None, loop)
                return None
            if merge is None or merge == stop:
                return None
            return merge
        raise Fail(f"{self.fn.name}: terminator {t.line}")


# --- 全体 ---------------------------------------------------------------------


def overlay_storage(name):
    return {
        "overlay_page": "kz_overlay_page",
        "Overlay.edit_page": "kz_overlay_page",
        "grow_overlay": "kz_overlay_grow",
        "release_overlay": "kz_overlay_release",
        "scene_page": "kz_scene_page",
        "Scene.edit_page": "kz_scene_page",
        "grow_scene": "kz_scene_grow",
        "release_scene": "kz_scene_release",
    }.get(name.split("::engine::", 1)[1]) if "::engine::" in name else None


def reachable(functions, roots):
    seen = set()
    stack = list(roots)
    while stack:
        name = stack.pop()
        if name in seen:
            continue
        if name not in functions:
            raise Fail(f"unknown function {name}")
        seen.add(name)
        if overlay_storage(name):
            continue
        for b in functions[name].blocks:
            for i in b.instrs:
                if i.op.startswith("call."):
                    stack.append(i.op[len("call."):])
    return [n for n in functions if n in seen]


def parse_texts(source):
    """texts/<言語>.txt (「key=文」の行。# の行と空の行は飛ばす。\\n は改行、\\\\ は \\) を key → 文にする (engine/web/text.js と同じ)。"""
    out = {}
    for line in source.lstrip("\ufeff").split("\n"):
        line = line[:-1] if line.endswith("\r") else line
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, text = line.partition("=")
        out[key] = re.sub(r"\\(n|\\)", lambda m: "\n" if m.group(1) == "n" else "\\", text)
    return out


def luau_string(text):
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r") + '"'


def texts_table(folder):
    """texts/ の言語ごとの表を Luau の表の式にする (Roblox の Text.luau が言語コードで引く)。"""
    lines = ["{"]
    for path in sorted(Path(folder).glob("*.txt")) if folder and Path(folder).is_dir() else []:
        lines.append(f"    [{luau_string(path.stem)}] = {{")
        for key, text in parse_texts(path.read_text(encoding="utf-8")).items():
            lines.append(f"      [{luau_string(key)}] = {luau_string(text)},")
        lines.append("    },")
    lines.append("  }")
    return "\n".join(lines)


def convert(text, roots, exports, texts=None):
    functions = parse(text)
    names = reachable(functions, roots)
    keep = {n: functions[n] for n in names}
    types = Types(keep)
    out = ["--!optimize 2",
           "-- kizu IR から tools/luau/kizu2luau.py が作った。手で直さない。",
           RUNTIME.read_text()]
    out.append("local F = {}")
    for n in names:
        if native := overlay_storage(n):
            out.append(f"{mangle(n)} = {native}")
            continue
        try:
            out.append(FunctionWriter(keep[n], types, keep).write())
        except RecursionError:
            raise Fail(f"{n}: control flow did not settle (unsupported shape)")
    out.append("return {")
    for alias, name in exports:
        out.append(f"  {alias} = {mangle(name)},")
    out.append(f"  text_files = {texts_table(texts)},")
    out.append("}")
    return "\n".join(out) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("ir")
    parser.add_argument("--root", action="append", default=[], help="変換する関数 (export する名前=関数名 も可)")
    parser.add_argument("-o", "--output", required=True)
    parser.add_argument("--texts", help="texts/<言語>.txt のフォルダ (Roblox の言語ごとの文言の表にする)")
    args = parser.parse_args()
    exports = []
    roots = []
    for r in args.root:
        alias, _, name = r.partition("=")
        if not name:
            name = alias
            alias = name.split("::")[-1]
        exports.append((alias, name))
        roots.append(name)
    try:
        lua = convert(Path(args.ir).read_text(), roots, exports, args.texts)
    except Fail as error:
        print(f"kizu2luau: {error}", file=sys.stderr)
        sys.exit(1)
    Path(args.output).write_text(lua)


if __name__ == "__main__":
    main()
