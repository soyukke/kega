import ast
from pathlib import Path

POOL_PARAM = {
    "ThreadPoolExecutor": "max_workers",
    "ProcessPoolExecutor": "max_workers",
    "Pool": "processes",
}
CPU_COUNT_FUNCS = {
    ("os", "cpu_count"),
    ("os", "process_cpu_count"),
    ("multiprocessing", "cpu_count"),
}


def _imported_cpu_count_names(tree: ast.AST) -> tuple[set[str], dict[str, str]]:
    direct = set()
    modules = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                modules[alias.asname or alias.name] = alias.name
        elif isinstance(node, ast.ImportFrom) and node.module in ("os", "multiprocessing"):
            for alias in node.names:
                if (node.module, alias.name) in CPU_COUNT_FUNCS:
                    direct.add(alias.asname or alias.name)
    return direct, modules


def _call_name(func: ast.AST) -> str | None:
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        return func.attr
    return None


def _is_cpu_count_call(node: ast.Call, direct: set[str], modules: dict[str, str]) -> bool:
    func = node.func
    if isinstance(func, ast.Name) and func.id in direct:
        return True
    if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name):
        mod = modules.get(func.value.id, func.value.id)
        if (mod, func.attr) in CPU_COUNT_FUNCS:
            return True
    return False


def _int_value(node: ast.AST) -> tuple[bool, int | None]:
    if isinstance(node, ast.Constant):
        if node.value is None:
            return True, None
        if isinstance(node.value, int) and not isinstance(node.value, bool):
            return True, node.value
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        if isinstance(node.operand, ast.Constant) and isinstance(node.operand.value, int) and not isinstance(node.operand.value, bool):
            return True, -node.operand.value
    return False, None


def check_source(text: str, max_workers: int = 4) -> list[tuple[int, str]]:
    try:
        tree = ast.parse(text)
    except SyntaxError as err:
        return [(err.lineno or 1, f"syntax error: {err.msg}")]

    direct_cpu, modules = _imported_cpu_count_names(tree)
    findings: list[tuple[int, str]] = []

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        if _is_cpu_count_call(node, direct_cpu, modules):
            findings.append((node.lineno, "cpu_count() の直呼びを禁止"))
            continue
        name = _call_name(node.func)
        param = POOL_PARAM.get(name)
        if param is None:
            continue
        arg_node = None
        for kw in node.keywords:
            if kw.arg == param:
                arg_node = kw.value
                break
        if arg_node is None and node.args:
            arg_node = node.args[0]
        if arg_node is None:
            findings.append((node.lineno, f"{name} に {param} が未指定"))
            continue
        is_const, val = _int_value(arg_node)
        if is_const:
            if val is None:
                findings.append((node.lineno, f"{name} の {param}=None を禁止"))
            elif val < 1 or val > max_workers:
                findings.append((node.lineno, f"{name} の {param}={val} が上限 {max_workers} を超過"))

    findings.sort()
    return findings


def check_files(paths: list[Path], max_workers: int = 4) -> list[tuple[Path, int, str]]:
    results: list[tuple[Path, int, str]] = []
    for path in paths:
        for line, reason in check_source(path.read_text(encoding="utf-8"), max_workers=max_workers):
            results.append((path, line, reason))
    return results
