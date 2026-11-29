import { useMemo } from "react";
import dagre from "@dagrejs/dagre";
import type { Edge, Node } from "@xyflow/react";
import type { CfgNode, FunctionCfg } from "./types";

export const SPINE_NODE_WIDTH = 320;

export function estimateLineCount(text: string, charsPerLine = 25): number {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return 1;
  return Math.min(3, Math.max(1, Math.ceil(clean.length / charsPerLine)));
}

export function getNodeDimensions(n: CfgNode): { width: number; height: number } {
  const lines = estimateLineCount(n.codeText || n.label, n.shape === "condition" ? 18 : 25);
  switch (n.shape) {
    case "terminal":
      return { width: 220, height: 48 };
    case "condition":
      return { width: SPINE_NODE_WIDTH, height: lines >= 2 ? 124 : 108 };
    case "loop":
      return { width: SPINE_NODE_WIDTH, height: 64 + (lines - 1) * 22 };
    case "io":
    case "call":
    case "statement":
    default:
      return { width: SPINE_NODE_WIDTH, height: 56 + (lines - 1) * 22 };
  }
}

export function useAutoLayout(cfg: FunctionCfg | null): {
  nodes: Node[];
  edges: Edge[];
} {
  return useMemo(() => {
    if (!cfg || cfg.nodes.length === 0) {
      return { nodes: [], edges: [] };
    }

    const g = new dagre.graphlib.Graph();
    g.setDefaultEdgeLabel(() => ({}));
    g.setGraph({
      rankdir: "TB",
      nodesep: 56,
      ranksep: 48,
      marginx: 32,
      marginy: 28,
    });

    for (const n of cfg.nodes) {
      const dims = getNodeDimensions(n);
      g.setNode(n.id, dims);
    }

    for (const e of cfg.edges) {
      if (e.kind !== "back") {
        g.setEdge(e.source, e.target);
      }
    }

    dagre.layout(g);

    const outCount = new Map<string, number>();
    const inCount = new Map<string, number>();
    for (const e of cfg.edges) {
      if (e.kind !== "back") {
        outCount.set(e.source, (outCount.get(e.source) || 0) + 1);
        inCount.set(e.target, (inCount.get(e.target) || 0) + 1);
      }
    }

    const nodes: Node[] = cfg.nodes.map((n) => {
      const pos = g.node(n.id);
      const dims = getNodeDimensions(n);
      return {
        id: n.id,
        type: "flowNode",
        width: dims.width,
        height: dims.height,
        position: {
          x: (pos?.x ?? 0) - dims.width / 2,
          y: (pos?.y ?? 0) - dims.height / 2,
        },
        data: { cfgNode: n, dims },
      };
    });

    const edges: Edge[] = cfg.edges.map((e) => {
      const isLinear =
        e.kind !== "back" &&
        (outCount.get(e.source) || 0) === 1 &&
        (inCount.get(e.target) || 0) === 1;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: "flowEdge",
        data: { cfgEdge: e, isLinear },
      };
    });

    return { nodes, edges };
  }, [cfg]);
}
