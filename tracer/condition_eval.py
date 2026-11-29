"""
Server-side C++ condition parser and GDB expression evaluator for MemLens.
"""

import re
import gdb

CPP_KEYWORDS = {
    "true", "false", "nullptr", "sizeof", "alignof", "static_cast",
    "dynamic_cast", "const_cast", "reinterpret_cast", "and", "or", "not",
}


def mask_literals(src: str) -> str:
    out = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        if ch in ('"', "'"):
            quote = ch
            out.append(quote)
            i += 1
            while i < n:
                if src[i] == "\\" and i + 1 < n:
                    out.extend((" ", " "))
                    i += 2
                    continue
                if src[i] == quote:
                    out.append(quote)
                    i += 1
                    break
                out.append(" ")
                i += 1
            continue
        if ch == "/" and i + 1 < n and src[i + 1] == "/":
            out.extend(" " * (n - i))
            break
        out.append(ch)
        i += 1
    return "".join(out)


def extract_balanced_paren(line: str, open_idx: int):
    if open_idx < 0 or open_idx >= len(line) or line[open_idx] != "(":
        return None
    masked = mask_literals(line)
    depth = 0
    for i in range(open_idx, len(masked)):
        ch = masked[i]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return line[open_idx + 1 : i], i
    return None


def extract_for_parts(inner: str):
    masked = mask_literals(inner)
    parts = []
    depth = 0
    bdepth = 0
    start = 0
    for i, ch in enumerate(masked):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        elif ch == "[":
            bdepth += 1
        elif ch == "]":
            bdepth -= 1
        elif ch == ";" and depth == 0 and bdepth == 0:
            parts.append(inner[start:i].strip())
            start = i + 1
    parts.append(inner[start:].strip())
    return parts


def has_side_effects(expr: str) -> bool:
    masked = mask_literals(expr)
    if re.search(r"(\+\+|--)", masked):
        return True
    for i, ch in enumerate(masked):
        if ch == "=":
            prev = masked[i - 1] if i > 0 else ""
            nxt = masked[i + 1] if i + 1 < len(masked) else ""
            if nxt == "=" or prev in ("=", "!", "<", ">"):
                continue
            return True
    if re.search(r"\b[A-Za-z_]\w*\s*\(", masked):
        return True
    return False


def split_logical_operands(expr: str):
    trimmed = expr.strip()
    if trimmed.startswith("(") and trimmed.endswith(")"):
        p = extract_balanced_paren(trimmed, 0)
        if p and p[1] == len(trimmed) - 1:
            return split_logical_operands(p[0])

    masked = mask_literals(trimmed)
    for op in ("||", "&&"):
        positions = []
        paren = 0
        bracket = 0
        i = 0
        while i < len(masked) - 1:
            ch = masked[i]
            if ch == "(":
                paren += 1
            elif ch == ")":
                paren -= 1
            elif ch == "[":
                bracket += 1
            elif ch == "]":
                bracket -= 1
            elif paren == 0 and bracket == 0 and masked[i : i + 2] == op:
                positions.append(i)
                i += 2
                continue
            i += 1
        if positions:
            ops = []
            prev = 0
            for pos in positions:
                ops.append(trimmed[prev:pos].strip())
                prev = pos + 2
            ops.append(trimmed[prev:].strip())
            return op, ops
    return None, [trimmed]


def find_block_range(lines, start_line_idx: int, start_col: int):
    open_line = -1
    depth = 0
    for i in range(start_line_idx, len(lines)):
        masked = mask_literals(lines[i])
        col_start = start_col if i == start_line_idx else 0
        for c in range(col_start, len(masked)):
            ch = masked[c]
            if open_line == -1:
                if ch == "{":
                    open_line = i + 1
                    depth = 1
                elif ch == ";":
                    return i + 1, i + 1, False
            else:
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        return open_line, i + 1, True
    return start_line_idx + 1, start_line_idx + 1, False


def find_else_branch(lines, if_close_line: int):
    for idx in (if_close_line - 1, if_close_line):
        if idx < 0 or idx >= len(lines):
            continue
        masked = mask_literals(lines[idx])
        m = re.search(r"\belse\b", masked)
        if not m:
            continue
        after = masked[m.end() :]
        eif = re.match(r"^\s+if\s*\(", after)
        if eif:
            open_p = m.end() + eif.end() - 1
            p = extract_balanced_paren(lines[idx], open_p)
            col = p[1] + 1 if p else open_p + 1
            o, c, hb = find_block_range(lines, idx, col)
            return {"kind": "else-if", "line": idx + 1, "openLine": o, "closeLine": c, "hasBraces": hb}
        o, c, hb = find_block_range(lines, idx, m.end())
        return {"kind": "else", "line": idx + 1, "openLine": o, "closeLine": c, "hasBraces": hb}
    return None


def parse_condition_line(lines, line_num: int):
    if line_num < 1 or line_num > len(lines):
        return None
    raw = lines[line_num - 1]
    masked = mask_literals(raw)

    # do-while closing: } while (cond);
    dw = re.match(r"^\s*\}\s*while\s*\(", masked)
    if dw:
        p = extract_balanced_paren(raw, dw.end() - 1)
        if p and masked[p[1] + 1 :].strip().startswith(";"):
            expr = p[0].strip()
            return {
                "kind": "do-while",
                "line": line_num,
                "sourceText": raw.strip(),
                "expression": expr,
                "hasSideEffects": has_side_effects(expr),
                "openLine": line_num,
                "closeLine": line_num,
                "elseInfo": None,
                "forParts": None,
            }

    # else if / if
    eif = re.match(r"^(?:\s*\}\s*)?\s*else\s+if\s*\(", masked)
    ifm = re.match(r"^\s*if\s*\(", masked) if not eif else None
    cm = eif or ifm
    if cm:
        p = extract_balanced_paren(raw, cm.end() - 1)
        if not p:
            return None
        expr = p[0].strip()
        o, c, hb = find_block_range(lines, line_num - 1, p[1] + 1)
        kind = "else-if" if eif else "if"
        return {
            "kind": kind,
            "line": line_num,
            "sourceText": f"{'else if' if eif else 'if'} ({expr})",
            "expression": expr,
            "hasSideEffects": has_side_effects(expr),
            "openLine": o,
            "closeLine": c,
            "hasBraces": hb,
            "elseInfo": find_else_branch(lines, c),
            "forParts": None,
        }

    # for / while
    lm = re.match(r"^\s*(for|while)\s*\(", masked)
    if lm:
        p = extract_balanced_paren(raw, lm.end() - 1)
        if not p:
            return None
        if masked[p[1] + 1 :].strip().startswith(";"):
            return None
        kw = lm.group(1)
        for_parts = extract_for_parts(p[0]) if kw == "for" else None
        expr = (for_parts[1] if for_parts and len(for_parts) >= 2 else p[0].strip()) or "true"
        o, c, hb = find_block_range(lines, line_num - 1, p[1] + 1)
        return {
            "kind": kw,
            "line": line_num,
            "sourceText": f"{kw} ({expr})",
            "expression": expr,
            "hasSideEffects": has_side_effects(expr),
            "openLine": o,
            "closeLine": c,
            "hasBraces": hb,
            "elseInfo": None,
            "forParts": for_parts,
        }

    # switch
    sm = re.match(r"^\s*switch\s*\(", masked)
    if sm:
        p = extract_balanced_paren(raw, sm.end() - 1)
        if not p:
            return None
        expr = p[0].strip()
        o, c, hb = find_block_range(lines, line_num - 1, p[1] + 1)
        return {
            "kind": "switch",
            "line": line_num,
            "sourceText": f"switch ({expr})",
            "expression": expr,
            "hasSideEffects": has_side_effects(expr),
            "openLine": o,
            "closeLine": c,
            "elseInfo": None,
            "forParts": None,
        }

    # ternary
    q_idx = masked.find("?")
    if q_idx != -1 and masked.find(":", q_idx + 1) != -1:
        eq_idx = masked.find("=")
        start = eq_idx + 1 if eq_idx != -1 and eq_idx < q_idx else 0
        expr = raw[start:q_idx].strip()
        if expr:
            return {
                "kind": "ternary",
                "line": line_num,
                "sourceText": raw.strip(),
                "expression": expr,
                "hasSideEffects": has_side_effects(expr),
                "openLine": line_num,
                "closeLine": line_num,
                "elseInfo": None,
                "forParts": None,
            }

    return None


def format_gdb_value(val) -> str:
    try:
        t = val.type.strip_typedefs()
        if t.code == gdb.TYPE_CODE_BOOL:
            return "true" if int(val) != 0 else "false"
        if t.code == gdb.TYPE_CODE_CHAR or str(t) in ("char", "signed char", "unsigned char"):
            c = int(val) & 0xFF
            if 32 <= c <= 126:
                return f"'{chr(c)}'"
            return str(c)
        if t.code == gdb.TYPE_CODE_PTR:
            addr = int(val)
            return "nullptr" if addr == 0 else hex(addr & 0xFFFFFFFFFFFFFFFF)
        if t.code == gdb.TYPE_CODE_FLT:
            f = float(val)
            s = f"{f:.6g}"
            return s
        if t.code == gdb.TYPE_CODE_INT:
            return str(int(val))
        return str(val)
    except Exception:
        return str(val)


def _eval_with_overrides(expr: str, overrides: dict):
    if expr in overrides:
        return overrides[expr], None
    # Substitute overrides into expression if needed (e.g. `i < 4` when i=4 after loop exit)
    test_expr = expr
    if overrides:
        for k, v in overrides.items():
            test_expr = re.sub(rf"\b{re.escape(k)}\b", str(v), test_expr)
    try:
        val = gdb.parse_and_eval(test_expr)
        addr = None
        try:
            if val.address is not None:
                addr = hex(int(val.address) & 0xFFFFFFFFFFFFFFFF)
        except Exception:
            addr = None
        return format_gdb_value(val), addr
    except Exception:
        return None, None


def _extract_subscripts(expr: str):
    masked = mask_literals(expr)
    refs = []
    for m in re.finditer(r"\b([A-Za-z_]\w*)\s*\[", masked):
        vname = m.group(1)
        ob = m.end() - 1
        depth = 0
        cb = -1
        for i in range(ob, len(masked)):
            if masked[i] == "[":
                depth += 1
            elif masked[i] == "]":
                depth -= 1
                if depth == 0:
                    cb = i
                    break
        if cb != -1:
            refs.append((expr[m.start() : cb + 1], vname, expr[ob + 1 : cb].strip()))
    return refs


def _substitute_and_reduce(expr: str, overrides: dict, read_cells: list, read_vars: set):
    resolved = expr
    for full, vname, idx_expr in _extract_subscripts(expr):
        if re.match(r"^[A-Za-z_]\w*$", idx_expr):
            read_vars.add(idx_expr)
            idx_val, _ = _eval_with_overrides(idx_expr, overrides)
            if idx_val is not None:
                resolved = resolved.replace(full, f"{vname}[{idx_val}]", 1)

    values_text = resolved
    for full, vname, idx_expr in _extract_subscripts(resolved):
        elem_val, elem_addr = _eval_with_overrides(full, overrides)
        idx_val, _ = _eval_with_overrides(idx_expr, overrides)
        if elem_val is not None:
            values_text = values_text.replace(full, elem_val, 1)
            try:
                idx_int = int(idx_val) if idx_val is not None else int(idx_expr)
                read_cells.append({
                    "varName": vname,
                    "index": idx_int,
                    "address": elem_addr or "0x0",
                    "valueText": elem_val,
                })
            except Exception:
                pass

    # Replace remaining standalone identifiers
    masked_vals = mask_literals(values_text)
    idents = []
    for m in re.finditer(r"\b([A-Za-z_]\w*)\b", masked_vals):
        name = m.group(1)
        if name in CPP_KEYWORDS:
            continue
        after = masked_vals[m.end() :].lstrip()
        if after.startswith("[") or after.startswith("("):
            continue
        idents.append((m.start(), m.end(), name))
    for start, end, name in reversed(idents):
        read_vars.add(name)
        v, _ = _eval_with_overrides(name, overrides)
        if v is not None:
            values_text = values_text[:start] + v + values_text[end:]

    # Reduce comparison sides if binary comparison exists at top level
    reduced = values_text
    mc = mask_literals(values_text)
    paren = 0
    bracket = 0
    cmp_op = None
    cmp_idx = -1
    i = 0
    while i < len(mc):
        ch = mc[i]
        if ch == "(":
            paren += 1
        elif ch == ")":
            paren -= 1
        elif ch == "[":
            bracket += 1
        elif ch == "]":
            bracket -= 1
        elif paren == 0 and bracket == 0:
            two = mc[i : i + 2]
            if two in ("==", "!=", "<=", ">="):
                cmp_op = two
                cmp_idx = i
                break
            if ch in ("<", ">") and (i + 1 >= len(mc) or mc[i + 1] != ch):
                cmp_op = ch
                cmp_idx = i
                break
        i += 1

    if cmp_op and cmp_idx != -1:
        lhs = values_text[:cmp_idx].strip()
        rhs = values_text[cmp_idx + len(cmp_op) :].strip()
        lhs_v, _ = _eval_with_overrides(lhs, overrides)
        rhs_v, _ = _eval_with_overrides(rhs, overrides)
        reduced = f"{lhs_v if lhs_v is not None else lhs} {cmp_op} {rhs_v if rhs_v is not None else rhs}"

    return resolved, values_text, reduced


def _eval_bool(expr: str, overrides: dict):
    v, _ = _eval_with_overrides(f"(bool)({expr})", overrides)
    if v == "true":
        return True
    if v == "false":
        return False
    return None


def build_condition_eval(
    lines,
    line_num: int,
    next_line: int,
    same_frame: bool,
    overrides: dict = None,
    iteration: int = None,
):
    overrides = overrides or {}
    parsed = parse_condition_line(lines, line_num)
    if not parsed:
        return None

    kind = parsed["kind"]
    expr = parsed["expression"]

    # Determine actual branch taken from real next_line control flow
    result = False
    taken_start = next_line
    taken_end = next_line
    if same_frame:
        if kind in ("if", "else-if"):
            has_braces = parsed.get("hasBraces", parsed["closeLine"] > parsed["openLine"])
            if has_braces:
                entered_if = (
                    next_line >= parsed["openLine"] and next_line < parsed["closeLine"] and next_line != line_num
                    if parsed["closeLine"] > line_num
                    else next_line == line_num
                )
            else:
                entered_if = (
                    next_line >= parsed["openLine"] and next_line <= parsed["closeLine"] and next_line != line_num
                )
            result = entered_if
            if entered_if:
                taken_start, taken_end = parsed["openLine"], parsed["closeLine"]
            elif parsed["elseInfo"]:
                taken_start = parsed["elseInfo"]["openLine"]
                taken_end = parsed["elseInfo"]["closeLine"]
        elif kind in ("for", "while"):
            entered = next_line > line_num and next_line <= parsed["closeLine"]
            result = entered
            if entered:
                taken_start, taken_end = parsed["openLine"], parsed["closeLine"]
        elif kind == "do-while":
            result = next_line < line_num
        elif kind == "switch":
            result = next_line > line_num and next_line <= parsed["closeLine"]
            taken_start, taken_end = parsed["openLine"], parsed["closeLine"]
        else:
            result = next_line != line_num

    if parsed["hasSideEffects"]:
        return {
            "line": line_num,
            "kind": kind,
            "sourceText": parsed["sourceText"],
            "resolvedText": expr,
            "valuesText": expr,
            "reducedText": expr,
            "parts": [{"text": expr, "valueText": expr, "result": result, "skipped": False}],
            "result": result,
            "takenBranchStartLine": taken_start,
            "takenBranchEndLine": taken_end,
            "readCells": [],
            "readVars": [],
            "iteration": iteration,
            "evaluable": False,
            "note": "has side effects, not re-evaluated",
        }

    read_cells = []
    read_vars = set()
    op, operands = split_logical_operands(expr)
    parts = []
    short_circuited = False

    for idx, operand in enumerate(operands):
        if short_circuited:
            parts.append({
                "text": operand,
                "valueText": operand,
                "skipped": True,
            })
            continue

        res_txt, val_txt, red_txt = _substitute_and_reduce(operand, overrides, read_cells, read_vars)
        op_bool = _eval_bool(operand, overrides)
        if op_bool is None and len(operands) == 1:
            op_bool = result

        parts.append({
            "text": operand,
            "valueText": red_txt if red_txt != val_txt else val_txt,
            "result": op_bool,
            "skipped": False,
        })

        if op == "&&" and op_bool is False:
            short_circuited = True
        elif op == "||" and op_bool is True:
            short_circuited = True

    resolved_all, values_all, reduced_all = _substitute_and_reduce(expr, overrides, [], set())
    if op and len(parts) > 1:
        reduced_all = f" {op} ".join(
            ("skipped" if p.get("skipped") else ("true" if p.get("result") else "false"))
            for p in parts
        )

    switch_case = None
    if kind == "switch" and same_frame:
        case_line = lines[next_line - 1].strip() if 1 <= next_line <= len(lines) else ""
        if case_line.startswith("case ") or case_line.startswith("default"):
            switch_case = case_line.rstrip(":").strip()

    return {
        "line": line_num,
        "kind": kind,
        "sourceText": parsed["sourceText"],
        "resolvedText": resolved_all,
        "valuesText": values_all,
        "reducedText": reduced_all,
        "parts": parts,
        "result": result,
        "takenBranchStartLine": taken_start,
        "takenBranchEndLine": taken_end,
        "readCells": read_cells,
        "readVars": sorted(read_vars),
        "iteration": iteration,
        "evaluable": True,
        "switchMatchedCase": switch_case,
    }
