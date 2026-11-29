import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import type { TraceResponse } from "@/types/trace";

export const runtime = "nodejs";

function resolvePythonBin(): string | null {
  if (process.env.MEMLENS_PYTHON && fs.existsSync(process.env.MEMLENS_PYTHON)) {
    return process.env.MEMLENS_PYTHON;
  }

  const candidates = [
    "/usr/bin/python3",
    "/usr/local/bin/python3",
    "/opt/homebrew/bin/python3",
    "/usr/bin/python",
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }

  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const bin of ["python3", "python", "python3.exe", "python.exe"]) {
      const full = path.join(dir, bin);
      if (fs.existsSync(full)) return full;
    }
  }

  return null;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const code = typeof body.code === "string" ? body.code : "";
    const stdin = typeof body.stdin === "string" ? body.stdin : "";
    const maxSteps = Math.min(Math.max(Number(body.maxSteps) || 500, 1), 500);

    if (!code.trim()) {
      return NextResponse.json<TraceResponse>(
        { ok: false, steps: [], error: "Source code cannot be empty." },
        { status: 400 }
      );
    }

    if (code.length > 64 * 1024) {
      return NextResponse.json<TraceResponse>(
        { ok: false, steps: [], error: "Source code exceeds 64KB limit." },
        { status: 400 }
      );
    }

    const pythonBin = resolvePythonBin();
    if (!pythonBin) {
      return NextResponse.json<TraceResponse>(
        {
          ok: false,
          steps: [],
          error:
            "Python 3 not found in PATH or /usr/bin/python3. Install python3, g++, and gdb (or set MEMLENS_PYTHON).",
        },
        { status: 500 }
      );
    }

    const scriptPath = path.join(process.cwd(), "tracer", "trace_runner.py");
    const envPath = [process.env.PATH, "/usr/local/bin", "/usr/bin", "/bin"]
      .filter(Boolean)
      .join(path.delimiter);

    const result = await new Promise<TraceResponse>((resolve) => {
      const child = spawn(pythonBin, [scriptPath], {
        cwd: process.cwd(),
        env: { ...process.env, PATH: envPath },
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";

      const killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve({
          ok: false,
          steps: [],
          error: "Trace worker exceeded 12s wall-clock limit.",
        });
      }, 12000);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf-8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf-8");
      });

      child.on("close", () => {
        clearTimeout(killTimer);
        try {
          const parsed = JSON.parse(stdout) as TraceResponse;
          resolve(parsed);
        } catch {
          resolve({
            ok: false,
            steps: [],
            error: stderr.trim() || "Failed to parse trace runner output.",
          });
        }
      });

      child.on("error", (err) => {
        clearTimeout(killTimer);
        resolve({
          ok: false,
          steps: [],
          error: `Failed to spawn trace runner: ${err.message}`,
        });
      });

      child.stdin.write(JSON.stringify({ code, stdin, maxSteps }));
      child.stdin.end();
    });

    return NextResponse.json<TraceResponse>(result);
  } catch (err) {
    return NextResponse.json<TraceResponse>(
      {
        ok: false,
        steps: [],
        error: err instanceof Error ? err.message : "Invalid request payload.",
      },
      { status: 400 }
    );
  }
}
