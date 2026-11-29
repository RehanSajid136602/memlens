import base64
import gdb
import json
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import condition_eval

# Global heap allocation tracker: addr_int -> dict
HEAP_ALLOCS = {}
SEEN_DECLARED = set()
CURRENT_STEP = 0
ARCH_X86_64 = True


def _hex(addr_int):
    if addr_int is None or addr_int == 0:
        return "0x0"
    return hex(addr_int & 0xFFFFFFFFFFFFFFFF)


def _safe_str(val, limit=120):
    try:
        s = str(val)
        if len(s) > limit:
            return s[: limit - 3] + "..."
        return s
    except Exception:
        return "<unreadable>"


def _resolve_type(t):
    try:
        return t.strip_typedefs()
    except Exception:
        return t


class AllocFinishBreakpoint(gdb.FinishBreakpoint):
    def __init__(self, frame, size_bytes, kind_hint="raw"):
        super().__init__(frame, internal=True)
        self.silent = True
        self.size_bytes = size_bytes
        self.kind_hint = kind_hint

    def stop(self):
        try:
            ret = self.return_value
            if ret is None:
                ret = gdb.parse_and_eval("$rax")
            addr = int(ret)
            if addr != 0:
                HEAP_ALLOCS[_hex(addr)] = {
                    "id": _hex(addr),
                    "address": _hex(addr),
                    "size": int(self.size_bytes),
                    "typeName": self.kind_hint,
                    "state": "allocated",
                    "allocStep": CURRENT_STEP,
                    "freeStep": None,
                    "fields": [],
                }
        except Exception:
            pass
        return False


class AllocEntryBreakpoint(gdb.Breakpoint):
    def __init__(self, spec, kind_hint="raw", size_reg="$rdi"):
        super().__init__(spec, gdb.BP_BREAKPOINT, internal=True)
        self.silent = True
        self.kind_hint = kind_hint
        self.size_reg = size_reg

    def stop(self):
        try:
            frame = gdb.newest_frame()
            older = frame.older()
            if older is not None:
                # For malloc/calloc, only track calls originating from user code (main.cpp)
                if self.kind_hint in ("malloc", "calloc"):
                    sal = older.find_sal()
                    fname = os.path.basename(sal.symtab.filename) if (sal and sal.symtab) else ""
                    if fname != "main.cpp":
                        return False
                size_val = int(gdb.parse_and_eval(self.size_reg))
                AllocFinishBreakpoint(frame, size_val, self.kind_hint)
        except Exception:
            pass
        return False


class FreeEntryBreakpoint(gdb.Breakpoint):
    def __init__(self, spec, ptr_reg="$rdi"):
        super().__init__(spec, gdb.BP_BREAKPOINT, internal=True)
        self.silent = True
        self.ptr_reg = ptr_reg

    def stop(self):
        try:
            ptr_val = int(gdb.parse_and_eval(self.ptr_reg))
            if ptr_val != 0:
                h = _hex(ptr_val)
                if h in HEAP_ALLOCS:
                    HEAP_ALLOCS[h]["state"] = "freed"
                    HEAP_ALLOCS[h]["freeStep"] = CURRENT_STEP
        except Exception:
            pass
        return False


def _extract_fields(val, target_type, depth=0):
    fields = []
    if depth > 3:
        return fields
    try:
        t = _resolve_type(target_type)
        for f in t.fields():
            fname = f.name or "<base>"
            if f.is_base_class:
                # Recurse into base class fields
                try:
                    base_val = val.cast(f.type)
                    fields.extend(_extract_fields(base_val, f.type, depth + 1))
                except Exception:
                    pass
                continue
            if not hasattr(f, "bitpos"):
                # Static member
                continue
            try:
                fval = val[f]
                ftype = _resolve_type(f.type)
                faddr = _hex(int(fval.address)) if fval.address is not None else "0x0"
                is_ptr = ftype.code == gdb.TYPE_CODE_PTR
                is_vptr = fname.startswith("_vptr.")
                ptr_target = None
                if is_ptr:
                    try:
                        ptr_target = _hex(int(fval))
                    except Exception:
                        ptr_target = "0x0"
                entry = {
                    "name": fname,
                    "type": str(f.type),
                    "value": ptr_target if is_ptr else _safe_str(fval),
                    "address": faddr,
                    "size": f.type.sizeof,
                    "isPointer": is_ptr,
                    "pointerTarget": ptr_target,
                    "isVptr": is_vptr,
                }
                if ftype.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION) and not is_vptr and depth < 2:
                    entry["children"] = _extract_fields(fval, ftype, depth + 1)
                fields.append(entry)
            except Exception:
                pass
    except Exception:
        pass
    return fields


def _enrich_heap_from_pointer(ptr_val, ptr_type):
    try:
        addr_int = int(ptr_val)
        if addr_int == 0:
            return
        h = _hex(addr_int)
        if h not in HEAP_ALLOCS:
            return
        block = HEAP_ALLOCS[h]
        if block["state"] != "allocated":
            return
        target_type = _resolve_type(ptr_type.target())
        if target_type.code == gdb.TYPE_CODE_VOID:
            return
        block["typeName"] = str(ptr_type.target())
        deref = ptr_val.dereference()
        if target_type.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
            block["fields"] = _extract_fields(deref, target_type, 0)
            block["value"] = ""
        else:
            block["value"] = _safe_str(deref)
    except Exception:
        pass


def _inspect_variable(sym, frame):
    try:
        name = sym.name
        if name.startswith("__"):
            return None
        val = sym.value(frame)
        raw_type = sym.type
        is_ref = raw_type.code == gdb.TYPE_CODE_REF
        eff_val = val.referenced_value() if is_ref else val
        eff_type = _resolve_type(raw_type.target() if is_ref else raw_type)

        addr = "0x0"
        try:
            if eff_val.address is not None:
                addr = _hex(int(eff_val.address))
        except Exception:
            addr = "0x0"

        var_obj = {
            "name": name,
            "type": str(raw_type),
            "value": "",
            "address": addr,
            "size": eff_type.sizeof if hasattr(eff_type, "sizeof") else 0,
            "kind": "primitive",
            "isReference": is_ref,
            "aliasOf": addr if is_ref else None,
            "isPointer": False,
            "pointerTarget": None,
        }

        if is_ref:
            var_obj["kind"] = "reference"

        if eff_type.code == gdb.TYPE_CODE_PTR:
            var_obj["kind"] = "reference" if is_ref else "pointer"
            var_obj["isPointer"] = True
            try:
                ptr_int = int(eff_val)
                pt = _hex(ptr_int)
                var_obj["pointerTarget"] = pt
                var_obj["value"] = "nullptr" if ptr_int == 0 else pt
                if ptr_int != 0:
                    _enrich_heap_from_pointer(eff_val, eff_type)
            except Exception:
                var_obj["value"] = "<unreadable>"
        elif eff_type.code == gdb.TYPE_CODE_ARRAY:
            var_obj["kind"] = "array"
            rng = eff_type.range()
            low, high = rng[0], rng[1]
            count = min(max(0, high - low + 1), 32)
            elem_type = _resolve_type(eff_type.target())
            elements = []
            for i in range(low, low + count):
                try:
                    ev = eff_val[i]
                    eaddr = _hex(int(ev.address)) if ev.address is not None else "0x0"
                    e_is_ptr = elem_type.code == gdb.TYPE_CODE_PTR
                    e_pt = _hex(int(ev)) if e_is_ptr else None
                    if e_is_ptr and e_pt and e_pt != "0x0":
                        _enrich_heap_from_pointer(ev, elem_type)
                    elements.append({
                        "index": i,
                        "address": eaddr,
                        "value": (e_pt if e_is_ptr else _safe_str(ev)),
                        "isPointer": e_is_ptr,
                        "pointerTarget": e_pt,
                    })
                except Exception:
                    pass
            var_obj["elements"] = elements
            var_obj["value"] = f"[{count} items]"
        elif eff_type.code in (gdb.TYPE_CODE_STRUCT, gdb.TYPE_CODE_UNION):
            var_obj["kind"] = "reference" if is_ref else "struct"
            fields = _extract_fields(eff_val, eff_type, 0)
            var_obj["fields"] = fields
            var_obj["value"] = str(eff_type)
            # Also enrich any heap pointers inside struct fields
            for f in eff_type.fields():
                if not hasattr(f, "bitpos") or f.is_base_class:
                    continue
                try:
                    ft = _resolve_type(f.type)
                    if ft.code == gdb.TYPE_CODE_PTR:
                        _enrich_heap_from_pointer(eff_val[f], ft)
                except Exception:
                    pass
        else:
            var_obj["value"] = _safe_str(eff_val)

        return var_obj
    except Exception as e:
        return {
            "name": getattr(sym, "name", "?"),
            "type": "?",
            "value": f"<err: {e}>",
            "address": "0x0",
            "size": 0,
            "kind": "primitive",
        }


def install_heap_hooks():
    for spec, hint in [
        ("malloc", "malloc"),
        ("calloc", "calloc"),
        ("_Znwm", "new"),
        ("_Znam", "new[]"),
    ]:
        try:
            AllocEntryBreakpoint(spec, hint, "$rdi")
        except Exception:
            pass
    for spec in ["free", "_ZdlPv", "_ZdlPvm", "_ZdaPv", "_ZdaPvm"]:
        try:
            FreeEntryBreakpoint(spec, "$rdi")
        except Exception:
            pass


def take_snapshot(step_num, source_basename="main.cpp"):
    global CURRENT_STEP
    CURRENT_STEP = step_num

    # Threads
    threads = []
    active_tid = "1"
    try:
        cur_thread = gdb.selected_thread()
        if cur_thread is not None:
            active_tid = str(cur_thread.num)
        for inf in gdb.inferiors():
            for th in inf.threads():
                threads.append({
                    "id": str(th.num),
                    "targetId": str(th.ptid),
                    "state": "stopped" if th.is_stopped() else ("exited" if th.is_exited() else "running"),
                    "current": cur_thread is not None and th.num == cur_thread.num,
                })
    except Exception:
        pass

    # Frames
    frames = []
    try:
        frame = gdb.newest_frame()
        level = 0
        while frame is not None and level < 24:
            sal = frame.find_sal()
            fname = sal.symtab.filename if (sal and sal.symtab) else ""
            if os.path.basename(fname) == source_basename:
                func_name = frame.name() or "unknown"
                line = sal.line if sal else 0
                ret_addr = "0x0"
                try:
                    older = frame.older()
                    if older is not None:
                        ret_addr = _hex(older.pc())
                    else:
                        ret_addr = _hex(frame.pc())
                except Exception:
                    pass

                # Variables in current block + lexical parent blocks in function
                variables = []
                seen_names = set()
                try:
                    frame_key = (func_name, _hex(frame.read_register("rbp")) if hasattr(frame, "read_register") else level)
                except Exception:
                    frame_key = (func_name, level)
                try:
                    blk = frame.block()
                    while blk is not None:
                        for sym in blk:
                            if (sym.is_variable or sym.is_argument) and sym.name not in seen_names:
                                seen_names.add(sym.name)
                                # Hide uninitialized local variables before their declaration line executes
                                if level == 0 and sym.is_variable and not sym.is_argument:
                                    sline = getattr(sym, "line", 0) or 0
                                    if sline > line:
                                        continue
                                    if sline == line and (frame_key, sym.name) not in SEEN_DECLARED:
                                        continue
                                    if sline > 0 and sline < line:
                                        SEEN_DECLARED.add((frame_key, sym.name))
                                v = _inspect_variable(sym, frame)
                                if v is not None:
                                    variables.append(v)
                        if blk.function is not None:
                            break
                        blk = blk.superblock
                except Exception:
                    pass

                frames.append({
                    "level": level,
                    "function": func_name,
                    "file": source_basename,
                    "line": line,
                    "returnAddress": ret_addr,
                    "variables": variables,
                })
            frame = frame.older()
            level += 1
    except Exception:
        pass

    # Also traverse heap pointers transitively (e.g. linked list head -> next -> next)
    # so multi-hop heap nodes get enriched even if no stack pointer directly points to them
    for _ in range(4):
        changed = False
        for haddr, hblock in list(HEAP_ALLOCS.items()):
            if hblock["state"] != "allocated" or not hblock.get("typeName"):
                continue
            tname = hblock["typeName"]
            if tname in ("raw", "malloc", "calloc", "new", "new[]"):
                continue
            for f in hblock.get("fields", []):
                if f.get("isPointer") and f.get("pointerTarget") and f["pointerTarget"] != "0x0":
                    tgt = f["pointerTarget"]
                    if tgt in HEAP_ALLOCS and HEAP_ALLOCS[tgt]["state"] == "allocated" and not HEAP_ALLOCS[tgt].get("fields"):
                        try:
                            ptype_str = f["type"]
                            expr = f"({ptype_str}){tgt}"
                            pval = gdb.parse_and_eval(expr)
                            _enrich_heap_from_pointer(pval, _resolve_type(pval.type))
                            changed = True
                        except Exception:
                            pass
        if not changed:
            break

    heap_list = sorted(HEAP_ALLOCS.values(), key=lambda b: (b["allocStep"], b["address"]))
    payload = {
        "step": step_num,
        "line": frames[0]["line"] if frames else 0,
        "function": frames[0]["function"] if frames else "",
        "activeThreadId": active_tid,
        "threads": threads,
        "frames": frames,
        "heap": heap_list,
    }
    print("MEMLENS_SNAP:" + json.dumps(payload), flush=True)


def eval_condition(lines_b64, line_num, next_line, same_frame, overrides_b64="", iteration=None):
    try:
        lines = json.loads(base64.b64decode(lines_b64).decode("utf-8"))
        overrides = json.loads(base64.b64decode(overrides_b64).decode("utf-8")) if overrides_b64 else {}
        cond = condition_eval.build_condition_eval(
            lines,
            int(line_num),
            int(next_line),
            bool(same_frame),
            overrides=overrides,
            iteration=iteration,
        )
        print("MEMLENS_COND:" + json.dumps(cond), flush=True)
    except Exception:
        print("MEMLENS_COND:null", flush=True)


print("MEMLENS_INSPECTOR_LOADED", flush=True)
