"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Play,
  Pause,
  Square,
  ChevronLeft,
  ChevronRight,
  SkipForward,
  BookOpen,
  GitBranch,
  Check,
  X,
  Settings2,
  MoreHorizontal,
} from "lucide-react";
import { CPP_PRESETS } from "@/data/presets";
import type {
  CompilerDiagnostic,
  ConditionBlockState,
  TraceResponse,
  TraceStep,
} from "@/types/trace";
import {
  detectBranchOutcome,
  parseConditionLine,
} from "@/lib/conditionParser";
import {
  getCurrentLine,
  getOutputUpToStep,
  type OutputViewState,
} from "@/lib/traceSelectors";
import { Toggle } from "@/components/ui/toggle";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import LeftStudioPane from "./LeftStudioPane";
import MemoryCanvas from "./MemoryCanvas";
import ThemeToggle from "./ThemeToggle";

function extractBalancedParen(
  line: string,
  openParenIdx: number
): { inner: string; closeIdx: number } | null {
  if (line[openParenIdx] !== "(") return null;
  let depth = 0;
  for (let i = openParenIdx; i < line.length; i++) {
    const ch = line[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return {
          inner: line.slice(openParenIdx + 1, i),
          closeIdx: i,
        };
      }
    }
  }
  return null;
}

function extractForCondition(inner: string): string {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === ";" && depth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));
  if (parts.length >= 2) {
    return parts[1].trim() || inner.trim();
  }
  return inner.trim();
}

function findBlockRange(
  lines: string[],
  startLineIdx: number,
  startCol: number
): { openLine: number; closeLine: number } {
  let openLine = -1;
  let depth = 0;

  for (let i = startLineIdx; i < lines.length; i++) {
    const line = lines[i];
    const colStart = i === startLineIdx ? startCol : 0;
    for (let c = colStart; c < line.length; c++) {
      const ch = line[c];
      if (openLine === -1) {
        if (ch === "{") {
          openLine = i + 1;
          depth = 1;
        } else if (ch === ";") {
          return { openLine: i + 1, closeLine: i + 1 };
        }
      } else {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            return { openLine, closeLine: i + 1 };
          }
        }
      }
    }
  }

  return { openLine: startLineIdx + 1, closeLine: startLineIdx + 1 };
}

function findElseBlock(
  lines: string[],
  ifCloseLine: number
): { openLine: number; closeLine: number } | null {
  for (const idx of [ifCloseLine - 1, ifCloseLine]) {
    if (idx < 0 || idx >= lines.length) continue;
    const line = lines[idx];
    const match = /\belse\b/.exec(line);
    if (!match) continue;
    const afterElse = line.slice(match.index + 4);
    if (/^\s+if\b/.test(afterElse)) return null;
    return findBlockRange(lines, idx, match.index + 4);
  }
  return null;
}

function evaluateConditionAtStep(
  steps: TraceStep[],
  idx: number,
  lines: string[]
): ConditionBlockState | null {
  if (idx < 0 || idx >= steps.length) return null;
  const curr = steps[idx];
  const next = idx + 1 < steps.length ? steps[idx + 1] : null;
  if (!curr) return null;

  const rawLine = lines[curr.line - 1] || "";

  const ifMatch = /^(?:\s*\}\s*)?(?:\s*else\s+)?\s*if\s*\(/.exec(rawLine);
  if (ifMatch) {
    const paren = extractBalancedParen(rawLine, ifMatch[0].length - 1);
    if (!paren) return null;
    const expression = paren.inner.trim();
    const ifBlock = findBlockRange(lines, curr.line - 1, paren.closeIdx + 1);

    let isTrue: boolean;
    if (curr.conditionEval) {
      isTrue = curr.conditionEval.result;
    } else if (
      next &&
      next.frames.length === curr.frames.length &&
      next.function === curr.function
    ) {
      isTrue =
        ifBlock.closeLine > curr.line
          ? next.line > curr.line && next.line < ifBlock.closeLine
          : next.line === curr.line;
    } else {
      return null;
    }

    const elseBlock = findElseBlock(lines, ifBlock.closeLine);
    if (isTrue) {
      return {
        conditionLine: curr.line,
        expression,
        status: "true",
        blockStartLine: ifBlock.openLine,
        blockEndLine: ifBlock.closeLine,
        dimmedStartLine: elseBlock?.openLine,
        dimmedEndLine: elseBlock?.closeLine,
        conditionEval: curr.conditionEval,
      };
    }

    return {
      conditionLine: curr.line,
      expression,
      status: "false",
      blockStartLine: elseBlock ? elseBlock.openLine : curr.line,
      blockEndLine: elseBlock ? elseBlock.closeLine : curr.line,
      dimmedStartLine: ifBlock.openLine,
      dimmedEndLine: ifBlock.closeLine,
      hasElse: Boolean(elseBlock),
      conditionEval: curr.conditionEval,
    };
  }

  const parsed = parseConditionLine(lines, curr.line);
  if (parsed && (parsed.kind === "for" || parsed.kind === "while")) {
    if (!next && !curr.conditionEval) return null;
    const outcome = detectBranchOutcome(parsed, next ? next.line : curr.line, true);
    const isTrue = curr.conditionEval ? curr.conditionEval.result : outcome.result;
    return {
      conditionLine: curr.line,
      expression: parsed.expression,
      status: isTrue ? "true" : "false",
      blockStartLine: isTrue ? parsed.openBraceLine : curr.line,
      blockEndLine: isTrue ? parsed.closeBraceLine : curr.line,
      dimmedStartLine: isTrue ? undefined : parsed.openBraceLine,
      dimmedEndLine: isTrue ? undefined : parsed.closeBraceLine,
      conditionEval: curr.conditionEval,
    };
  }

  return null;
}

function analyzeConditionAndBlock(
  steps: TraceStep[],
  stepIndex: number,
  sourceCode: string
): ConditionBlockState | null {
  if (steps.length === 0 || stepIndex < 0 || stepIndex >= steps.length) {
    return null;
  }

  const lines = sourceCode.split("\n");
  const direct = evaluateConditionAtStep(steps, stepIndex, lines);
  if (direct) return direct;

  const curr = steps[stepIndex];
  if (!curr) return null;

  for (let i = stepIndex - 1; i >= 0; i--) {
    const cand = steps[i];
    if (cand.frames.length < curr.frames.length) break;
    if (cand.frames.length !== curr.frames.length || cand.function !== curr.function) {
      continue;
    }

    const state = evaluateConditionAtStep(steps, i, lines);
    if (!state) continue;
    const hasBlock =
      state.blockStartLine !== state.conditionLine ||
      state.blockEndLine !== state.conditionLine;
    if (!hasBlock) continue;

    if (curr.line >= state.blockStartLine && curr.line <= state.blockEndLine) {
      let exited = false;
      for (let k = i + 1; k <= stepIndex; k++) {
        const mid = steps[k];
        if (mid.frames.length === curr.frames.length && mid.function === curr.function) {
          if (mid.line < state.blockStartLine || mid.line > state.blockEndLine) {
            exited = true;
            break;
          }
        }
      }
      if (!exited) return state;
    }
  }

  return null;
}

function buildStepStory(
  prev: TraceStep | null,
  curr: TraceStep | null,
  next: TraceStep | null,
  sourceCode: string,
  condStatus: "true" | "false" | null,
  output: OutputViewState
): string {
  if (!curr) return "";
  if (curr.fault) {
    return `Runtime fault: ${curr.fault.signal} (${curr.fault.meaning}) at line ${curr.fault.line ?? curr.line}`;
  }
  if (output.justPrintedLine !== null) {
    return `Printed: ${output.justPrintedLine}`;
  }
  const lines = sourceCode.split("\n");
  const codeLine = (lines[curr.line - 1] || "").trim();

  if (curr.conditionEval) {
    const ce = curr.conditionEval;
    const nextLine = next?.line ?? ce.takenBranchStartLine;
    if (!ce.evaluable) {
      return `Condition ${ce.sourceText} has side effects — ${ce.result ? "entering" : "skipping"} branch.`;
    }
    if (ce.kind === "for" || ce.kind === "while" || ce.kind === "do-while") {
      const iterLabel = ce.iteration ? ` (iteration ${ce.iteration})` : "";
      return ce.result
        ? `Loop check${iterLabel}: ${ce.reducedText} is true, so we run line ${nextLine}`
        : `Loop check${iterLabel}: ${ce.reducedText} is false, so we skip to line ${nextLine}`;
    }
    const parsedCond = parseConditionLine(lines, curr.line);
    const hasElse = Boolean(parsedCond?.elseInfo);
    if (ce.result) {
      return `Is ${ce.reducedText}? Yes, so we run line ${nextLine}`;
    }
    if (hasElse && parsedCond?.elseInfo) {
      return `Is ${ce.reducedText}? No, so we run the else block (line ${parsedCond.elseInfo.openLine})`;
    }
    return `Is ${ce.reducedText}? No, so we skip to line ${nextLine}`;
  }

  if (!prev) {
    return `Entered ${curr.function}() at line ${curr.line} — starting execution`;
  }
  if (curr.frames.length > prev.frames.length) {
    const top = curr.frames[0];
    return `Called ${top.function}() — pushed a new stack frame (depth ${curr.frames.length})`;
  }
  if (curr.frames.length < prev.frames.length) {
    const popped = prev.frames[0];
    return `Returned from ${popped?.function || "function"}() — popped stack frame`;
  }
  if (curr.heap.length > prev.heap.length) {
    const newest = curr.heap[curr.heap.length - 1];
    return `Allocated ${newest.typeName} on the heap (${newest.size} bytes) at ${newest.address}`;
  }
  const prevFreed = prev.heap.filter((h) => h.state === "freed").length;
  const currFreed = curr.heap.filter((h) => h.state === "freed").length;
  if (currFreed > prevFreed) {
    const freedBlk = curr.heap.find(
      (h) =>
        h.state === "freed" &&
        prev.heap.some((p) => p.address === h.address && p.state === "allocated")
    );
    return `Freed heap block ${freedBlk ? freedBlk.address : ""} via delete`;
  }
  if (curr.modifiedAddresses.length > 0) {
    const topVars = curr.frames[0]?.variables || [];
    const changedVar = topVars.find((v) => curr.modifiedAddresses.includes(v.address));
    if (changedVar) {
      return `Updated ${changedVar.name} = ${changedVar.value} (Line ${curr.line})`;
    }
    return `Updated ${curr.modifiedAddresses.length} memory slot${
      curr.modifiedAddresses.length > 1 ? "s" : ""
    } (Line ${curr.line})`;
  }
  if (curr.stdout.length > prev.stdout.length) {
    return `Printed output to console (Line ${curr.line})`;
  }
  if (codeLine.startsWith("for") || codeLine.startsWith("while")) {
    if (condStatus === "true") return `Loop condition TRUE — entering loop body (Line ${curr.line})`;
    if (condStatus === "false") return `Loop condition FALSE — exiting loop (Line ${curr.line})`;
    return `Loop step at Line ${curr.line}: ${codeLine}`;
  }
  if (codeLine.startsWith("if") || codeLine.startsWith("} else") || codeLine.startsWith("else")) {
    if (condStatus === "true") return `Condition TRUE — taking if-branch (Line ${curr.line})`;
    if (condStatus === "false") return `Condition FALSE — skipping to else/next (Line ${curr.line})`;
    return `Condition check at Line ${curr.line}: ${codeLine}`;
  }
  return `Running Line ${curr.line} in ${curr.function}()`;
}

export default function MemLensStudio() {
  const [presetId, setPresetId] = useState<string>(CPP_PRESETS[0].id);
  const [code, setCode] = useState<string>(CPP_PRESETS[0].code);
  const [stdin, setStdin] = useState<string>(CPP_PRESETS[0].defaultStdin);
  const [breakpoints, setBreakpoints] = useState<number[]>([]);

  const [steps, setSteps] = useState<TraceStep[]>([]);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeedMs, setPlaySpeedMs] = useState<number>(1400);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [diagnostics, setDiagnostics] = useState<CompilerDiagnostic[]>([]);
  const [rawCompilerOutput, setRawCompilerOutput] = useState<string>("");
  const [traceError, setTraceError] = useState<string>("");
  const [truncated, setTruncated] = useState<boolean>(false);
  const [showConditionWalkthrough, setShowConditionWalkthrough] = useState<boolean>(true);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("memlens:conditionWalkthrough");
      if (saved === "false") setShowConditionWalkthrough(false);
    } catch {
      // ignore
    }
  }, []);

  const handleToggleWalkthrough = (pressed: boolean) => {
    setShowConditionWalkthrough(pressed);
    try {
      window.localStorage.setItem("memlens:conditionWalkthrough", String(pressed));
    } catch {
      // ignore
    }
  };

  const playTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const currentStep: TraceStep | null = useMemo(
    () => (steps.length > 0 && stepIndex < steps.length ? steps[stepIndex] : null),
    [steps, stepIndex]
  );

  const prevStep: TraceStep | null = useMemo(
    () => (stepIndex > 0 && stepIndex - 1 < steps.length ? steps[stepIndex - 1] : null),
    [steps, stepIndex]
  );

  const nextStep: TraceStep | null = useMemo(
    () => (stepIndex + 1 < steps.length ? steps[stepIndex + 1] : null),
    [steps, stepIndex]
  );

  const conditionState = useMemo(
    () => analyzeConditionAndBlock(steps, stepIndex, code),
    [steps, stepIndex, code]
  );

  const conditionStatus = conditionState?.status ?? null;

  const currentLine = useMemo(
    () => getCurrentLine(steps, stepIndex),
    [steps, stepIndex]
  );

  const outputState = useMemo(
    () => getOutputUpToStep(steps, stepIndex),
    [steps, stepIndex]
  );

  const storyText = useMemo(
    () =>
      buildStepStory(
        prevStep,
        currentStep,
        nextStep,
        code,
        conditionStatus,
        outputState
      ),
    [prevStep, currentStep, nextStep, code, conditionStatus, outputState]
  );

  // Condition history: ONLY up to and including current stepIndex (never future checks)
  const conditionHistory = useMemo(() => {
    const items: Array<{ stepIdx: number; label: string; result: boolean; line: number }> = [];
    const limit = Math.min(stepIndex, steps.length - 1);
    for (let i = 0; i <= limit; i++) {
      const ce = steps[i]?.conditionEval;
      if (!ce) continue;
      const compact = ce.reducedText || ce.valuesText || ce.sourceText;
      items.push({
        stepIdx: i,
        label: compact,
        result: ce.result,
        line: ce.line,
      });
    }
    return items;
  }, [steps, stepIndex]);

  const runTrace = useCallback(async (srcCode: string, srcStdin: string, autoPlay = true) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    setIsPlaying(false);
    setDiagnostics([]);
    setRawCompilerOutput("");
    setTraceError("");
    setTruncated(false);

    try {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      let data: TraceResponse | null = null;
      try {
        const res = await fetch(`${base}/api/trace`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: srcCode, stdin: srcStdin, maxSteps: 500 }),
          signal: controller.signal,
        });
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          const parsed = (await res.json()) as Partial<TraceResponse>;
          if (typeof parsed.ok === "boolean") {
            data = parsed as TraceResponse;
          }
        }
      } catch (fetchErr) {
        if (fetchErr instanceof DOMException && fetchErr.name === "AbortError") {
          throw fetchErr;
        }
      }

      // Static GitHub Pages fallback: load pre-recorded demo trace for matching preset
      if (!data) {
        const normalize = (s: string) => s.replace(/\r\n/g, "\n").trim();
        const normalizedSrc = normalize(srcCode);
        const matchedPreset = CPP_PRESETS.find((p) => normalize(p.code) === normalizedSrc);
        if (matchedPreset) {
          const demoRes = await fetch(
            `${base}/demo-traces/${matchedPreset.id}.json`,
            { signal: controller.signal }
          );
          if (demoRes.ok) {
            data = (await demoRes.json()) as TraceResponse;
          }
        }
      }

      if (!data) {
        const msg =
          "Live C++ compilation is unavailable on static hosting (GitHub Pages). Select a preset to replay its pre-recorded trace, or run MemLens locally with pnpm dev.";
        setTraceError(msg);
        setRawCompilerOutput(msg);
        setSteps([]);
        setStepIndex(0);
        return;
      }

      if (!data.ok) {
        if (data.compileError) {
          setDiagnostics(data.diagnostics || []);
          setRawCompilerOutput(data.rawCompilerOutput || "Compilation failed.");
        } else {
          setTraceError(data.error || "Trace failed.");
          setRawCompilerOutput(data.error || "Trace failed.");
        }
        setSteps([]);
        setStepIndex(0);
        return;
      }

      const loadedSteps = data.steps || [];
      setSteps(loadedSteps);
      setTruncated(Boolean(data.truncated));
      setStepIndex(0);
      if (autoPlay && loadedSteps.length > 1) {
        setIsPlaying(true);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const msg = err instanceof Error ? err.message : "Network error.";
      setTraceError(msg);
      setRawCompilerOutput(msg);
      setSteps([]);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsLoading(false);
    }
  }, []);

  const handleStop = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsLoading(false);
    setIsPlaying(false);
  };

  useEffect(() => {
    runTrace(CPP_PRESETS[0].code, CPP_PRESETS[0].defaultStdin, false);
  }, [runTrace]);

  useEffect(() => {
    if (!isPlaying) {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
      return;
    }
    playTimerRef.current = setInterval(() => {
      setStepIndex((prev) => {
        if (prev + 1 >= steps.length) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, playSpeedMs);
    return () => {
      if (playTimerRef.current) clearInterval(playTimerRef.current);
    };
  }, [isPlaying, steps.length, playSpeedMs]);

  const handleSelectPreset = (id: string) => {
    const found = CPP_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPresetId(found.id);
    setCode(found.code);
    setStdin(found.defaultStdin);
    setBreakpoints([]);
    runTrace(found.code, found.defaultStdin);
  };

  const handleToggleBreakpoint = (line: number) => {
    setBreakpoints((prev) =>
      prev.includes(line) ? prev.filter((l) => l !== line) : [...prev, line]
    );
  };

  const handleJumpToBreakpoint = () => {
    if (steps.length === 0 || breakpoints.length === 0) return;
    const bpSet = new Set(breakpoints);
    for (let offset = 1; offset <= steps.length; offset++) {
      const idx = (stepIndex + offset) % steps.length;
      if (bpSet.has(steps[idx].line)) {
        setIsPlaying(false);
        setStepIndex(idx);
        return;
      }
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-background text-text overflow-hidden p-3 gap-3 theme-surface">
      {/* Top Studio Header */}
      <header className="flex items-center justify-between px-4 py-2.5 bg-surface rounded-2xl border border-border shadow-xs shrink-0 theme-surface">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-accent-soft border border-accent/30 flex items-center justify-center">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="3" width="8" height="8" rx="2.5" fill="var(--accent)" />
                <rect x="13" y="13" width="8" height="8" rx="2.5" fill="var(--cond-true)" />
                <path
                  d="M11 7H16C17.1 7 18 7.9 18 9V13"
                  stroke="var(--mem-pointer)"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight leading-none text-text">
                MemLens
              </h1>
              <p className="text-[11px] text-text-muted leading-none mt-0.5">
                C++ Visual Memory Studio
              </p>
            </div>
          </div>

          <div className="h-6 w-px bg-border" />

          <div className="flex items-center gap-2">
            <label htmlFor="preset-select" className="text-xs font-medium text-text-muted">
              Lesson:
            </label>
            <select
              id="preset-select"
              value={presetId}
              onChange={(e) => handleSelectPreset(e.target.value)}
              className="bg-surface-sunken border border-border rounded-xl text-text text-xs px-3 py-1.5 font-medium focus:outline-none focus:border-accent cursor-pointer"
            >
              {CPP_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.semester} · {p.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Studio options"
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl text-base font-medium border border-border bg-surface-sunken text-text-muted hover:text-text hover:bg-border/60 cursor-pointer"
              >
                <Settings2 className="w-4 h-4" />
                <span className="hidden sm:inline">Options</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-medium text-text">Theme</span>
                <ThemeToggle />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-medium text-text">Conditions</span>
                <Toggle
                  pressed={showConditionWalkthrough}
                  onPressedChange={handleToggleWalkthrough}
                  aria-label="Condition walkthrough"
                  className="min-h-[40px]"
                >
                  <GitBranch className="w-4 h-4" />
                  <span>{showConditionWalkthrough ? "On" : "Off"}</span>
                </Toggle>
              </div>
              <Link
                href="/curriculum"
                className="flex items-center justify-center gap-2 w-full min-h-[40px] px-3 rounded-xl text-base font-medium border border-border bg-surface-sunken text-text hover:bg-border/60 transition-colors"
              >
                <BookOpen className="w-4 h-4" />
                <span>Curriculum Map</span>
              </Link>
            </PopoverContent>
          </Popover>

          {isLoading || isPlaying ? (
            <button
              type="button"
              onClick={handleStop}
              className="flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl text-base font-semibold bg-[var(--cond-false)] text-white hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => runTrace(code, stdin)}
              className="flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl text-base font-semibold bg-accent text-accent-foreground hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Run &amp; Trace</span>
            </button>
          )}
        </div>
      </header>

      {/* Simplified Playback Bar */}
      <div className="flex items-center justify-between px-4 py-2 bg-surface rounded-2xl border border-border shadow-xs shrink-0 gap-3 flex-wrap theme-surface">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setStepIndex((i) => Math.max(0, i - 1));
            }}
            disabled={steps.length === 0 || stepIndex === 0}
            className="flex items-center gap-1 min-h-[40px] px-3 rounded-xl text-base font-medium border border-border bg-surface-sunken hover:bg-border/60 disabled:opacity-40 text-text cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (stepIndex >= steps.length - 1 && steps.length > 1) {
                setStepIndex(0);
                setIsPlaying(true);
              } else {
                setIsPlaying((p) => !p);
              }
            }}
            disabled={steps.length === 0}
            className="flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl text-base font-semibold bg-accent-soft text-accent-soft-text hover:opacity-90 disabled:opacity-40 cursor-pointer"
          >
            {isPlaying ? (
              <>
                <Pause className="w-4 h-4" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>{stepIndex >= steps.length - 1 && steps.length > 1 ? "Replay" : "Play"}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setStepIndex((i) => Math.min(steps.length - 1, i + 1));
            }}
            disabled={steps.length === 0 || stepIndex >= steps.length - 1}
            className="flex items-center gap-1 min-h-[40px] px-3 rounded-xl text-base font-medium border border-border bg-surface-sunken hover:bg-border/60 disabled:opacity-40 text-text cursor-pointer"
          >
            <span>Forward</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Scrubber */}
        <div className="flex-1 flex items-center gap-3 min-w-[140px] max-w-xl">
          <input
            type="range"
            min={0}
            max={Math.max(0, steps.length - 1)}
            value={stepIndex}
            disabled={steps.length === 0}
            onChange={(e) => {
              setIsPlaying(false);
              setStepIndex(Number(e.target.value));
            }}
            aria-label="Execution timeline scrubber"
            className="w-full accent-[var(--accent)] cursor-pointer"
          />
        </div>

        {/* Step/Line + Speed + Overflow */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 font-mono-code text-base">
            {currentStep ? (
              <>
                <span className="px-3 py-1.5 rounded-xl bg-surface-sunken border border-border text-text">
                  Step <strong className="text-accent">{stepIndex + 1}</strong>/{steps.length}
                  {truncated ? "+" : ""}
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-surface-sunken border border-border text-text-muted">
                  Line {currentLine ?? currentStep.line}
                </span>
              </>
            ) : (
              <span className="text-text-faint">{traceError ? "Error" : "Ready"}</span>
            )}
          </div>

          <Select
            value={String(playSpeedMs)}
            onValueChange={(v) => setPlaySpeedMs(Number(v))}
          >
            <SelectTrigger
              aria-label="Playback speed"
              className="min-h-[40px] text-base px-3"
            >
              <SelectValue placeholder="Speed" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2000" className="text-base">
                Slow
              </SelectItem>
              <SelectItem value="1400" className="text-base">
                Normal
              </SelectItem>
              <SelectItem value="750" className="text-base">
                Fast
              </SelectItem>
            </SelectContent>
          </Select>

          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="More playback actions"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-sunken hover:bg-border/60 text-text-muted cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56">
              <button
                type="button"
                onClick={handleJumpToBreakpoint}
                disabled={steps.length === 0 || breakpoints.length === 0}
                className="flex items-center gap-2 w-full min-h-[40px] px-3 rounded-xl text-base font-medium border border-border bg-surface-sunken hover:bg-[var(--mem-warn-bg)] disabled:opacity-40 text-[var(--mem-warn)] cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
                <span>Jump to Breakpoint</span>
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Condition History Strip (past + current only, >= 16px) */}
      {showConditionWalkthrough && conditionHistory.length > 0 && (
        <div className="flex items-center gap-2 px-4 py-2 bg-surface rounded-2xl border border-border shadow-xs shrink-0 overflow-x-auto theme-surface">
          <span className="text-base font-semibold text-text-muted shrink-0 mr-1">
            Conditions:
          </span>
          {conditionHistory.map((item) => {
            const isCurrent = item.stepIdx === stepIndex;
            return (
              <button
                key={`${item.stepIdx}-${item.line}`}
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setStepIndex(item.stepIdx);
                }}
                aria-label={`Condition ${item.result ? "true" : "false"}: ${item.label} (step ${item.stepIdx + 1})`}
                className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1 rounded-full font-mono-code text-base font-semibold border transition-all cursor-pointer shrink-0 ${
                  isCurrent ? "ring-2 ring-accent border-accent" : ""
                } ${
                  item.result
                    ? "bg-[var(--cond-true-bg)] border-[var(--cond-true-border)] text-[var(--cond-true)] hover:opacity-85"
                    : "bg-[var(--cond-false-bg)] border-[var(--cond-false-border)] text-[var(--cond-false)] hover:opacity-85"
                }`}
              >
                <span>{item.label}</span>
                {item.result ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <X className="w-4 h-4" />
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Split-Screen Studio Body */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
        <section className="w-full lg:w-[48%] h-1/2 lg:h-full min-h-0">
          <LeftStudioPane
            code={code}
            onChangeCode={setCode}
            stdin={stdin}
            onChangeStdin={setStdin}
            breakpoints={breakpoints}
            onToggleBreakpoint={handleToggleBreakpoint}
            activeLine={currentLine}
            conditionStatus={conditionStatus}
            conditionState={conditionState}
            conditionEval={currentStep?.conditionEval}
            showConditionWalkthrough={showConditionWalkthrough}
            fault={currentStep?.fault}
            diagnostics={diagnostics}
            rawCompilerOutput={rawCompilerOutput}
            stdout={currentStep?.stdout || ""}
            stderr={currentStep?.stderr || ""}
            steps={steps}
            stepIndex={stepIndex}
          />
        </section>

        <section className="w-full lg:w-[52%] h-1/2 lg:h-full min-h-0">
          <MemoryCanvas
            step={currentStep}
            currentLine={currentLine}
            output={outputState}
            storyText={storyText}
            conditionStatus={conditionStatus}
            showConditionWalkthrough={showConditionWalkthrough}
            isLoading={isLoading}
          />
        </section>
      </main>
    </div>
  );
}
