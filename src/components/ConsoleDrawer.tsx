"use client";

import React from "react";
import { AlertTriangle, Keyboard } from "lucide-react";
import type { FaultInfo } from "@/types/trace";

interface ConsoleDrawerProps {
  stdin: string;
  onChangeStdin: (val: string) => void;
  fault: FaultInfo | null | undefined;
  rawCompilerOutput: string;
}

export default function ConsoleDrawer({
  stdin,
  onChangeStdin,
  fault,
  rawCompilerOutput,
}: ConsoleDrawerProps) {
  return (
    <>
      {fault && (
        <div className="px-4 py-2.5 bg-[var(--cond-false-bg)] border-t border-[var(--cond-false-border)] flex items-center gap-2 text-base text-[var(--cond-false)] shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="font-mono-code font-bold">{fault.signal}</span>
          <span>
            {fault.meaning}
            {fault.line ? ` on line ${fault.line}` : ""}
          </span>
        </div>
      )}

      {rawCompilerOutput ? (
        <div className="max-h-36 overflow-auto p-3 border-t border-[var(--cond-false-border)] bg-[var(--cond-false-bg)] font-mono-code text-base text-[var(--cond-false)] shrink-0">
          <pre className="whitespace-pre-wrap leading-relaxed">{rawCompilerOutput}</pre>
        </div>
      ) : (
        <div className="h-28 flex flex-col border-t border-border bg-surface-sunken/70 shrink-0">
          <div className="flex items-center gap-2 px-4 py-1.5 border-b border-border">
            <Keyboard className="w-4 h-4 text-[var(--mem-warn)]" />
            <span className="text-base font-semibold text-text">Input (cin)</span>
          </div>
          <textarea
            value={stdin}
            onChange={(e) => onChangeStdin(e.target.value)}
            placeholder="Optional values for std::cin (e.g. 99)..."
            className="flex-1 w-full p-3 bg-surface font-mono-code text-base text-text placeholder-text-faint resize-none focus:outline-none leading-relaxed"
          />
        </div>
      )}
    </>
  );
}
