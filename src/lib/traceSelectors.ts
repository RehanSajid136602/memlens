import type { TraceStep } from "@/types/trace";

/**
 * Single source of truth for the active source line at `stepIndex`.
 */
export function getCurrentLine(
  steps: TraceStep[],
  stepIndex: number
): number | null {
  if (steps.length === 0 || stepIndex < 0) return null;
  const clamped = Math.min(stepIndex, steps.length - 1);
  const step = steps[clamped];
  if (!step) return null;
  if (step.fault?.line && step.fault.line > 0) return step.fault.line;
  return step.line > 0 ? step.line : null;
}

export interface OutputViewState {
  lines: string[];
  highlightedLineIndex: number | null;
  stderrText: string;
  faultLine: string | null;
  fullText: string;
  justPrintedLine: string | null;
}

/**
 * Pure selector deriving stdout, newly printed line, stderr, and fault line
 * up to `stepIndex`. Stepping backward removes later output cleanly.
 */
export function getOutputUpToStep(
  steps: TraceStep[],
  stepIndex: number
): OutputViewState {
  if (steps.length === 0 || stepIndex < 0) {
    return {
      lines: [],
      highlightedLineIndex: null,
      stderrText: "",
      faultLine: null,
      fullText: "",
      justPrintedLine: null,
    };
  }

  const clamped = Math.min(stepIndex, steps.length - 1);
  const curr = steps[clamped];
  const prev = clamped > 0 ? steps[clamped - 1] : null;

  const stdout = curr?.stdout || "";
  const prevStdout = prev?.stdout || "";
  const stderrText = curr?.stderr || "";
  const faultLine = curr?.fault
    ? `${curr.fault.signal}: ${curr.fault.meaning}${
        curr.fault.line ? ` (line ${curr.fault.line})` : ""
      }`
    : null;

  const rawLines = stdout ? stdout.split("\n") : [];
  // Drop trailing empty line from final newline for clean display
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  let highlightedLineIndex: number | null = null;
  let justPrintedLine: string | null = null;
  if (stdout.length > prevStdout.length && rawLines.length > 0) {
    highlightedLineIndex = rawLines.length - 1;
    justPrintedLine = rawLines[highlightedLineIndex];
  }

  return {
    lines: rawLines,
    highlightedLineIndex,
    stderrText,
    faultLine,
    fullText: stdout,
    justPrintedLine,
  };
}
