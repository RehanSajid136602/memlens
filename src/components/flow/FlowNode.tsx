"use client";

import React from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { motion } from "framer-motion";
import { Check, X, Repeat, ArrowUpRight, Terminal } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { CfgNode } from "@/lib/flow/types";

export interface FlowNodeData extends Record<string, unknown> {
  cfgNode: CfgNode;
  dims?: { width: number; height: number };
  isActive: boolean;
  isEditorHovered: boolean;
  visitCount: number;
  verdict?: "true" | "false";
  loopIter?: number;
  callStatus?: "entered" | "called" | null;
  varSummary?: string;
}

export default function FlowNode({ data }: NodeProps) {
  const d = data as FlowNodeData;
  const {
    cfgNode,
    dims,
    isActive,
    isEditorHovered,
    visitCount,
    verdict,
    loopIter,
    callStatus,
    varSummary,
  } = d;

  const isVisited = visitCount > 0;
  const displayText = cfgNode.codeText || cfgNode.label;
  const width = dims?.width ?? (cfgNode.shape === "terminal" ? 220 : 320);

  const stateBorder = isActive
    ? "border-accent ring-2 ring-accent/30 shadow-md"
    : isEditorHovered
    ? "border-[var(--mem-pointer)] ring-2 ring-[var(--mem-pointer)]/20"
    : verdict === "true"
    ? "border-[var(--cond-true)]"
    : verdict === "false"
    ? "border-[var(--cond-false)]"
    : isVisited
    ? "border-border-strong"
    : "border-border opacity-60";

  const stateBg = isActive
    ? "bg-[var(--flow-node-active)]"
    : verdict === "true"
    ? "bg-[var(--cond-true-bg)]"
    : verdict === "false"
    ? "bg-[var(--cond-false-bg)]"
    : isVisited
    ? "bg-[var(--flow-node)]"
    : "bg-surface-sunken";

  const content = (
    <motion.div
      animate={{ scale: isActive ? 1.03 : 1 }}
      transition={{ type: "spring", stiffness: 360, damping: 26 }}
      style={{ width }}
      aria-label={`${cfgNode.shape} ${displayText}, line ${cfgNode.startLine}`}
      className="relative group"
    >
      <Handle type="target" position={Position.Top} className="!opacity-0 !w-2 !h-2" />

      {cfgNode.shape === "terminal" && (
        <div
          className={`w-full px-5 py-2.5 rounded-full border text-base font-semibold text-text flex items-center justify-center ${stateBorder} ${stateBg}`}
        >
          <span>{cfgNode.label}</span>
        </div>
      )}

      {cfgNode.shape === "condition" && (
        <div
          className="relative flex items-center justify-center w-full"
          style={{ height: dims?.height ?? 108 }}
        >
          <svg
            viewBox={`0 0 ${width} ${dims?.height ?? 108}`}
            className="absolute inset-0 w-full h-full overflow-visible"
            aria-hidden="true"
          >
            <polygon
              points={`${width / 2},2 ${width - 2},${(dims?.height ?? 108) / 2} ${width / 2},${(dims?.height ?? 108) - 2} 2,${(dims?.height ?? 108) / 2}`}
              fill={
                isActive
                  ? "var(--flow-node-active)"
                  : verdict === "true"
                  ? "var(--cond-true-bg)"
                  : verdict === "false"
                  ? "var(--cond-false-bg)"
                  : "var(--flow-node)"
              }
              stroke={
                isActive
                  ? "var(--flow-edge-active)"
                  : verdict === "true"
                  ? "var(--cond-true)"
                  : verdict === "false"
                  ? "var(--cond-false)"
                  : isVisited
                  ? "var(--border-strong)"
                  : "var(--border)"
              }
              strokeWidth={isActive ? 2.4 : 1.5}
            />
          </svg>
          <div className="relative z-10 px-12 text-center flex flex-col items-center">
            <span className="font-mono-code text-base font-semibold text-text leading-snug line-clamp-3 break-words">
              {displayText}
            </span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="font-mono-code text-sm text-text-faint">
                L{cfgNode.startLine}
              </span>
              {verdict === "true" && (
                <Check className="w-4 h-4 text-[var(--cond-true)]" aria-label="true" />
              )}
              {verdict === "false" && (
                <X className="w-4 h-4 text-[var(--cond-false)]" aria-label="false" />
              )}
            </div>
          </div>
        </div>
      )}

      {cfgNode.shape === "loop" && (
        <div
          className={`w-full px-4 py-2.5 rounded-2xl border-2 ${stateBorder} ${stateBg}`}
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-accent-soft-text">
              <Repeat className="w-4 h-4" />
              LOOP
            </span>
            <div className="flex items-center gap-2">
              {loopIter && loopIter > 0 ? (
                <span className="px-2 py-0.5 rounded-full bg-accent-soft text-accent-soft-text font-mono-code text-sm font-bold">
                  iter {loopIter}
                </span>
              ) : null}
              <span className="font-mono-code text-sm text-text-faint">
                L{cfgNode.startLine}
              </span>
            </div>
          </div>
          <div className="font-mono-code text-base font-semibold text-text leading-snug line-clamp-3 break-words">
            {displayText}
          </div>
        </div>
      )}

      {cfgNode.shape === "io" && (
        <div
          className={`w-full px-4 py-2.5 rounded-xl border -skew-x-6 ${stateBorder} ${stateBg}`}
        >
          <div className="skew-x-6 flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <Terminal className="w-4 h-4 text-[var(--cond-true)] shrink-0 mt-1" />
              <span className="font-mono-code text-base font-medium text-text leading-snug line-clamp-3 break-words">
                {displayText}
              </span>
            </div>
            <span className="font-mono-code text-sm text-text-faint shrink-0">
              L{cfgNode.startLine}
            </span>
          </div>
        </div>
      )}

      {cfgNode.shape === "call" && (
        <div
          className={`w-full px-4 py-2.5 rounded-xl border-2 border-double ${stateBorder} ${stateBg}`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <ArrowUpRight className="w-4 h-4 text-[var(--mem-pointer)] shrink-0 mt-1" />
              <span className="font-mono-code text-base font-semibold text-text leading-snug line-clamp-3 break-words">
                {displayText}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {callStatus && isVisited && (
                <span className="px-2 py-0.5 rounded-full bg-[var(--mem-pointer-bg)] text-[var(--mem-pointer)] font-mono-code text-sm font-semibold">
                  {callStatus}
                </span>
              )}
              <span className="font-mono-code text-sm text-text-faint">
                L{cfgNode.startLine}
              </span>
            </div>
          </div>
        </div>
      )}

      {cfgNode.shape === "statement" && (
        <div
          className={`w-full px-4 py-2.5 rounded-xl border ${stateBorder} ${stateBg}`}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="font-mono-code text-base font-medium text-text leading-snug line-clamp-3 break-words">
              {displayText}
            </span>
            <span className="font-mono-code text-sm text-text-faint shrink-0">
              L{cfgNode.startLine}
            </span>
          </div>
        </div>
      )}

      {visitCount > 1 && cfgNode.shape !== "terminal" && (
        <span className="absolute -top-2.5 -right-2.5 px-2 py-0.5 rounded-full bg-text text-background font-mono-code text-sm font-bold shadow-xs">
          ×{visitCount}
        </span>
      )}

      <Handle type="source" position={Position.Bottom} className="!opacity-0 !w-2 !h-2" />
    </motion.div>
  );

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>{content}</TooltipTrigger>
        <TooltipContent side="right" className="max-w-sm">
          <div className="font-mono-code text-base font-semibold text-text break-words">
            {displayText}
          </div>
          {varSummary && (
            <div className="mt-1 pt-1 border-t border-border font-mono-code text-sm text-text-muted">
              {varSummary}
            </div>
          )}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
