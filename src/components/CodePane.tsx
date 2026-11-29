"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "next-themes";
import Editor, { OnMount } from "@monaco-editor/react";
import { Minus, Plus } from "lucide-react";
import type {
  CompilerDiagnostic,
  ConditionBlockState,
  ConditionEval,
  FaultInfo,
} from "@/types/trace";
import { extractGutterControlArrows } from "@/lib/flow/codeGutterArrows";
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  getMonacoThemeName,
} from "@/lib/theme-colors";
import ConditionCard from "./ConditionCard";
import ConsoleDrawer from "./ConsoleDrawer";

type MonacoEditorInstance = Parameters<OnMount>[0];
type MonacoApi = Parameters<OnMount>[1];

interface CodePaneProps {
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
  hideConsole?: boolean;
  jumpTarget?: { line: number; seq: number } | null;
  onHoverLine?: (line: number | null) => void;
}

export default function CodePane({
  code,
  onChangeCode,
  stdin,
  onChangeStdin,
  breakpoints,
  onToggleBreakpoint,
  activeLine,
  conditionStatus,
  conditionState,
  conditionEval,
  showConditionWalkthrough = true,
  fault,
  diagnostics,
  rawCompilerOutput,
  stdout,
  stderr,
  hideConsole = false,
  jumpTarget,
  onHoverLine,
}: CodePaneProps) {
  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const decorationsRef = useRef<string[]>([]);
  const viewZoneIdRef = useRef<string | null>(null);
  const [viewZoneNode, setViewZoneNode] = useState<HTMLDivElement | null>(null);
  const [fontSize, setFontSize] = useState<number>(18);
  const [editorReady, setEditorReady] = useState<boolean>(false);
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem("memlens_editor_font_size"));
      if (saved >= 12 && saved <= 28) setFontSize(saved);
    } catch {
      // ignore
    }
  }, []);

  const updateFontSize = useCallback((next: number | ((prev: number) => number)) => {
    setFontSize((prev) => {
      const val = typeof next === "function" ? next(prev) : next;
      const clamped = Math.min(28, Math.max(12, val));
      try {
        window.localStorage.setItem("memlens_editor_font_size", String(clamped));
      } catch {
        // ignore
      }
      return clamped;
    });
  }, []);

  const gutterArrows = useMemo(() => extractGutterControlArrows(code), [code]);
  const [gutterSvgItems, setGutterSvgItems] = useState<{
    height: number;
    pointerY: number | null;
    paths: Array<{ id: string; d: string; color: string; active: boolean }>;
  }>({ height: 0, pointerY: null, paths: [] });

  const syncGutterOverlay = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const scrollTop = editor.getScrollTop();
    const layout = editor.getLayoutInfo();
    const height = layout.height;
    const lineHeight = 20;

    const getLineY = (ln: number) => editor.getTopForLineNumber(ln) - scrollTop + lineHeight / 2;

    const pointerY =
      activeLine && activeLine > 0 ? getLineY(activeLine) : null;

    const paths: Array<{ id: string; d: string; color: string; active: boolean }> = [];
    for (const arr of gutterArrows) {
      const y1 = getLineY(arr.fromLine);
      const y2 = getLineY(arr.toLine);
      if (Math.max(y1, y2) < -30 || Math.min(y1, y2) > height + 30) continue;

      const isActive =
        (activeLine === arr.fromLine || activeLine === arr.toLine) ||
        (conditionState != null &&
          (conditionState.conditionLine === arr.fromLine ||
            conditionState.conditionLine === arr.toLine));

      if (arr.kind === "loop-back") {
        const d = `M 22 ${y1} C 4 ${y1}, 4 ${y2}, 22 ${y2}`;
        paths.push({
          id: arr.id,
          d,
          color: isActive ? "var(--arrow-control)" : "var(--flow-edge)",
          active: isActive,
        });
      } else {
        const d = `M 22 ${y1} C 10 ${y1}, 10 ${y2}, 22 ${y2}`;
        paths.push({
          id: arr.id,
          d,
          color: isActive ? "var(--arrow-pointer)" : "var(--flow-edge)",
          active: isActive,
        });
      }
    }

    setGutterSvgItems({
      height,
      pointerY: pointerY !== null && pointerY >= -20 && pointerY <= height + 20 ? pointerY : null,
      paths,
    });
  }, [activeLine, conditionState, gutterArrows]);

  useEffect(() => {
    syncGutterOverlay();
  }, [syncGutterOverlay, editorReady]);

  // Switch Monaco theme imperatively without remount or flicker
  useEffect(() => {
    if (!editorReady || !monacoRef.current) return;
    monacoRef.current.editor.setTheme(getMonacoThemeName(resolvedTheme));
  }, [resolvedTheme, editorReady]);

  useEffect(() => {
    if (!jumpTarget || !editorRef.current) return;
    editorRef.current.revealLineInCenter(jumpTarget.line);
    editorRef.current.setPosition({ lineNumber: jumpTarget.line, column: 1 });
  }, [jumpTarget]);

  // Support Ctrl++ / Ctrl+= / Ctrl+- / Ctrl+0 to zoom editor font
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        updateFontSize((s) => s + 1);
      } else if (e.key === "-") {
        e.preventDefault();
        updateFontSize((s) => s - 1);
      } else if (e.key === "0") {
        e.preventDefault();
        updateFontSize(18);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [updateFontSize]);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    const stripHash = (hex: string) => hex.replace(/^#/, "");

    const buildMonacoRules = (p: typeof LIGHT_PALETTE) => [
      { token: "comment", foreground: stripHash(p.codeComment), fontStyle: "italic" },
      { token: "keyword", foreground: stripHash(p.codeKeyword), fontStyle: "bold" },
      { token: "type", foreground: stripHash(p.codeType) },
      { token: "number", foreground: stripHash(p.codeNumber) },
      { token: "string", foreground: stripHash(p.codeString) },
      { token: "function", foreground: stripHash(p.codeFunction) },
      { token: "operator", foreground: stripHash(p.codeOperator) },
      { token: "preproc", foreground: stripHash(p.codeKeyword) },
    ];

    monaco.editor.defineTheme("memlens-warm-paper", {
      base: "vs",
      inherit: true,
      rules: buildMonacoRules(LIGHT_PALETTE),
      colors: {
        "editor.background": LIGHT_PALETTE.codeBg,
        "editor.foreground": LIGHT_PALETTE.text,
        "editor.lineHighlightBackground": LIGHT_PALETTE.codeLineHighlight,
        "editorGutter.background": LIGHT_PALETTE.codeGutter,
        "editorLineNumber.foreground": LIGHT_PALETTE.textFaint,
        "editorLineNumber.activeForeground": LIGHT_PALETTE.accent,
        "editorCursor.foreground": LIGHT_PALETTE.accent,
        "editor.selectionBackground": LIGHT_PALETTE.codeSelection,
        "editorIndentGuide.background1": LIGHT_PALETTE.border,
        "editorBracketMatch.background": LIGHT_PALETTE.accentSoft,
        "editorBracketMatch.border": LIGHT_PALETTE.accent,
        "editor.findMatchBackground": LIGHT_PALETTE.accentSoft,
      },
    });

    monaco.editor.defineTheme("memlens-dark", {
      base: "vs-dark",
      inherit: true,
      rules: buildMonacoRules(DARK_PALETTE),
      colors: {
        "editor.background": DARK_PALETTE.codeBg,
        "editor.foreground": DARK_PALETTE.text,
        "editor.lineHighlightBackground": DARK_PALETTE.codeLineHighlight,
        "editorGutter.background": DARK_PALETTE.codeGutter,
        "editorLineNumber.foreground": DARK_PALETTE.textFaint,
        "editorLineNumber.activeForeground": DARK_PALETTE.accent,
        "editorCursor.foreground": DARK_PALETTE.accent,
        "editor.selectionBackground": DARK_PALETTE.codeSelection,
        "editorIndentGuide.background1": DARK_PALETTE.border,
        "editorBracketMatch.background": DARK_PALETTE.accentSoft,
        "editorBracketMatch.border": DARK_PALETTE.accent,
        "editor.findMatchBackground": DARK_PALETTE.accentSoft,
      },
    });

    monaco.editor.setTheme(getMonacoThemeName(resolvedTheme));
    setEditorReady(true);

    editor.onDidScrollChange(() => syncGutterOverlay());
    editor.onDidLayoutChange(() => syncGutterOverlay());
    editor.onDidChangeModelContent(() => syncGutterOverlay());

    editor.onMouseMove((e) => {
      if (onHoverLine) {
        onHoverLine(e.target.position?.lineNumber ?? null);
      }
    });
    editor.onMouseLeave(() => {
      if (onHoverLine) onHoverLine(null);
    });

    editor.onMouseDown((e) => {
      if (
        e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
      ) {
        const ln = e.target.position?.lineNumber;
        if (ln) onToggleBreakpoint(ln);
      }
    });
  };

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    const newDecorations: Parameters<MonacoEditorInstance["deltaDecorations"]>[1] = [];

    for (const bp of breakpoints) {
      newDecorations.push({
        range: new monaco.Range(bp, 1, bp, 1),
        options: {
          isWholeLine: false,
          glyphMarginClassName: "memlens-breakpoint-glyph",
          glyphMarginHoverMessage: { value: `Breakpoint at line ${bp}` },
        },
      });
    }

    if (fault?.line && fault.line > 0) {
      newDecorations.push({
        range: new monaco.Range(fault.line, 1, fault.line, 1),
        options: {
          isWholeLine: true,
          className: "memlens-fault-line",
        },
      });
      editor.revealLineInCenter(fault.line);
    } else {
      if (conditionState) {
        const model = editor.getModel();
        const maxLine = model ? model.getLineCount() : Number.MAX_SAFE_INTEGER;
        const isTrue = conditionState.status === "true";

        if (
          conditionState.blockStartLine > 0 &&
          conditionState.blockEndLine >= conditionState.blockStartLine &&
          conditionState.blockStartLine <= maxLine
        ) {
          const endLine = Math.min(conditionState.blockEndLine, maxLine);
          newDecorations.push({
            range: new monaco.Range(conditionState.blockStartLine, 1, endLine, 1),
            options: {
              isWholeLine: true,
              className: isTrue ? "memlens-block-true" : "memlens-block-false",
            },
          });
        }

        if (
          conditionState.dimmedStartLine &&
          conditionState.dimmedEndLine &&
          conditionState.dimmedStartLine > 0 &&
          conditionState.dimmedEndLine >= conditionState.dimmedStartLine &&
          conditionState.dimmedStartLine <= maxLine
        ) {
          const dimEnd = Math.min(conditionState.dimmedEndLine, maxLine);
          newDecorations.push({
            range: new monaco.Range(conditionState.dimmedStartLine, 1, dimEnd, 1),
            options: {
              isWholeLine: true,
              className: "memlens-block-dimmed",
            },
          });
        }

        if (
          conditionState.conditionLine > 0 &&
          conditionState.conditionLine <= maxLine
        ) {
          const maxCol = model
            ? model.getLineMaxColumn(conditionState.conditionLine)
            : 1;
          newDecorations.push({
            range: new monaco.Range(
              conditionState.conditionLine,
              maxCol,
              conditionState.conditionLine,
              maxCol
            ),
            options: {
              after: {
                content: isTrue ? "  ✓ TRUE" : "  ✗ FALSE",
                inlineClassName: isTrue
                  ? "memlens-inline-true"
                  : "memlens-inline-false",
              },
            },
          });
        }
      }

      if (activeLine && activeLine > 0) {
        const lineClass =
          conditionStatus === "true"
            ? "memlens-cond-true"
            : conditionStatus === "false"
            ? "memlens-cond-false"
            : "memlens-active-line";
        newDecorations.push({
          range: new monaco.Range(activeLine, 1, activeLine, 1),
          options: {
            isWholeLine: true,
            className: lineClass,
          },
        });
        editor.setPosition({ lineNumber: activeLine, column: 1 });
        editor.revealLineInCenterIfOutsideViewport(activeLine);
      }
    }

    decorationsRef.current = editor.deltaDecorations(
      decorationsRef.current,
      newDecorations
    );
  }, [activeLine, breakpoints, fault, conditionStatus, conditionState, editorReady]);

  // Manage Monaco ViewZone for the inline Condition Walkthrough card
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !editorReady) return;

    const activeCond = showConditionWalkthrough ? conditionEval : null;
    if (!activeCond || activeCond.line <= 0) {
      if (viewZoneIdRef.current) {
        const oldId = viewZoneIdRef.current;
        editor.changeViewZones((accessor) => {
          accessor.removeZone(oldId);
        });
        viewZoneIdRef.current = null;
      }
      setViewZoneNode(null);
      return;
    }

    const domNode = document.createElement("div");
    domNode.style.zIndex = "20";
    domNode.style.pointerEvents = "auto";

    const heightInPx = 50;

    editor.changeViewZones((accessor) => {
      if (viewZoneIdRef.current) {
        accessor.removeZone(viewZoneIdRef.current);
      }
      viewZoneIdRef.current = accessor.addZone({
        afterLineNumber: activeCond.line,
        heightInPx,
        domNode,
      });
    });

    setViewZoneNode(domNode);
    editor.revealLineInCenterIfOutsideViewport(activeCond.line);

    return () => {
      if (viewZoneIdRef.current) {
        const oldId = viewZoneIdRef.current;
        editor.changeViewZones((accessor) => {
          accessor.removeZone(oldId);
        });
        viewZoneIdRef.current = null;
      }
    };
  }, [conditionEval, showConditionWalkthrough, editorReady]);

  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel();
    if (!model) return;

    const markers: Parameters<MonacoApi["editor"]["setModelMarkers"]>[2] = diagnostics.map(
      (d) => ({
        startLineNumber: Math.max(1, d.line),
        startColumn: Math.max(1, d.column),
        endLineNumber: Math.max(1, d.line),
        endColumn: Math.max(2, d.column + 8),
        message: d.message,
        severity:
          d.severity === "error"
            ? monaco.MarkerSeverity.Error
            : monaco.MarkerSeverity.Warning,
      })
    );
    monaco.editor.setModelMarkers(model, "g++", markers);
  }, [diagnostics]);

  return (
    <div
      className={
        hideConsole
          ? "flex flex-col h-full bg-surface overflow-hidden"
          : "flex flex-col h-full bg-surface rounded-3xl border border-border shadow-sm overflow-hidden"
      }
    >
      {/* Editor Header */}
      <div className="flex items-center justify-between px-4 py-2 bg-surface-sunken/70 border-b border-border text-base">
        <div className="flex items-center gap-2.5">
          <span className="px-3 py-0.5 rounded-full bg-accent-soft text-accent-soft-text font-mono-code font-semibold">
            main.cpp
          </span>
          {breakpoints.length > 0 && (
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--mem-warn-bg)] text-[var(--mem-warn)] font-mono-code font-semibold">
              {breakpoints.length} BP
            </span>
          )}
        </div>

        {/* Font size controls (also Ctrl++ / Ctrl+-) */}
        <div className="flex items-center gap-1.5" title="Font Size (Ctrl++ / Ctrl+-)">
          <button
            type="button"
            onClick={() => updateFontSize((s) => s - 1)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface hover:bg-surface-sunken text-text-muted cursor-pointer"
            title="Decrease font (Ctrl+-)"
          >
            <Minus className="w-4 h-4" />
          </button>
          <span className="font-mono-code text-base text-text-muted w-12 text-center">
            {fontSize}px
          </span>
          <button
            type="button"
            onClick={() => updateFontSize((s) => s + 1)}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface hover:bg-surface-sunken text-text-muted cursor-pointer"
            title="Increase font (Ctrl++)"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Monaco Code Editor + Control-Flow Gutter SVG Strip */}
      <div className="flex-1 min-h-0 flex relative">
        <div
          className="w-7 shrink-0 bg-[var(--code-gutter)] border-r border-border relative overflow-hidden pointer-events-none"
          aria-hidden="true"
        >
          <svg
            width="28"
            height={gutterSvgItems.height || 400}
            className="block"
          >
            <defs>
              <marker
                id="gutter-arrow-active"
                viewBox="0 0 8 8"
                refX="6"
                refY="4"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--arrow-control)" />
              </marker>
              <marker
                id="gutter-arrow-muted"
                viewBox="0 0 8 8"
                refX="6"
                refY="4"
                markerWidth="5"
                markerHeight="5"
                orient="auto"
              >
                <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--flow-edge)" />
              </marker>
            </defs>

            {gutterSvgItems.paths.map((p) => (
              <path
                key={p.id}
                d={p.d}
                fill="none"
                stroke={p.color}
                strokeWidth={p.active ? 2 : 1.25}
                markerEnd={p.active ? "url(#gutter-arrow-active)" : "url(#gutter-arrow-muted)"}
                opacity={p.active ? 1 : 0.75}
              />
            ))}

            {gutterSvgItems.pointerY !== null && (
              <polygon
                points={`6,${gutterSvgItems.pointerY - 4} 16,${gutterSvgItems.pointerY} 6,${gutterSvgItems.pointerY + 4}`}
                fill="var(--arrow-control)"
              />
            )}
          </svg>
        </div>

        <div className="flex-1 min-w-0 relative">
          {viewZoneNode &&
            showConditionWalkthrough &&
            conditionEval &&
            createPortal(
              <ConditionCard conditionEval={conditionEval} />,
              viewZoneNode
            )}
          <Editor
            height="100%"
            defaultLanguage="cpp"
            value={code}
            onChange={(v) => onChangeCode(v ?? "")}
            onMount={handleMount}
            options={{
              fontSize,
              lineHeight: Math.round(fontSize * 1.6),
              fontFamily: "var(--font-jetbrains-mono), monospace",
              fontLigatures: false,
              minimap: { enabled: false },
              glyphMargin: true,
              lineNumbersMinChars: 3,
              scrollBeyondLastLine: false,
              automaticLayout: true,
              padding: { top: 12, bottom: 12 },
              renderLineHighlight: "line",
              tabSize: 4,
            }}
          />
        </div>
      </div>

      {!hideConsole && (
        <ConsoleDrawer
          stdin={stdin}
          onChangeStdin={onChangeStdin}
          fault={fault}
          rawCompilerOutput={rawCompilerOutput}
        />
      )}
    </div>
  );
}
