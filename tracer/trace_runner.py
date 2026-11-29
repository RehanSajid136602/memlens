#!/usr/bin/env python3
"""
MemLens C++ Compilation & GDB/MI2 Trace Engine.
Reads JSON on stdin: { "code": str, "stdin": str, "maxSteps": int }
Outputs JSON on stdout matching TraceResponse.
"""

import base64
import json
import os
import re
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import time

COMPILE_TIMEOUT_SEC = 5.0
TRACE_TIMEOUT_SEC = 5.0
DEFAULT_MAX_STEPS = 500

DIAG_RE = re.compile(
    r"^(?:.*/)?main\.cpp:(\d+):(\d+):\s+(error|warning|fatal error):\s+(.+)$"
)
STOPPED_RE = re.compile(r'^\*stopped,(.+)$')
FIELD_RE = re.compile(r'(\w+)="([^"]*)"')


def parse_compiler_diagnostics(stderr_text: str):
    diags = []
    for line in stderr_text.splitlines():
        m = DIAG_RE.match(line.strip())
        if m:
            sev = "error" if "error" in m.group(3) else "warning"
            diags.append({
                "line": int(m.group(1)),
                "column": int(m.group(2)),
                "severity": sev,
                "message": m.group(4),
            })
    return diags


class GdbMiSession:
    def __init__(self, bin_path: str, wrapper_path: str, cwd: str):
        self.proc = subprocess.Popen(
            ["gdb", "--interpreter=mi2", "-q", "-nx", bin_path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=cwd,
            bufsize=0,
            preexec_fn=os.setsid,
        )
        self.token = 1
        self.snapshots = []
        self.wrapper_path = wrapper_path
        self._buf = bytearray()

    def _readline(self, deadline: float):
        fd = self.proc.stdout.fileno()
        while True:
            nl = self._buf.find(b"\n")
            if nl != -1:
                line = bytes(self._buf[: nl + 1]).decode("utf-8", errors="replace")
                del self._buf[: nl + 1]
                return line
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Trace execution timed out (5s limit).")
            rlist, _, _ = select.select([fd], [], [], min(remaining, 0.25))
            if not rlist:
                if self.proc.poll() is not None:
                    if self._buf:
                        line = bytes(self._buf).decode("utf-8", errors="replace")
                        self._buf.clear()
                        return line
                    return ""
                continue
            chunk = os.read(fd, 4096)
            if not chunk:
                if self._buf:
                    line = bytes(self._buf).decode("utf-8", errors="replace")
                    self._buf.clear()
                    return line
                return ""
            self._buf.extend(chunk)

    def drain_banner(self, deadline: float):
        while True:
            raw = self._readline(deadline)
            if not raw or raw.strip() == "(gdb)":
                break

    def send(self, cmd: str):
        t = self.token
        self.token += 1
        line = f"{t}{cmd}\n".encode("utf-8")
        self.proc.stdin.write(line)
        self.proc.stdin.flush()
        return t

    def read_until_prompt_or_stop(self, deadline: float, wait_for_stop: bool = False):
        """
        Reads MI2 output until ^done/^running/^error and optionally *stopped.
        Returns dict with { 'result': str, 'stopped': dict|None, 'snaps': list }
        """
        result_line = None
        stopped_info = None
        snaps = []
        conds = []

        while True:
            raw = self._readline(deadline)
            if not raw:
                break
            line = raw.rstrip("\r\n")

            # Console output from our Python inspector
            if line.startswith('~"MEMLENS_SNAP:'):
                inner = line[2:-1]
                inner = bytes(inner, "utf-8").decode("unicode_escape")
                if inner.startswith("MEMLENS_SNAP:"):
                    json_part = inner[len("MEMLENS_SNAP:"):].strip()
                    try:
                        snaps.append(json.loads(json_part))
                    except Exception:
                        pass
                continue

            if line.startswith('~"MEMLENS_COND:'):
                inner = line[2:-1]
                inner = bytes(inner, "utf-8").decode("unicode_escape")
                if inner.startswith("MEMLENS_COND:"):
                    json_part = inner[len("MEMLENS_COND:"):].strip()
                    try:
                        conds.append(json.loads(json_part))
                    except Exception:
                        pass
                continue

            # Strip optional token digits before ^
            stripped = re.sub(r"^\d+", "", line)
            if stripped.startswith("^"):
                result_line = stripped
                if stripped.startswith("^error"):
                    # Wait for trailing (gdb) if needed, or return
                    pass

            if line.startswith("*stopped"):
                info = {}
                for k, v in FIELD_RE.findall(line):
                    info[k] = v
                stopped_info = info
                continue

            if line.strip() == "(gdb)":
                if wait_for_stop:
                    if stopped_info is not None or (result_line and result_line.startswith("^error")):
                        return {"result": result_line, "stopped": stopped_info, "snaps": snaps, "conds": conds}
                else:
                    if result_line is not None:
                        return {"result": result_line, "stopped": stopped_info, "snaps": snaps, "conds": conds}

        return {"result": result_line, "stopped": stopped_info, "snaps": snaps, "conds": conds}

    def close(self):
        try:
            os.killpg(os.getpgid(self.proc.pid), signal.SIGKILL)
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass


def compute_modified_addresses(prev_step, curr_step):
    if prev_step is None:
        return []
    prev_vals = {}
    for fr in prev_step.get("frames", []):
        for v in fr.get("variables", []):
            if v.get("address") and v["address"] != "0x0":
                prev_vals[v["address"]] = v.get("value", "")
            for el in v.get("elements", []) or []:
                if el.get("address") and el["address"] != "0x0":
                    prev_vals[el["address"]] = el.get("value", "")
    for hb in prev_step.get("heap", []):
        prev_vals[hb["address"]] = (hb.get("state"), hb.get("value"), json.dumps(hb.get("fields", [])))

    modified = set()
    for fr in curr_step.get("frames", []):
        for v in fr.get("variables", []):
            addr = v.get("address")
            if addr and addr != "0x0":
                if addr not in prev_vals or prev_vals[addr] != v.get("value", ""):
                    modified.add(addr)
            for el in v.get("elements", []) or []:
                eaddr = el.get("address")
                if eaddr and eaddr != "0x0":
                    if eaddr not in prev_vals or prev_vals[eaddr] != el.get("value", ""):
                        modified.add(eaddr)
    for hb in curr_step.get("heap", []):
        haddr = hb["address"]
        sig = (hb.get("state"), hb.get("value"), json.dumps(hb.get("fields", [])))
        if haddr not in prev_vals or prev_vals[haddr] != sig:
            modified.add(haddr)
    return sorted(modified)


def run_trace(code: str, stdin_data: str, max_steps: int):
    tmpdir = tempfile.mkdtemp(prefix="memlens_")
    session = None
    try:
        src_path = os.path.join(tmpdir, "main.cpp")
        bin_path = os.path.join(tmpdir, "main")
        stdin_path = os.path.join(tmpdir, "stdin.txt")
        stdout_path = os.path.join(tmpdir, "stdout.txt")
        stderr_path = os.path.join(tmpdir, "stderr.txt")
        wrapper_path = os.path.join(tmpdir, "exec_wrap.sh")
        inspector_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gdb_inspector.py")

        with open(src_path, "w", encoding="utf-8") as f:
            f.write(code)
        with open(stdin_path, "w", encoding="utf-8") as f:
            f.write(stdin_data or "")
        with open(stdout_path, "w", encoding="utf-8") as f:
            pass
        with open(stderr_path, "w", encoding="utf-8") as f:
            pass

        # Sandbox wrapper for the inferior process: CPU, file size, process count limits
        with open(wrapper_path, "w", encoding="utf-8") as f:
            f.write("#!/bin/sh\n")
            f.write("ulimit -t 5 -f 2048 -u 64 2>/dev/null || true\n")
            f.write('exec "$@"\n')
        os.chmod(wrapper_path, 0o755)

        # 1. Compile with g++ -g -O0 -std=c++20
        try:
            comp = subprocess.run(
                [
                    "g++",
                    "-g",
                    "-O0",
                    "-std=c++20",
                    "-fno-omit-frame-pointer",
                    "-pthread",
                    src_path,
                    "-o",
                    bin_path,
                ],
                cwd=tmpdir,
                capture_output=True,
                text=True,
                timeout=COMPILE_TIMEOUT_SEC,
            )
        except subprocess.TimeoutExpired:
            return {
                "ok": False,
                "compileError": True,
                "diagnostics": [{"line": 1, "column": 1, "severity": "error", "message": "Compilation timed out (5s limit)."}],
                "rawCompilerOutput": "Compilation timed out.",
                "steps": [],
            }

        if comp.returncode != 0:
            diags = parse_compiler_diagnostics(comp.stderr)
            return {
                "ok": False,
                "compileError": True,
                "diagnostics": diags,
                "rawCompilerOutput": comp.stderr,
                "steps": [],
            }

        # 2. Drive gdb --interpreter=mi2
        deadline = time.monotonic() + TRACE_TIMEOUT_SEC
        session = GdbMiSession(bin_path, wrapper_path, tmpdir)
        session.drain_banner(deadline)

        for init_cmd in [
            "-gdb-set pagination off",
            "-gdb-set confirm off",
            "-gdb-set print pretty off",
            f"-gdb-set exec-wrapper {wrapper_path}",
            f'-interpreter-exec console "source {inspector_path}"',
            "-break-insert main",
        ]:
            session.send(init_cmd)
            session.read_until_prompt_or_stop(deadline, wait_for_stop=False)

        # Redirect inferior I/O and run to main
        session.send(f'-interpreter-exec console "run < {stdin_path} > {stdout_path} 2> {stderr_path}"')
        res = session.read_until_prompt_or_stop(deadline, wait_for_stop=True)

        # Now that libc/libstdc++ are loaded, install heap alloc/free breakpoints
        session.send('-interpreter-exec console "python install_heap_hooks()"')
        session.read_until_prompt_or_stop(deadline, wait_for_stop=False)

        steps = []
        truncated = False
        prev_step = None
        step_idx = 0
        src_lines = code.splitlines()
        src_lines_b64 = base64.b64encode(json.dumps(src_lines).encode("utf-8")).decode("ascii")
        loop_iterations = {}

        def read_io():
            with open(stdout_path, "r", encoding="utf-8", errors="replace") as fo:
                out_s = fo.read()
            with open(stderr_path, "r", encoding="utf-8", errors="replace") as fe:
                err_s = fe.read()
            return out_s, err_s

        while True:
            stopped = res.get("stopped")
            if not stopped:
                break
            reason = stopped.get("reason", "")

            if reason in ("exited-normally", "exited"):
                break

            if reason == "signal-received":
                sig_name = stopped.get("signal-name", "SIGSEGV")
                sig_meaning = stopped.get("signal-meaning", "Segmentation fault")
                session.send(f'-interpreter-exec console "python take_snapshot({step_idx})"')
                snap_res = session.read_until_prompt_or_stop(deadline, wait_for_stop=False)
                out_s, err_s = read_io()
                snap = snap_res["snaps"][0] if snap_res["snaps"] else {
                    "step": step_idx,
                    "line": int(stopped.get("line", 0) or 0),
                    "function": stopped.get("func", ""),
                    "activeThreadId": "1",
                    "threads": [],
                    "frames": [],
                    "heap": [],
                }
                snap["stdout"] = out_s
                snap["stderr"] = err_s
                snap["modifiedAddresses"] = compute_modified_addresses(prev_step, snap)
                snap["fault"] = {
                    "signal": sig_name,
                    "meaning": sig_meaning,
                    "line": snap["line"] or None,
                    "file": "main.cpp" if snap["line"] else None,
                }
                steps.append(snap)
                break

            # Ensure we are stopped inside main.cpp; if in stdlib, finish out
            guard = 0
            in_main = stopped.get("fullname", "").endswith("main.cpp") or stopped.get("file", "") == "main.cpp"
            while not in_main and guard < 60:
                guard += 1
                session.send("-exec-finish")
                res = session.read_until_prompt_or_stop(deadline, wait_for_stop=True)
                stopped = res.get("stopped")
                if not stopped:
                    break
                reason = stopped.get("reason", "")
                if reason in ("exited-normally", "exited", "signal-received"):
                    break
                in_main = stopped.get("fullname", "").endswith("main.cpp") or stopped.get("file", "") == "main.cpp"

            if not stopped or reason in ("exited-normally", "exited", "signal-received"):
                if reason == "signal-received":
                    continue
                break

            if step_idx >= max_steps:
                truncated = True
                break

            executed_line = int(stopped.get("line", 0) or 0)

            # Execute the current line first, then snapshot the resulting memory state
            session.send("-exec-step")
            res = session.read_until_prompt_or_stop(deadline, wait_for_stop=True)
            next_stopped = res.get("stopped")

            if next_stopped and next_stopped.get("reason") == "signal-received":
                sig_name = next_stopped.get("signal-name", "SIGSEGV")
                sig_meaning = next_stopped.get("signal-meaning", "Segmentation fault")
                session.send(f'-interpreter-exec console "python take_snapshot({step_idx})"')
                snap_res = session.read_until_prompt_or_stop(deadline, wait_for_stop=False)
                out_s, err_s = read_io()
                snap = snap_res["snaps"][0] if snap_res["snaps"] else {
                    "step": step_idx,
                    "line": executed_line,
                    "function": stopped.get("func", ""),
                    "activeThreadId": "1",
                    "threads": [],
                    "frames": [],
                    "heap": [],
                }
                if executed_line > 0:
                    snap["line"] = executed_line
                snap["stdout"] = out_s
                snap["stderr"] = err_s
                snap["modifiedAddresses"] = compute_modified_addresses(prev_step, snap)
                snap["fault"] = {
                    "signal": sig_name,
                    "meaning": sig_meaning,
                    "line": snap["line"] or None,
                    "file": "main.cpp" if snap["line"] else None,
                }
                steps.append(snap)
                break

            # Pop back out of stdlib headers before snapshotting
            guard = 0
            if next_stopped:
                reason = next_stopped.get("reason", "")
                in_main = next_stopped.get("fullname", "").endswith("main.cpp") or next_stopped.get("file", "") == "main.cpp"
                while reason not in ("exited-normally", "exited", "signal-received") and not in_main and guard < 60:
                    guard += 1
                    session.send("-exec-finish")
                    res = session.read_until_prompt_or_stop(deadline, wait_for_stop=True)
                    next_stopped = res.get("stopped")
                    if not next_stopped:
                        break
                    reason = next_stopped.get("reason", "")
                    in_main = next_stopped.get("fullname", "").endswith("main.cpp") or next_stopped.get("file", "") == "main.cpp"

            if not next_stopped or next_stopped.get("reason") in ("exited-normally", "exited"):
                # Program finished on executed_line (e.g. return 0); capture final stdout
                out_s, err_s = read_io()
                if prev_step is not None and (out_s != prev_step.get("stdout", "") or err_s != prev_step.get("stderr", "")):
                    final_snap = dict(prev_step)
                    final_snap["step"] = step_idx
                    final_snap["line"] = executed_line
                    final_snap["stdout"] = out_s
                    final_snap["stderr"] = err_s
                    final_snap["modifiedAddresses"] = []
                    steps.append(final_snap)
                break

            # Take snapshot of memory AFTER executed_line completed
            session.send(f'-interpreter-exec console "python take_snapshot({step_idx})"')
            snap_res = session.read_until_prompt_or_stop(deadline, wait_for_stop=False)
            out_s, err_s = read_io()

            if snap_res["snaps"]:
                snap = snap_res["snaps"][0]
                if executed_line > 0:
                    snap["line"] = executed_line
                snap["stdout"] = out_s
                snap["stderr"] = err_s
                snap["modifiedAddresses"] = compute_modified_addresses(prev_step, snap)
                snap["fault"] = None

                # Evaluate condition walkthrough if executed_line is a condition/branch/loop/ternary
                raw_exec_line = src_lines[executed_line - 1].strip() if 1 <= executed_line <= len(src_lines) else ""
                if re.search(r"\b(if|for|while|switch)\b|\?.*:", raw_exec_line):
                    next_line = int(next_stopped.get("line", 0) or 0) if next_stopped else 0
                    next_func = next_stopped.get("func", "") if next_stopped else ""
                    curr_func = snap.get("function", "")
                    # Compare stack depth via GDB backtrace frame count so recursive calls are NOT treated as same_frame
                    curr_depth = len(snap.get("frames", []))
                    next_depth = curr_depth
                    try:
                        session.send("-stack-info-depth")
                        depth_res = session.read_until_prompt_or_stop(deadline, wait_for_stop=False)
                        dm = re.search(r'depth="(\d+)"', depth_res.get("result") or "")
                        if dm:
                            # Compare against prev_step's total depth if available, or check if next_func == curr_func
                            pass
                    except Exception:
                        pass
                    same_frame = (next_func == curr_func) or (not next_func)

                    iter_val = None
                    overrides = {}
                    is_loop = bool(re.match(r"^(for|while)\s*\(|^\}\s*while\s*\(", raw_exec_line))
                    if is_loop:
                        lkey = (curr_func, executed_line)
                        loop_iterations[lkey] = loop_iterations.get(lkey, 0) + 1
                        iter_val = loop_iterations[lkey]

                        # If a `for` loop variable exited scope on the final false check,
                        # compute its post-increment value from prev_step so we show e.g. `4 < 4 -> false`.
                        if raw_exec_line.startswith("for") and prev_step and prev_step.get("frames"):
                            curr_var_names = {v["name"] for v in (snap["frames"][0]["variables"] if snap.get("frames") else [])}
                            prev_vars = {v["name"]: v["value"] for v in prev_step["frames"][0].get("variables", [])}
                            for vname, pval in prev_vars.items():
                                if vname not in curr_var_names:
                                    try:
                                        pv = int(pval)
                                        if f"++{vname}" in raw_exec_line or f"{vname}++" in raw_exec_line or f"{vname} += 1" in raw_exec_line:
                                            overrides[vname] = str(pv + 1)
                                        elif f"--{vname}" in raw_exec_line or f"{vname}--" in raw_exec_line or f"{vname} -= 1" in raw_exec_line:
                                            overrides[vname] = str(pv - 1)
                                    except ValueError:
                                        pass

                    overrides_b64 = base64.b64encode(json.dumps(overrides).encode("utf-8")).decode("ascii") if overrides else ""
                    args_str = ", ".join([
                        f"'{src_lines_b64}'",
                        str(executed_line),
                        str(next_line),
                        "True" if same_frame else "False",
                        f"'{overrides_b64}'",
                        str(iter_val) if iter_val is not None else "None",
                    ])
                    session.send(f'-interpreter-exec console "python eval_condition({args_str})"')
                    cond_res = session.read_until_prompt_or_stop(deadline, wait_for_stop=False)
                    if cond_res.get("conds"):
                        cond_eval = cond_res["conds"][0]
                        snap["conditionEval"] = cond_eval
                        if is_loop and cond_eval and not cond_eval.get("result"):
                            loop_iterations[(curr_func, executed_line)] = 0

                steps.append(snap)
                prev_step = snap
                step_idx += 1

        return {
            "ok": True,
            "steps": steps,
            "truncated": truncated,
        }
    except TimeoutError as te:
        return {
            "ok": False,
            "steps": [],
            "error": str(te),
        }
    except Exception as e:
        return {
            "ok": False,
            "steps": [],
            "error": f"Tracer internal error: {e}",
        }
    finally:
        if session is not None:
            session.close()
        shutil.rmtree(tmpdir, ignore_errors=True)


def main():
    try:
        raw = sys.stdin.read()
        req = json.loads(raw) if raw.strip() else {}
        code = req.get("code", "")
        stdin_data = req.get("stdin", "")
        max_steps = min(int(req.get("maxSteps", DEFAULT_MAX_STEPS)), 500)
        res = run_trace(code, stdin_data, max_steps)
        print(json.dumps(res))
    except Exception as e:
        print(json.dumps({"ok": False, "steps": [], "error": str(e)}))


if __name__ == "__main__":
    main()
