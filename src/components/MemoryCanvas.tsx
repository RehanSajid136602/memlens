"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Sparkles,
  AlertOctagon,
  Layers,
  Move,
} from "lucide-react";
import type { HeapBlock, StackFrame, StackVariable, TraceStep } from "@/types/trace";
import type { OutputViewState } from "@/lib/traceSelectors";
import OutputCard from "./OutputCard";

interface MemoryCanvasProps {
  step: TraceStep | null;
  currentLine: number | null;
  output: OutputViewState;
  storyText: string;
  conditionStatus?: "true" | "false" | null;
  showConditionWalkthrough?: boolean;
  isLoading: boolean;
}

interface ArrowEdge {
  id: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  isDangling: boolean;
  isModified: boolean;
  isCondRead?: boolean;
  condResult?: boolean;
}

function shortAddr(addr: string | null | undefined): string {
  if (!addr || addr === "0x0" || addr === "nullptr") return "nullptr";
  if (addr.length > 10) return `0x…${addr.slice(-6)}`;
  return addr;
}

function layoutHeapColumns(heap: HeapBlock[]): HeapBlock[][] {
  if (heap.length === 0) return [];
  const byAddr = new Map<string, HeapBlock>();
  const inDegree = new Map<string, number>();

  for (const b of heap) {
    byAddr.set(b.address, b);
    inDegree.set(b.address, 0);
  }

  for (const b of heap) {
    for (const f of b.fields || []) {
      if (f.isPointer && f.pointerTarget && byAddr.has(f.pointerTarget)) {
        if (f.pointerTarget !== b.address) {
          inDegree.set(f.pointerTarget, (inDegree.get(f.pointerTarget) || 0) + 1);
        }
      }
    }
  }

  const roots = heap.filter((b) => (inDegree.get(b.address) || 0) === 0);
  const visited = new Set<string>();
  const depthMap = new Map<string, number>();
  const queue: Array<{ addr: string; depth: number }> = [];

  for (const r of roots.length > 0 ? roots : [heap[0]]) {
    queue.push({ addr: r.address, depth: 0 });
    visited.add(r.address);
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    depthMap.set(cur.addr, cur.depth);
    const blk = byAddr.get(cur.addr);
    if (!blk) continue;
    for (const f of blk.fields || []) {
      if (
        f.isPointer &&
        f.pointerTarget &&
        byAddr.has(f.pointerTarget) &&
        !visited.has(f.pointerTarget)
      ) {
        visited.add(f.pointerTarget);
        queue.push({ addr: f.pointerTarget, depth: cur.depth + 1 });
      }
    }
  }

  for (const b of heap) {
    if (!depthMap.has(b.address)) depthMap.set(b.address, 0);
  }

  const maxDepth = Math.max(...Array.from(depthMap.values()), 0);
  const cols: HeapBlock[][] = Array.from({ length: maxDepth + 1 }, () => []);
  for (const b of heap) {
    cols[depthMap.get(b.address) || 0].push(b);
  }
  return cols;
}

export default function MemoryCanvas({
  step,
  currentLine,
  output,
  storyText,
  conditionStatus,
  showConditionWalkthrough = true,
  isLoading,
}: MemoryCanvasProps) {
  const worldRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 16, y: 12 });
  const [isPanning, setIsPanning] = useState(false);
  const [expandedFrames, setExpandedFrames] = useState<Record<string, boolean>>({});
  const activeFrameRef = useRef<HTMLDivElement | null>(null);
  const panStartRef = useRef({ x: 0, y: 0 });

  // Individual draggable card offsets keyed by cardId
  const [cardOffsets, setCardOffsets] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const dragStateRef = useRef<{
    cardId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const [arrows, setArrows] = useState<ArrowEdge[]>([]);

  const modifiedSet = useMemo(
    () => new Set(step?.modifiedAddresses || []),
    [step?.modifiedAddresses]
  );

  const freedSet = useMemo(() => {
    const s = new Set<string>();
    for (const h of step?.heap || []) {
      if (h.state === "freed") s.add(h.address);
    }
    return s;
  }, [step?.heap]);

  const heapCols = useMemo(() => layoutHeapColumns(step?.heap || []), [step?.heap]);

  const recomputeArrows = useCallback(() => {
    const world = worldRef.current;
    if (!world || !step) {
      setArrows([]);
      return;
    }

    const worldRect = world.getBoundingClientRect();
    const scale = zoom || 1;

    const targetCenters = new Map<string, { x: number; y: number }>();
    const targets = world.querySelectorAll<HTMLElement>("[data-block-addr]");
    targets.forEach((el) => {
      const addr = el.dataset.blockAddr;
      if (!addr || addr === "0x0") return;
      const r = el.getBoundingClientRect();
      targetCenters.set(addr, {
        x: (r.left - worldRect.left) / scale,
        y: (r.top + r.height / 2 - worldRect.top) / scale,
      });
    });

    const edges: ArrowEdge[] = [];
    const sources = world.querySelectorAll<HTMLElement>("[data-ptr-target]");
    sources.forEach((el, idx) => {
      const targetAddr = el.dataset.ptrTarget;
      const srcAddr = el.dataset.srcAddr || "";
      if (!targetAddr || targetAddr === "0x0" || targetAddr === "nullptr") return;

      const dst = targetCenters.get(targetAddr);
      if (!dst) return;

      const sr = el.getBoundingClientRect();
      const fromX = (sr.right - worldRect.left) / scale;
      const fromY = (sr.top + sr.height / 2 - worldRect.top) / scale;

      edges.push({
        id: `${srcAddr}-${targetAddr}-${idx}`,
        fromX,
        fromY,
        toX: dst.x,
        toY: dst.y,
        isDangling: freedSet.has(targetAddr),
        isModified: modifiedSet.has(srcAddr) || modifiedSet.has(targetAddr),
      });
    });

    // Condition-read animated connector from top condition badge to exact read cell
    const condBadge = world.querySelector<HTMLElement>("[data-cond-origin='true']");
    const readTargets = world.querySelectorAll<HTMLElement>("[data-cond-read-cell='true']");
    if (condBadge && readTargets.length > 0) {
      const br = condBadge.getBoundingClientRect();
      const fromX = (br.left + br.width / 2 - worldRect.left) / scale;
      const fromY = (br.bottom - worldRect.top) / scale;
      readTargets.forEach((cellEl, idx) => {
        const cr = cellEl.getBoundingClientRect();
        const toX = (cr.left + cr.width / 2 - worldRect.left) / scale;
        const toY = (cr.top - worldRect.top) / scale;
        edges.push({
          id: `cond-read-${idx}`,
          fromX,
          fromY,
          toX,
          toY,
          isDangling: false,
          isModified: false,
          isCondRead: true,
          condResult: cellEl.dataset.condResult === "true",
        });
      });
    }

    setArrows(edges);
  }, [step, zoom, freedSet, modifiedSet, cardOffsets]);

  useLayoutEffect(() => {
    recomputeArrows();
  }, [recomputeArrows]);

  useEffect(() => {
    const onResize = () => recomputeArrows();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [recomputeArrows]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.08 : -0.08;
    setZoom((z) => Math.min(1.8, Math.max(0.45, Number((z + delta).toFixed(2)))));
  };

  const handleViewportMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || dragStateRef.current) return;
    setIsPanning(true);
    panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const handleViewportMouseMove = (e: React.MouseEvent) => {
    if (dragStateRef.current) {
      const { cardId, startClientX, startClientY, origX, origY } =
        dragStateRef.current;
      const dx = (e.clientX - startClientX) / zoom;
      const dy = (e.clientY - startClientY) / zoom;
      setCardOffsets((prev) => ({
        ...prev,
        [cardId]: { x: origX + dx, y: origY + dy },
      }));
      return;
    }
    if (!isPanning) return;
    setPan({
      x: e.clientX - panStartRef.current.x,
      y: e.clientY - panStartRef.current.y,
    });
  };

  const handleViewportMouseUp = () => {
    dragStateRef.current = null;
    setIsPanning(false);
  };

  const startCardDrag = (cardId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const cur = cardOffsets[cardId] || { x: 0, y: 0 };
    dragStateRef.current = {
      cardId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: cur.x,
      origY: cur.y,
    };
  };

  const resetView = () => {
    setZoom(1);
    setPan({ x: 16, y: 12 });
    setCardOffsets({});
  };

  // Auto-scroll active frame into view
  useEffect(() => {
    if (activeFrameRef.current) {
      activeFrameRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [step?.step]);

  const activeCond = showConditionWalkthrough ? step?.conditionEval ?? null : null;

  const readVarSet = useMemo(
    () => new Set(activeCond?.readVars || []),
    [activeCond]
  );

  const renderVariableTile = (v: StackVariable, frameKey: string) => {
    const isMod = modifiedSet.has(v.address);
    const isRead = !isMod && readVarSet.has(v.name);
    const isRef = v.isReference;
    const isPtr = v.isPointer;

    if (v.kind === "array" && v.elements) {
      return (
        <div
          key={`${frameKey}-${v.name}`}
          data-block-addr={v.address}
          className={`col-span-2 rounded-3xl border p-3.5 bg-surface shadow-xs transition-all ${
            isMod
              ? "border-[var(--mem-updated)] ring-2 ring-[var(--mem-updated)]/20 pulse-modified"
              : "border-border"
          }`}
        >
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-sm text-text">{v.name}</span>
              <span className="px-2 py-0.5 rounded-full bg-[var(--mem-type-pill)] text-[var(--mem-type-pill-text)] font-mono-code text-[11px] font-medium">
                {v.type}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-[var(--mem-address-chip)] text-text-muted font-mono-code text-[10px]">
              {shortAddr(v.address)}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {v.elements.map((el) => {
              const elMod = modifiedSet.has(el.address);
              const readCell = activeCond?.readCells?.find(
                (rc) =>
                  (rc.address && rc.address !== "0x0" && rc.address === el.address) ||
                  (rc.varName === v.name && rc.index === el.index)
              );
              const cellRingClass = elMod
                ? "border-[var(--mem-updated)] bg-accent-soft"
                : readCell
                ? activeCond?.result
                  ? "border-[var(--cond-true)] bg-[var(--cond-true-bg)] ring-2 ring-[var(--cond-true)]/35"
                  : "border-[var(--cond-false)] bg-[var(--cond-false-bg)] ring-2 ring-[var(--cond-false)]/35"
                : "border-border bg-[var(--mem-array-cell)]";

              return (
                <div
                  key={el.index}
                  data-block-addr={el.address}
                  data-ptr-target={el.isPointer ? el.pointerTarget || "" : undefined}
                  data-src-addr={el.address}
                  data-cond-read-cell={readCell ? "true" : undefined}
                  data-cond-result={readCell ? String(Boolean(activeCond?.result)) : undefined}
                  className={`relative rounded-2xl border p-2 text-center transition-all ${cellRingClass}`}
                >
                  {readCell && (
                    <span
                      className={`absolute -top-2.5 left-1/2 -translate-x-1/2 px-1.5 py-0.2 rounded-full font-mono-code text-[9px] font-bold whitespace-nowrap shadow-xs text-white ${
                        activeCond?.result
                          ? "bg-[var(--cond-true)]"
                          : "bg-[var(--cond-false)]"
                      }`}
                    >
                      {v.name}[{el.index}] = {el.value}
                    </span>
                  )}
                  <div className="text-[10px] font-mono-code text-text-faint">
                    [{el.index}]
                  </div>
                  <div className="font-mono-code text-sm font-bold text-text truncate mt-0.5">
                    {el.value}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (v.kind === "struct" && v.fields) {
      return (
        <div
          key={`${frameKey}-${v.name}`}
          data-block-addr={v.address}
          className={`col-span-2 rounded-3xl border p-3.5 bg-surface shadow-xs transition-all ${
            isMod
              ? "border-[var(--mem-updated)] ring-2 ring-[var(--mem-updated)]/20 pulse-modified"
              : "border-border"
          }`}
        >
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-sm text-text">{v.name}</span>
              <span className="px-2 py-0.5 rounded-full bg-[var(--mem-pointer-bg)] text-[var(--mem-pointer)] font-mono-code text-[11px] font-medium">
                {v.type}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-[var(--mem-address-chip)] text-text-muted font-mono-code text-[10px]">
              {shortAddr(v.address)}
            </span>
          </div>
          <div className="space-y-1.5">
            {v.fields.map((f, idx) => (
              <div
                key={`${f.name}-${idx}`}
                data-ptr-target={f.isPointer ? f.pointerTarget || "" : undefined}
                data-src-addr={f.address}
                className="flex items-center justify-between px-3 py-1.5 rounded-2xl bg-[var(--mem-array-cell)] border border-border text-xs font-mono-code"
              >
                <span className={f.isVptr ? "text-[var(--mem-warn)] font-semibold" : "text-text-muted"}>
                  {f.name}
                </span>
                <span className={f.isPointer ? "text-[var(--mem-pointer)] font-semibold" : "text-text font-semibold"}>
                  {f.isPointer ? shortAddr(f.pointerTarget) : f.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    const displayVal = isPtr ? shortAddr(v.pointerTarget) : v.value;

    return (
      <div
        key={`${frameKey}-${v.name}`}
        data-block-addr={isRef ? undefined : v.address}
        data-ptr-target={isPtr ? v.pointerTarget || "" : undefined}
        data-src-addr={v.address}
        className={`rounded-3xl border p-3.5 min-h-[118px] flex flex-col justify-between bg-surface shadow-xs transition-all ${
          isMod
            ? "border-[var(--mem-updated)] ring-2 ring-[var(--mem-updated)]/20 pulse-modified"
            : isRead
            ? "border-[var(--mem-pointer)]/65 ring-2 ring-[var(--mem-pointer)]/20"
            : isRef
            ? "border-dashed border-[var(--mem-pointer)] bg-[var(--mem-pointer-bg)]"
            : "border-border"
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 min-w-0">
            <span className="font-semibold text-sm text-text truncate">
              {v.name}
            </span>
            {isRead && (
              <span className="px-1.5 py-0.2 rounded-full bg-[var(--mem-pointer-bg)] text-[var(--mem-pointer)] font-mono-code text-[9px] font-semibold">
                read
              </span>
            )}
          </div>
          <span
            className={`px-2 py-0.5 rounded-full font-mono-code text-[10px] font-medium shrink-0 ${
              isPtr
                ? "bg-accent-soft text-accent-soft-text"
                : isRef
                ? "bg-[var(--mem-pointer-bg)] text-[var(--mem-pointer)]"
                : "bg-[var(--mem-type-pill)] text-[var(--mem-type-pill-text)]"
            }`}
          >
            {v.type}
          </span>
        </div>

        <div className="my-2 text-center">
          <div
            className={`font-mono-code font-bold tracking-tight truncate ${
              isPtr ? "text-sm" : "text-xl"
            } ${
              isPtr
                ? v.pointerTarget && freedSet.has(v.pointerTarget)
                  ? "text-[var(--mem-dangling)]"
                  : "text-accent"
                : "text-text"
            }`}
          >
            {displayVal}
          </div>
          {isRef && (
            <div className="mt-1 inline-block px-2 py-0.5 rounded-full bg-[var(--mem-pointer-bg)] text-[var(--mem-pointer)] font-mono-code text-[10px] font-medium">
              alias → {shortAddr(v.aliasOf)}
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <span className="px-2 py-0.5 rounded-full bg-[var(--mem-address-chip)] text-text-faint font-mono-code text-[10px]">
            {shortAddr(v.address)}
          </span>
        </div>
      </div>
    );
  };

  const renderFrame = (frame: StackFrame, idx: number) => {
    const isTop = idx === 0;
    const displayLine = isTop && currentLine !== null ? currentLine : frame.line;
    const cardId = `frame-${frame.function}-${frame.level}-${idx}`;
    const offset = cardOffsets[cardId] || { x: 0, y: 0 };
    const isExpanded = isTop || Boolean(expandedFrames[cardId]);

    const argPreview = frame.variables
      .slice(0, 2)
      .map((v) => `${v.name}=${v.isPointer ? shortAddr(v.pointerTarget) : v.value}`)
      .join(", ");
    const headerTitle = argPreview
      ? `${frame.function}(${argPreview})`
      : `${frame.function}()`;

    if (!isExpanded) {
      return (
        <button
          key={cardId}
          type="button"
          onClick={() =>
            setExpandedFrames((prev) => ({ ...prev, [cardId]: true }))
          }
          className="w-[380px] text-left rounded-2xl border border-border bg-[var(--mem-stack-header-inactive)] hover:border-border-strong px-4 py-3 shadow-xs cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-code text-base font-semibold text-text truncate">
              {headerTitle}
            </span>
            <span className="text-base text-text-muted shrink-0">
              paused at line {displayLine}
            </span>
          </div>
        </button>
      );
    }

    return (
      <div
        key={cardId}
        ref={isTop ? activeFrameRef : undefined}
        onMouseDown={(e) => startCardDrag(cardId, e)}
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
        className={`w-[380px] rounded-3xl border bg-[var(--mem-stack-frame)] p-3.5 shadow-xs cursor-grab active:cursor-grabbing ${
          isTop ? "border-accent ring-2 ring-accent/15" : "border-border"
        }`}
      >
        <div
          onClick={() => {
            if (!isTop) {
              setExpandedFrames((prev) => ({ ...prev, [cardId]: false }));
            }
          }}
          className={`flex items-center justify-between px-3.5 py-2.5 rounded-2xl mb-3 ${
            isTop ? "bg-[var(--mem-stack-header)]" : "bg-[var(--mem-stack-header-inactive)] cursor-pointer"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Move className="w-4 h-4 text-text-faint shrink-0" />
            <span className="font-mono-code text-base font-bold text-text truncate">
              {headerTitle}
            </span>
          </div>
          <span className="text-base text-text-muted font-medium shrink-0">
            Line {displayLine}
          </span>
        </div>

        {frame.variables.length === 0 ? (
          <div className="rounded-2xl bg-surface border border-dashed border-border py-4 px-3 text-center text-base text-text-faint">
            No local variables in this frame yet
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {frame.variables.map((v) =>
              renderVariableTile(v, `${frame.function}-${frame.level}`)
            )}
          </div>
        )}
      </div>
    );
  };

  const renderHeapBlock = (block: HeapBlock) => {
    const isFreed = block.state === "freed";
    const isMod = modifiedSet.has(block.address);
    const cardId = `heap-${block.address}`;
    const offset = cardOffsets[cardId] || { x: 0, y: 0 };

    return (
      <div
        key={block.address}
        data-block-addr={block.address}
        onMouseDown={(e) => startCardDrag(cardId, e)}
        style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
        className={`w-[230px] rounded-3xl border p-3.5 shadow-xs cursor-grab active:cursor-grabbing ${
          isFreed
            ? "border-dashed border-[var(--mem-freed)] bg-[var(--mem-freed-bg)] opacity-85"
            : isMod
            ? "border-[var(--mem-updated)] bg-[var(--mem-heap-block)] ring-2 ring-[var(--mem-updated)]/20 pulse-modified"
            : "border-border bg-[var(--mem-heap-block)]"
        }`}
      >
        <div
          className={`flex items-center justify-between px-3 py-1.5 rounded-2xl mb-3 ${
            isFreed
              ? "bg-[var(--cond-false-bg)] text-[var(--mem-freed)]"
              : "bg-[var(--mem-heap-header)] text-[var(--mem-heap-header-text)]"
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Move className="w-3 h-3 opacity-60" />
            <span className="font-mono-code text-xs font-bold">{block.typeName}</span>
          </div>
          {isFreed ? (
            <span className="px-2 py-0.5 rounded-full bg-surface text-[var(--mem-freed)] font-mono-code text-[10px] font-bold">
              FREED
            </span>
          ) : (
            <span className="font-mono-code text-[10px] opacity-80">
              {block.size} B
            </span>
          )}
        </div>

        <div className="space-y-2">
          {block.fields && block.fields.length > 0 ? (
            block.fields.map((f, idx) => (
              <div
                key={`${f.name}-${idx}`}
                data-ptr-target={
                  !isFreed && f.isPointer ? f.pointerTarget || "" : undefined
                }
                data-src-addr={block.address}
                className="flex items-center justify-between px-3 py-2 rounded-2xl bg-[var(--mem-array-cell)] border border-border font-mono-code text-xs"
              >
                <span className={f.isVptr ? "text-[var(--mem-warn)] font-semibold" : "text-text-muted"}>
                  {f.name}
                </span>
                <span
                  className={`font-bold ${
                    f.isPointer
                      ? f.pointerTarget && freedSet.has(f.pointerTarget)
                        ? "text-[var(--mem-dangling)]"
                        : "text-accent"
                      : f.isVptr
                      ? "text-[var(--mem-warn)]"
                      : "text-text"
                  }`}
                >
                  {f.isPointer ? shortAddr(f.pointerTarget) : f.value}
                </span>
              </div>
            ))
          ) : (
            <div className="rounded-2xl bg-[var(--mem-array-cell)] border border-border py-4 px-3 text-center">
              <div className="font-mono-code text-lg font-bold text-text">
                {isFreed ? "freed" : block.value || "allocated"}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end mt-2.5">
          <span className="px-2 py-0.5 rounded-full bg-[var(--mem-address-chip)] text-text-faint font-mono-code text-[10px]">
            {shortAddr(block.address)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex flex-col h-full bg-background rounded-3xl border border-border shadow-sm overflow-hidden select-none theme-surface">
      {/* Guided Story Banner */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-surface border-b border-border gap-3 z-10 theme-surface">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="p-1.5 rounded-xl bg-accent-soft text-accent shrink-0">
            <Sparkles className="w-4 h-4" />
          </span>
          {conditionStatus === "true" && (
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--cond-true-bg)] text-[var(--cond-true)] border border-[var(--cond-true-border)] font-mono-code text-xs font-bold shrink-0">
              TRUE ✓
            </span>
          )}
          {conditionStatus === "false" && (
            <span className="px-2.5 py-0.5 rounded-full bg-[var(--cond-false-bg)] text-[var(--cond-false)] border border-[var(--cond-false-border)] font-mono-code text-xs font-bold shrink-0">
              FALSE ✗
            </span>
          )}
          <span className="text-sm font-medium text-text truncate">
            {storyText || "Click Run & Trace to watch memory build step-by-step"}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.1).toFixed(2))))}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-sunken hover:bg-border/60 text-text-muted cursor-pointer"
            title="Zoom Out (min 100%)"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="font-mono-code text-base text-text-muted w-14 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-sunken hover:bg-border/60 text-text-muted cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-border bg-surface-sunken hover:bg-border/60 text-base font-medium text-text-muted cursor-pointer"
            title="Reset Pan, Zoom & Dragged Cards"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Scrollable Memory Viewport (Output card below never covers stack cards) */}
      <div
        onWheel={handleWheel}
        onMouseDown={handleViewportMouseDown}
        onMouseMove={handleViewportMouseMove}
        onMouseUp={handleViewportMouseUp}
        onMouseLeave={handleViewportMouseUp}
        className={`relative flex-1 min-h-0 overflow-auto warm-dot-canvas ${
          isPanning ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        {!step && !isLoading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 pointer-events-none">
            <div className="rounded-3xl border border-border bg-surface px-7 py-6 max-w-sm shadow-sm">
              <div className="inline-flex p-2.5 rounded-2xl bg-accent-soft text-accent mb-3">
                <Layers className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-text">
                Ready to visualize memory
              </p>
              <p className="text-xs text-text-muted mt-1">
                Press <span className="font-semibold text-accent">Run &amp; Trace</span> to
                auto-play execution from <code className="font-mono-code">main()</code>.
              </p>
            </div>
          </div>
        )}

        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/80 backdrop-blur-[1px] z-20">
            <div className="rounded-2xl border border-border bg-surface px-5 py-3 shadow-sm text-sm font-medium text-accent">
              Compiling &amp; tracing C++20 execution...
            </div>
          </div>
        )}

        {step && (
          <div
            ref={worldRef}
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "0 0",
            }}
            className="relative inline-flex items-start gap-16 p-5 min-w-max min-h-full"
          >
            {/* SVG Pointer Arrows */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none overflow-visible z-10"
              style={{ minWidth: 1600, minHeight: 1200 }}
            >
              <defs>
                <marker
                  id="arrow-terracotta"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--mem-updated)" />
                </marker>
                <marker
                  id="arrow-cobalt"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--arrow-pointer)" />
                </marker>
                <marker
                  id="arrow-rose"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--arrow-dangling)" />
                </marker>
              </defs>

              {arrows.map((edge) => {
                if (edge.isCondRead) {
                  const midY = (edge.fromY + edge.toY) / 2;
                  const d = `M ${edge.fromX} ${edge.fromY} C ${edge.fromX} ${midY}, ${edge.toX} ${midY}, ${edge.toX} ${edge.toY}`;
                  const stroke = edge.condResult ? "var(--cond-true)" : "var(--cond-false)";
                  return (
                    <g key={edge.id}>
                      <path
                        d={d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={1.75}
                        strokeDasharray="4 3"
                        opacity={0.85}
                      />
                      <circle r={3} fill={stroke} className="motion-reduce:hidden">
                        <animateMotion dur="1s" repeatCount="indefinite" path={d} />
                      </circle>
                    </g>
                  );
                }
                const dx = Math.max(48, Math.abs(edge.toX - edge.fromX) * 0.45);
                const d = `M ${edge.fromX} ${edge.fromY} C ${edge.fromX + dx} ${edge.fromY}, ${
                  edge.toX - dx
                } ${edge.toY}, ${edge.toX} ${edge.toY}`;
                const stroke = edge.isDangling
                  ? "var(--arrow-dangling)"
                  : edge.isModified
                  ? "var(--mem-updated)"
                  : "var(--arrow-pointer)";
                const marker = edge.isDangling
                  ? "url(#arrow-rose)"
                  : edge.isModified
                  ? "url(#arrow-terracotta)"
                  : "url(#arrow-cobalt)";
                return (
                  <g key={edge.id}>
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={edge.isModified ? 2.5 : 2}
                      strokeDasharray={edge.isDangling ? "6 5" : undefined}
                      markerEnd={marker}
                      opacity={0.9}
                    />
                    <circle cx={edge.fromX} cy={edge.fromY} r={3.5} fill={stroke} />
                  </g>
                );
              })}
            </svg>

            {/* STACK REGION */}
            <div className="flex flex-col gap-3.5 relative z-0">
              {showConditionWalkthrough && step.conditionEval && (
                <div
                  data-cond-origin="true"
                  className={`inline-flex items-center gap-2 self-start px-3 py-1 rounded-full border text-[11px] font-mono-code font-semibold shadow-xs ${
                    step.conditionEval.result
                      ? "bg-[var(--cond-true-bg)] border-[var(--cond-true-border)] text-[var(--cond-true)]"
                      : "bg-[var(--cond-false-bg)] border-[var(--cond-false-border)] text-[var(--cond-false)]"
                  }`}
                >
                  <span>L{step.conditionEval.line}</span>
                  <span>{step.conditionEval.sourceText}</span>
                  <span>{step.conditionEval.result ? "TRUE ✓" : "FALSE ✗"}</span>
                </div>
              )}
              <div className="flex items-center justify-between px-1">
                <span
                  title="Drag cards to arrange"
                  className="text-base font-bold tracking-wide text-accent-soft-text"
                >
                  Call stack
                </span>
                <span className="px-3 py-0.5 rounded-full bg-surface-sunken text-text-muted font-mono-code text-base">
                  {step.frames.length} frame{step.frames.length === 1 ? "" : "s"}
                </span>
              </div>
              <div className="flex flex-col gap-4">
                {step.frames.map((fr, idx) => renderFrame(fr, idx))}
              </div>
            </div>

            {/* HEAP REGION */}
            <div className="flex flex-col gap-3.5 relative z-0">
              <div className="flex items-center justify-between px-1 min-w-[230px]">
                <span
                  title="Drag cards to arrange"
                  className="text-base font-bold tracking-wide text-[var(--mem-warn)]"
                >
                  Heap
                </span>
                <span className="px-3 py-0.5 rounded-full bg-[var(--mem-heap-header)] text-[var(--mem-heap-header-text)] font-mono-code text-base">
                  {step.heap.filter((h) => h.state === "allocated").length} live ·{" "}
                  {step.heap.filter((h) => h.state === "freed").length} freed
                </span>
              </div>

              {step.heap.length === 0 ? (
                <div className="w-[240px] rounded-3xl border border-dashed border-border-strong bg-surface/60 p-5 text-center text-base text-text-faint">
                  No heap blocks allocated at this step.
                </div>
              ) : (
                <div className="flex items-start gap-10">
                  {heapCols.map((col, cIdx) => (
                    <div key={cIdx} className="flex flex-col gap-4">
                      {col.map((blk) => renderHeapBlock(blk))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Pinned Output Card (never affected by pan/zoom) */}
      <OutputCard output={output} />

      {/* Bottom Legend */}
      <div className="flex items-center justify-between px-4 py-2 bg-surface border-t border-border text-base text-text-muted theme-surface">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-[var(--arrow-pointer)]" /> Pointer
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded-full bg-[var(--mem-updated)]" /> Updated
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t-2 border-dashed border-[var(--arrow-dangling)]" /> Freed / Dangling
          </span>
        </div>
        {step?.fault && (
          <span className="flex items-center gap-1 text-[var(--cond-false)] font-semibold">
            <AlertOctagon className="w-4 h-4" />
            <span>Fault: {step.fault.signal}</span>
          </span>
        )}
      </div>
    </div>
  );
}
