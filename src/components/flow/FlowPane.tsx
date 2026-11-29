"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  useReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Crosshair, AlertCircle } from "lucide-react";
import { Toggle } from "@/components/ui/toggle";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { parseCppClient } from "@/lib/flow/treeSitterLoader";
import { buildProgramCfg, type SyntaxNodeLike } from "@/lib/flow/cfgBuilder";
import { deriveFlowState } from "@/lib/flow/deriveFlowState";
import { useAutoLayout } from "@/lib/flow/useAutoLayout";
import type { ProgramCfg } from "@/lib/flow/types";
import type { TraceStep } from "@/types/trace";
import FlowNode from "./FlowNode";
import FlowEdge from "./FlowEdge";

interface FlowPaneProps {
  code: string;
  steps: TraceStep[];
  stepIndex: number;
  hoveredCodeLine?: number | null;
  onJumpToLine?: (line: number) => void;
}

const nodeTypes = { flowNode: FlowNode };
const edgeTypes = { flowEdge: FlowEdge };

function FlowCanvasInner({
  code,
  steps,
  stepIndex,
  hoveredCodeLine,
  onJumpToLine,
}: FlowPaneProps) {
  const { setCenter, fitView } = useReactFlow();
  const [programCfg, setProgramCfg] = useState<ProgramCfg | null>(null);
  const [hasParseError, setHasParseError] = useState(false);
  const [selectedFn, setSelectedFn] = useState<string>("main");
  const [followActive, setFollowActive] = useState(true);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const tree = await parseCppClient(code);
        if (!tree) {
          setHasParseError(true);
          return;
        }
        const parsed = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
        if (parsed.hasSyntaxError || parsed.functions.length === 0) {
          setHasParseError(true);
        } else {
          setHasParseError(false);
          setProgramCfg(parsed);
          if (!parsed.functions.some((f) => f.name === selectedFn)) {
            const hasMain = parsed.functions.find((f) => f.name === "main");
            setSelectedFn(hasMain ? "main" : parsed.functions[0].name);
          }
        }
      } catch {
        setHasParseError(true);
      }
    }, 240);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [code, selectedFn]);

  const activeCfg = useMemo(() => {
    if (!programCfg || programCfg.functions.length === 0) return null;
    return (
      programCfg.functions.find((f) => f.name === selectedFn) ||
      programCfg.functions[0]
    );
  }, [programCfg, selectedFn]);

  const { nodes: baseNodes, edges: baseEdges } = useAutoLayout(activeCfg);

  const flowState = useMemo(
    () => deriveFlowState(activeCfg, steps, stepIndex),
    [activeCfg, steps, stepIndex]
  );

  // Detect which functions were entered in the trace so call nodes can show "entered" vs "called"
  const enteredFunctions = useMemo(() => {
    const s = new Set<string>();
    for (let i = 0; i <= Math.min(stepIndex, steps.length - 1); i++) {
      const fn = steps[i]?.function;
      if (fn) s.add(fn.split("(")[0]);
    }
    return s;
  }, [steps, stepIndex]);

  const currentStep = steps[stepIndex] || null;
  const varSummary = useMemo(() => {
    if (!currentStep || currentStep.frames.length === 0) return "";
    return currentStep.frames[0].variables
      .slice(0, 5)
      .map((v) => `${v.name}=${v.value}`)
      .join(" · ");
  }, [currentStep]);

  const nodes: Node[] = useMemo(
    () =>
      baseNodes.map((n) => {
        const d = n.data as {
          cfgNode: NonNullable<typeof activeCfg>["nodes"][number];
          dims?: { width: number; height: number };
        };
        const cfgNode = d.cfgNode;
        const isEditorHovered =
          hoveredCodeLine != null &&
          hoveredCodeLine >= cfgNode.startLine &&
          hoveredCodeLine <= cfgNode.endLine;

        let callStatus: "entered" | "called" | null = null;
        if (cfgNode.shape === "call") {
          const match = /([A-Za-z_]\w*)\s*\(/.exec(cfgNode.codeText);
          const callee = match?.[1];
          callStatus = callee && enteredFunctions.has(callee) ? "entered" : "called";
        }

        return {
          ...n,
          data: {
            cfgNode,
            dims: d.dims,
            isActive: flowState.activeNodeId === n.id,
            isEditorHovered,
            visitCount: flowState.visitedCounts[n.id] || 0,
            verdict: flowState.conditionVerdicts[n.id],
            loopIter: flowState.loopIterations[n.id],
            callStatus,
            varSummary,
          },
        };
      }),
    [baseNodes, flowState, hoveredCodeLine, enteredFunctions, varSummary]
  );

  const edges: Edge[] = useMemo(
    () =>
      baseEdges.map((e) => {
        const d = e.data as {
          cfgEdge: NonNullable<typeof activeCfg>["edges"][number];
          isLinear?: boolean;
        };
        const cfgEdge = d.cfgEdge;
        const isTaken = flowState.takenEdgeIds.has(e.id);
        const verdict = flowState.conditionVerdicts[e.source];
        const isDimmed =
          Boolean(verdict) &&
          ((verdict === "true" && cfgEdge.kind === "false") ||
            (verdict === "false" && cfgEdge.kind === "true"));
        return {
          ...e,
          data: {
            cfgEdge,
            isLinear: d.isLinear,
            isTaken,
            isLastActive: flowState.lastActiveEdgeId === e.id,
            isDimmed,
            stepKey: stepIndex,
          },
        };
      }),
    [baseEdges, flowState, stepIndex]
  );

  // Fit on load, source change, and container resize
  useEffect(() => {
    const id = setTimeout(() => {
      fitView({ padding: 0.16, duration: 220, minZoom: 0.72 });
    }, 60);
    return () => clearTimeout(id);
  }, [activeCfg, fitView]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      fitView({ padding: 0.16, duration: 150, minZoom: 0.72 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView]);

  // Smooth camera follow on active node
  useEffect(() => {
    if (!followActive || !flowState.activeNodeId) return;
    const activeNode = nodes.find((n) => n.id === flowState.activeNodeId);
    if (!activeNode) return;
    const w = activeNode.width ?? 320;
    const h = activeNode.height ?? 60;
    setCenter(activeNode.position.x + w / 2, activeNode.position.y + h / 2, {
      zoom: 0.9,
      duration: 260,
    });
  }, [followActive, flowState.activeNodeId, nodes, setCenter]);

  const activeCfgNode = useMemo(
    () => activeCfg?.nodes.find((n) => n.id === flowState.activeNodeId) || null,
    [activeCfg, flowState.activeNodeId]
  );

  return (
    <div ref={containerRef} className="relative flex flex-col h-full bg-background overflow-hidden">
      {/* Simplified Toolbar: Function Select, Follow, Fit */}
      <div className="flex items-center justify-between px-3 py-2 bg-surface border-b border-border gap-2 shrink-0">
        <div className="flex items-center gap-2">
          {programCfg && programCfg.functions.length > 0 && (
            <Select value={selectedFn} onValueChange={setSelectedFn}>
              <SelectTrigger
                aria-label="Select function flowchart"
                className="min-h-[40px] text-base px-3"
              >
                <SelectValue placeholder="Function" />
              </SelectTrigger>
              <SelectContent>
                {programCfg.functions.map((f) => (
                  <SelectItem key={f.name} value={f.name} className="text-base">
                    {f.name}()
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Toggle
            pressed={followActive}
            onPressedChange={setFollowActive}
            aria-label="Follow active node"
            className="min-h-[40px] px-3 text-base"
          >
            <Crosshair className="w-4 h-4" />
            <span>Follow</span>
          </Toggle>
        </div>

        <button
          type="button"
          onClick={() => fitView({ padding: 0.16, duration: 220, minZoom: 0.72 })}
          className="min-h-[40px] px-3.5 rounded-xl border border-border bg-surface-sunken hover:bg-border/60 text-base font-medium text-text-muted cursor-pointer"
        >
          Fit
        </button>
      </div>

      {/* Aria-live region for active flowchart node */}
      <div className="sr-only" aria-live="polite">
        {activeCfgNode
          ? `Now at: ${activeCfgNode.label}, line ${activeCfgNode.startLine}`
          : ""}
      </div>

      {/* Flowchart Canvas */}
      <div className={`relative flex-1 min-h-0 ${hasParseError ? "opacity-55" : ""}`}>
        {hasParseError && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-4 py-2 rounded-full border border-[var(--cond-false-border)] bg-[var(--cond-false-bg)] text-[var(--cond-false)] text-base font-medium shadow-xs">
            <AlertCircle className="w-4 h-4" />
            <span>Fix the compile errors to see the flowchart</span>
          </div>
        )}

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodeClick={(_, node) => {
            const cfgNode = (node.data as { cfgNode?: { startLine: number } })?.cfgNode;
            if (cfgNode?.startLine && onJumpToLine) {
              onJumpToLine(cfgNode.startLine);
            }
          }}
          fitView
          minZoom={0.72}
          maxZoom={1.75}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={24}
            size={1.25}
            color="var(--canvas-dot-grid)"
          />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}

export default function FlowPane(props: FlowPaneProps) {
  return (
    <ReactFlowProvider>
      <FlowCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
