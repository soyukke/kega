#!/usr/bin/env python3
"""kizu2luau.py が ?T (opt.some / opt.null / opt.has / opt.value) と constrained scalar (std::rand::Bound)、
配列のバイト列 (as_bytes とその切り出し) を native と同じ結果へ変換できるかを確かめる。
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]

KIZU_SOURCE = """import std::math;
import std::mem;
import std::rand;

struct Row {
    cells: [4]i64,
}

fn read_cells(cells: [4]i64, index: i64) -> i64 {
    return math::max<i64>(cells[index], 0);
}

fn read_row(row: Row, index: i64) -> i64 {
    return read_cells(row.cells, index);
}

fn probe_borrow(var row: Row, var cells: [4]i64) -> i64 {
    row.cells[2] = 7;
    cells[1] = 9;
    let before = read_row(row, 2) + read_cells(cells, 1);
    row.cells[2] = 11;
    return before * 100 + read_row(row, 2);
}

pub fn probe_opt_i64(flag: bool, x: i64) -> i64 {
    var v: ?i64 = null;
    if flag {
        v = x;
    }
    if v |n| {
        return n * 3 + 1;
    }
    return -7;
}

pub fn probe_opt_bool(has: bool, b: bool) -> i64 {
    var v: ?bool = null;
    if has {
        v = b;
    }
    if v |x| {
        if x {
            return 2;
        }
        return 1;
    }
    return 0;
}

pub fn probe_opt_u64(has: bool, hi: i64, lo: i64) -> i64 {
    var v: ?u64 = null;
    if has {
        v = (cast<u64>(hi) << 32) | cast<u64>(lo);
    }
    if v |x| {
        return cast<i64>((x >> 32) + (x & 65535));
    }
    return -1;
}

pub fn probe_bound(seed: i64, limit: i64) -> i64 {
    var rng = rand::new(seed);
    var total = 0;
    for 0..5 |i| {
        if rand::Bound::try_from(limit + i) |b| {
            total = total * 31 + rng.below(b);
        } else {
            total = total * 31 + 17;
        }
    }
    return total;
}

struct Label {
    bytes: [5000]u8,
    length: i64,
}

fn label_text(label: Label) -> []u8 {
    let bytes = label.bytes.as_bytes();
    return bytes[0..label.length];
}

fn sum_bytes(bytes: []u8) -> i64 {
    var total = mem::len(bytes);
    for 0..mem::len(bytes) |k| {
        total = (total * 31 + cast<i64>(bytes[k])) % 1000003;
    }
    return total;
}

pub fn probe_bytes(n: i64) -> i64 {
    var label = Label { bytes: [5000]u8{}, length: n };
    for 0..n |k| {
        label.bytes[k] = cast<u8>((k * 7 + 3) % 256);
    }
    let before = sum_bytes(label_text(label));
    label.bytes[2] = 99;
    let whole = label.bytes.as_bytes();
    return before * 7 + sum_bytes(label_text(label)) + sum_bytes(whole[1..n]) + mem::len(whole);
}

pub fn probe_all() -> i64 {
    let m = 1000000007;
    var row = Row { cells: [4]i64{} };
    var cells = [4]i64{};
    var h = probe_borrow(var row, var cells);
    h = (h * 131 + probe_opt_i64(true, 12)) % m;
    h = (h * 131 + probe_opt_i64(false, 12)) % m;
    h = (h * 131 + probe_opt_bool(true, false)) % m;
    h = (h * 131 + probe_opt_bool(true, true)) % m;
    h = (h * 131 + probe_opt_bool(false, false)) % m;
    h = (h * 131 + probe_opt_u64(true, 5, 123)) % m;
    h = (h * 131 + probe_opt_u64(false, 5, 123)) % m;
    h = (h * 131 + probe_bound(42, -1)) % m;
    h = (h * 131 + probe_bound(99, 7)) % m;
    h = (h * 131 + probe_bytes(12)) % m;
    h = (h * 131 + probe_bytes(4999)) % m;
    return h;
}

pub fn main() -> void {
    print(probe_all());
}
"""


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "kizu"


def main():
    kizu = find_kizu()
    luau = shutil.which("luau")
    if not luau:
        raise SystemExit("luau CLI が見つからない")
    with tempfile.TemporaryDirectory(prefix="kega-luau-opt-") as tmp:
        work = Path(tmp).resolve()
        pkg = work / "pkg"
        src = pkg / "src"
        src.mkdir(parents=True)
        (pkg / "kizu.toml").write_text('[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n')
        (src / "main.kizu").write_text(KIZU_SOURCE)

        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "-o", str(exe), str(pkg)], check=True)
        native_out = subprocess.run([str(exe)], check=True, capture_output=True, text=True).stdout.strip()

        ir_path = work / "probe.ir"
        ir_text = subprocess.run([kizu, "ir", str(pkg)], check=True, capture_output=True, text=True).stdout
        ir_path.write_text(ir_text)

        luau_mod = work / "probe.luau"
        subprocess.run(
            [
                sys.executable,
                str(ROOT / "tools/luau/kizu2luau.py"),
                str(ir_path),
                "-o",
                str(luau_mod),
                "--root",
                "probe::probe_all",
            ],
            check=True,
        )
        runner = work / "run.luau"
        runner.write_text('local M = require("./probe")\nprint(M.probe_all())\n')
        luau_out = subprocess.run([luau, str(runner)], check=True, capture_output=True, text=True).stdout.strip()

        if native_out != luau_out:
            raise SystemExit(f"native ({native_out}) != luau ({luau_out})")
        print(f"luau_optional: ok ({native_out})")


if __name__ == "__main__":
    main()
