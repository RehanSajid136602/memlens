import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import type { TraceResponse } from "@/types/trace";

export const runtime = "nodejs";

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

    const scriptPath = path.join(process.cwd(), "tracer", "trace_runner.py");
    const result = await new Promise<TraceResponse>((resolve) => {
      const child = spawn("python3", [scriptPath], {
        cwd: process.cwd(),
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
