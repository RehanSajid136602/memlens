"use client";

import React, { useEffect, useRef, useState } from "react";
import { Copy, Check, ChevronDown, ChevronUp } from "lucide-react";
import type { OutputViewState } from "@/lib/traceSelectors";

interface OutputCardProps {
  output: OutputViewState;
}

export default function OutputCard({ output }: OutputCardProps) {
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const highlightRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (highlightRef.current) {
      highlightRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [output.highlightedLineIndex, output.lines.length]);

  const handleCopy = async () => {
    const text = [output.fullText, output.stderrText, output.faultLine]
      .filter(Boolean)
      .join("\n");
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const hasContent =
    output.lines.length > 0 || Boolean(output.stderrText) || Boolean(output.faultLine);

  return (
    <div className="border-t border-border bg-surface shrink-0 flex flex-col max-h-[30%]">
      <div className="flex items-center justify-between px-4 py-1.5 border-b border-border bg-surface-sunken/60">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1.5 min-h-[40px] text-base font-semibold text-text cursor-pointer"
        >
          {collapsed ? (
            <ChevronUp className="w-4 h-4 text-text-muted" />
          ) : (
            <ChevronDown className="w-4 h-4 text-text-muted" />
          )}
          <span>Output</span>
        </button>
        <button
          type="button"
          onClick={handleCopy}
          disabled={!hasContent}
          aria-label="Copy output"
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-border bg-surface hover:bg-surface-sunken text-base font-medium text-text-muted disabled:opacity-40 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-[var(--cond-true)]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      {!collapsed && (
        <div
          role="log"
          aria-live="polite"
          className="flex-1 min-h-[64px] overflow-auto px-4 py-2.5 font-mono-code text-base leading-relaxed bg-surface"
        >
        {!hasContent ? (
          <span className="text-text-faint font-sans">Nothing printed yet</span>
        ) : (
          <div className="space-y-1">
            {output.lines.map((line, idx) => {
              const isHighlighted = idx === output.highlightedLineIndex;
              return (
                <div
                  key={`${idx}-${line}`}
                  ref={isHighlighted ? highlightRef : undefined}
                  className={
                    isHighlighted
                      ? "px-2 py-0.5 -mx-2 rounded-lg bg-accent-soft text-text font-semibold"
                      : "text-text"
                  }
                >
                  {line || "\u00A0"}
                </div>
              );
            })}

            {output.stderrText && (
              <div className="flex items-start gap-2 pt-1 text-[var(--cond-false)]">
                <span className="px-2 py-0.5 rounded-md bg-[var(--cond-false-bg)] border border-[var(--cond-false-border)] text-sm font-semibold shrink-0">
                  error
                </span>
                <pre className="whitespace-pre-wrap">{output.stderrText}</pre>
              </div>
            )}

            {output.faultLine && (
              <div className="pt-1 text-[var(--cond-false)] font-semibold">
                {output.faultLine}
              </div>
            )}
          </div>
        )}
        </div>
      )}
    </div>
  );
}
