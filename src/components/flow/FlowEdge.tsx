"use client";

import React from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  getStraightPath,
  type EdgeProps,
} from "@xyflow/react";
import type { CfgEdge } from "@/lib/flow/types";

export interface FlowEdgeData extends Record<string, unknown> {
  cfgEdge: CfgEdge;
  isLinear?: boolean;
  isTaken: boolean;
  isLastActive: boolean;
  isDimmed: boolean;
  stepKey?: number;
}

export default function FlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: EdgeProps) {
  const d = data as FlowEdgeData | undefined;
  const cfgEdge = d?.cfgEdge;
  const isTaken = d?.isTaken ?? false;
  const isLastActive = d?.isLastActive ?? false;
  const isDimmed = d?.isDimmed ?? false;
  const isBack = cfgEdge?.kind === "back";
  const isLinear = d?.isLinear ?? false;

  let edgePath = "";
  let labelX = 0;
  let labelY = 0;

  if (isBack) {
    const offset = Math.max(sourceX, targetX) + 185;
    edgePath = `M ${sourceX} ${sourceY} C ${offset} ${sourceY}, ${offset} ${targetY}, ${targetX} ${targetY}`;
    labelX = offset - 16;
    labelY = (sourceY + targetY) / 2;
  } else if (isLinear && Math.abs(sourceX - targetX) < 2) {
    const [p, lx, ly] = getStraightPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
    });
    edgePath = p;
    labelX = lx;
    labelY = ly;
  } else {
    const [p, lx, ly] = getSmoothStepPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      borderRadius: 12,
    });
    edgePath = p;
    labelX = lx;
    labelY = ly;
  }

  const stroke = isLastActive
    ? "var(--flow-edge-active)"
    : isTaken
    ? cfgEdge?.kind === "true"
      ? "var(--cond-true)"
      : cfgEdge?.kind === "false"
      ? "var(--cond-false)"
      : "var(--flow-edge-active)"
    : "var(--flow-edge)";

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke,
          strokeWidth: isLastActive ? 2.75 : isTaken ? 2.25 : 1.5,
          opacity: isDimmed ? 0.32 : 0.95,
          strokeDasharray: isBack && !isTaken ? "5 4" : undefined,
        }}
      />

      {isLastActive && (
        <circle
          key={`${id}-${d?.stepKey ?? 0}`}
          r="5"
          fill="var(--flow-edge-active)"
          className="motion-reduce:hidden"
        >
          <animateMotion
            dur="0.45s"
            begin="0s"
            fill="freeze"
            repeatCount="1"
            path={edgePath}
          />
        </circle>
      )}

      {cfgEdge?.label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: "none",
            }}
            className={`px-2 py-0.5 rounded-full font-mono-code text-sm font-semibold border ${
              isTaken
                ? cfgEdge.kind === "true"
                  ? "bg-[var(--cond-true-bg)] text-[var(--cond-true)] border-[var(--cond-true-border)]"
                  : cfgEdge.kind === "false"
                  ? "bg-[var(--cond-false-bg)] text-[var(--cond-false)] border-[var(--cond-false-border)]"
                  : "bg-accent-soft text-accent-soft-text border-accent/40"
                : "bg-surface text-text-faint border-border"
            } ${isDimmed ? "opacity-40" : ""}`}
          >
            {cfgEdge.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
