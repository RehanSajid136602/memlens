"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, XCircle, AlertCircle } from "lucide-react";
import type { ConditionEval } from "@/types/trace";

interface ConditionCardProps {
  conditionEval: ConditionEval;
}

export default function ConditionCard({ conditionEval }: ConditionCardProps) {
  const prefersReduced = useReducedMotion();
  const isTrue = conditionEval.result;
  const isLoop =
    conditionEval.kind === "for" ||
    conditionEval.kind === "while" ||
    conditionEval.kind === "do-while";

  const shortAction = isTrue
    ? `run line ${conditionEval.takenBranchStartLine}`
    : conditionEval.takenBranchStartLine !== conditionEval.line
    ? `skip to line ${conditionEval.takenBranchStartLine}`
    : "skip";

  return (
    <motion.div
      role="status"
      aria-label={`Condition ${isTrue ? "true" : "false"}: ${conditionEval.reducedText}`}
      initial={prefersReduced ? false : { opacity: 0, y: -3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReduced ? { duration: 0 } : { duration: 0.18, ease: "easeOut" }}
      style={{ pointerEvents: "auto" }}
      className={`mx-3 my-1 rounded-xl border px-3 py-1.5 font-mono-code text-base shadow-xs flex items-center gap-2.5 overflow-hidden text-text ${
        !conditionEval.evaluable
          ? "bg-surface-sunken border-border-strong border-l-4 border-l-[var(--mem-warn)]"
          : isTrue
          ? "bg-[var(--cond-true-bg)] border-[var(--cond-true-border)] border-l-4 border-l-[var(--cond-true)]"
          : "bg-[var(--cond-false-bg)] border-[var(--cond-false-border)] border-l-4 border-l-[var(--cond-false)]"
      }`}
    >
      {!conditionEval.evaluable ? (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--mem-warn-bg)] text-[var(--mem-warn)] font-semibold shrink-0">
          <AlertCircle className="w-4 h-4" />
          <span>{isTrue ? "true" : "false"}</span>
        </span>
      ) : isTrue ? (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--cond-true)] text-white font-semibold shrink-0">
          <CheckCircle2 className="w-4 h-4" />
          <span>true</span>
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--cond-false)] text-white font-semibold shrink-0">
          <XCircle className="w-4 h-4" />
          <span>false</span>
        </span>
      )}

      <span className="font-bold text-text truncate">
        {conditionEval.reducedText}
      </span>

      {isLoop && typeof conditionEval.iteration === "number" && (
        <span className="px-2 py-0.5 rounded-full bg-surface-sunken text-text-muted text-sm font-semibold shrink-0">
          iter {conditionEval.iteration}
        </span>
      )}

      <span className="text-text-muted font-sans text-base truncate">
        {shortAction}
      </span>
    </motion.div>
  );
}
