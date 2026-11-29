"use client";

import React, { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Code2, GitBranch, Columns2 } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import type {
  CompilerDiagnostic,
  ConditionBlockState,
  ConditionEval,
  FaultInfo,
  TraceStep,
} from "@/types/trace";
import CodePane from "./CodePane";
import ConsoleDrawer from "./ConsoleDrawer";

// Dynamic import so Code-only users never download @xyflow/react or web-tree-sitter
const FlowPane = dynamic(() => import("./flow/FlowPane"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center bg-background text-xs text-text-muted">
      Loading flowchart engine...
    </div>
  ),
});

export type LeftViewMode = "code" | "flow" | "split";

const STORAGE_KEY = "memlens_left_view_mode";

interface LeftStudioPaneProps {
  code: string;
  onChangeCode: (val: string) => void;
  stdin: string;
  onChangeStdin: (val: string) => void;
  breakpoints: number[];
  onToggleBreakpoint: (line: number) => void;
  activeLine: number | null;
  conditionStatus?: "true" | "false" | null;
  conditionState?: ConditionBlockState | null;
  conditionEval?: ConditionEval | null;
  showConditionWalkthrough?: boolean;
  fault: FaultInfo | null | undefined;
  diagnostics: CompilerDiagnostic[];
  rawCompilerOutput: string;
  stdout: string;
  stderr: string;
  steps: TraceStep[];
  stepIndex: number;
}

export default function LeftStudioPane(props: LeftStudioPaneProps) {
  const [viewMode, setViewMode] = useState<LeftViewMode>("code");
  const [hoveredLine, setHoveredLine] = useState<number | null>(null);
  const [jumpTarget, setJumpTarget] = useState<{ line: number; seq: number } | null>(
    null
  );

  // Restore persisted view mode
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === "code" || saved === "flow" || saved === "split") {
        setViewMode(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const updateViewMode = (mode: LeftViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  };

  // Keyboard shortcut: Alt+V to cycle Code -> Flow -> Split
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === "v" || e.key === "V")) {
        e.preventDefault();
        setViewMode((prev) => {
          const next: LeftViewMode =
            prev === "code" ? "flow" : prev === "flow" ? "split" : "code";
          try {
            window.localStorage.setItem(STORAGE_KEY, next);
          } catch {
            // ignore
          }
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleJumpToLine = (line: number) => {
    setJumpTarget((prev) => ({ line, seq: (prev?.seq || 0) + 1 }));
    if (viewMode === "flow") {
      updateViewMode("split");
    }
  };

  return (
    <div className="flex flex-col h-full bg-surface rounded-3xl border border-border shadow-sm overflow-hidden theme-surface">
      {/* Top View Mode Tabs (Code | Flow | Split) */}
      <div className="flex items-center justify-between px-3 py-2 bg-surface-sunken/70 border-b border-border shrink-0">
        <Tabs
          value={viewMode}
          onValueChange={(v) => updateViewMode(v as LeftViewMode)}
        >
          <TabsList aria-label="Left pane view mode">
            <TabsTrigger value="code" className="gap-2 min-h-[40px] px-3.5 text-base">
              <Code2 className="w-4 h-4" />
              <span>Code</span>
            </TabsTrigger>
            <TabsTrigger value="flow" className="gap-2 min-h-[40px] px-3.5 text-base">
              <GitBranch className="w-4 h-4" />
              <span>Flow</span>
            </TabsTrigger>
            <TabsTrigger value="split" className="gap-2 min-h-[40px] px-3.5 text-base">
              <Columns2 className="w-4 h-4" />
              <span>Split</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <span className="text-base text-text-faint font-mono-code hidden sm:inline">
          Alt+V
        </span>
      </div>

      {/* Main View Content */}
      <div className="flex-1 min-h-0">
        {viewMode === "code" && (
          <CodePane
            code={props.code}
            onChangeCode={props.onChangeCode}
            stdin={props.stdin}
            onChangeStdin={props.onChangeStdin}
            breakpoints={props.breakpoints}
            onToggleBreakpoint={props.onToggleBreakpoint}
            activeLine={props.activeLine}
            conditionStatus={props.conditionStatus}
            conditionState={props.conditionState}
            conditionEval={props.conditionEval}
            showConditionWalkthrough={props.showConditionWalkthrough}
            fault={props.fault}
            diagnostics={props.diagnostics}
            rawCompilerOutput={props.rawCompilerOutput}
            stdout={props.stdout}
            stderr={props.stderr}
            hideConsole
            jumpTarget={jumpTarget}
            onHoverLine={setHoveredLine}
          />
        )}

        {viewMode === "flow" && (
          <FlowPane
            code={props.code}
            steps={props.steps}
            stepIndex={props.stepIndex}
            hoveredCodeLine={hoveredLine}
            onJumpToLine={handleJumpToLine}
          />
        )}

        {viewMode === "split" && (
          <ResizablePanelGroup orientation="vertical">
            <ResizablePanel defaultSize={46} minSize={20}>
              <FlowPane
                code={props.code}
                steps={props.steps}
                stepIndex={props.stepIndex}
                hoveredCodeLine={hoveredLine}
                onJumpToLine={handleJumpToLine}
              />
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel defaultSize={54} minSize={20}>
              <CodePane
                code={props.code}
                onChangeCode={props.onChangeCode}
                stdin={props.stdin}
                onChangeStdin={props.onChangeStdin}
                breakpoints={props.breakpoints}
                onToggleBreakpoint={props.onToggleBreakpoint}
                activeLine={props.activeLine}
                conditionStatus={props.conditionStatus}
                conditionState={props.conditionState}
                conditionEval={props.conditionEval}
                showConditionWalkthrough={props.showConditionWalkthrough}
                fault={props.fault}
                diagnostics={props.diagnostics}
                rawCompilerOutput={props.rawCompilerOutput}
                stdout={props.stdout}
                stderr={props.stderr}
                hideConsole
                jumpTarget={jumpTarget}
                onHoverLine={setHoveredLine}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        )}
      </div>

      {/* Persistent Input (cin) Drawer below in every mode */}
      <ConsoleDrawer
        stdin={props.stdin}
        onChangeStdin={props.onChangeStdin}
        fault={props.fault}
        rawCompilerOutput={props.rawCompilerOutput}
      />
    </div>
  );
}
