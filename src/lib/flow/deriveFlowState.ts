import type { TraceStep } from "@/types/trace";
import type { CfgEdge, CfgNode, DerivedFlowState, FunctionCfg } from "./types";

/**
 * Finds the best matching CFG node for a given 1-based source line.
 */
export function findNodeForLine(cfg: FunctionCfg, line: number): CfgNode | null {
  if (!cfg || line <= 0) return null;
  let best: CfgNode | null = null;
  let bestSpan = Number.MAX_SAFE_INTEGER;

  for (const n of cfg.nodes) {
    if (n.shape === "terminal") continue;
    if (line >= n.startLine && line <= n.endLine) {
      const span = n.endLine - n.startLine;
      if (span < bestSpan) {
        best = n;
        bestSpan = span;
      }
    }
  }
  return best;
}

/**
 * BFS shortest path between two CFG nodes, preferring fall-through / forward edges
 * when `allowBack` is false, and permitting `back` edges when looping back.
 */
function findShortestPath(
  cfg: FunctionCfg,
  fromId: string,
  toId: string,
  allowBack: boolean
): CfgEdge[] {
  if (fromId === toId) return [];

  const queue: Array<{ id: string; path: CfgEdge[] }> = [{ id: fromId, path: [] }];
  const visited = new Set<string>([fromId]);

  while (queue.length > 0) {
    const { id, path } = queue.shift()!;
    const outgoing = cfg.edges.filter((e) => {
      if (e.source !== id) return false;
      if (!allowBack && e.kind === "back") return false;
      return true;
    });

    // Prefer non-back, normal/true edges first
    outgoing.sort((a, b) => {
      const rank = (k: string) =>
        k === "normal" ? 0 : k === "true" ? 1 : k === "false" ? 2 : k === "back" ? 3 : 4;
      return rank(a.kind) - rank(b.kind);
    });

    for (const edge of outgoing) {
      const nextPath = [...path, edge];
      if (edge.target === toId) return nextPath;
      if (!visited.has(edge.target)) {
        visited.add(edge.target);
        queue.push({ id: edge.target, path: nextPath });
      }
    }
  }

  // Fallback allowing back edges if forward-only failed
  if (!allowBack) {
    return findShortestPath(cfg, fromId, toId, true);
  }
  return [];
}

/**
 * Pure derivation of flowchart state via CFG path reconstruction from (cfg, steps, stepIndex).
 * Stepped-over nodes (like function calls) on the path are marked visited with count >= 1,
 * and the final step resolves cleanly to the End terminal node.
 */
export function deriveFlowState(
  cfg: FunctionCfg | null,
  steps: TraceStep[],
  stepIndex: number
): DerivedFlowState {
  const empty: DerivedFlowState = {
    activeNodeId: null,
    visitedCounts: {},
    takenEdgeIds: new Set<string>(),
    lastActiveEdgeId: null,
    conditionVerdicts: {},
    loopIterations: {},
  };

  if (!cfg || steps.length === 0 || stepIndex < 0) return empty;

  const clampedIdx = Math.min(stepIndex, steps.length - 1);
  const visitedCounts: Record<string, number> = {};
  const takenEdgeIds = new Set<string>();
  const conditionVerdicts: Record<string, "true" | "false"> = {};
  const loopIterations: Record<string, number> = {};

  const nodeById = new Map<string, CfgNode>();
  for (const n of cfg.nodes) nodeById.set(n.id, n);

  const startNode =
    cfg.nodes.find((n) => n.shape === "terminal" && n.label.startsWith("Start")) ||
    cfg.nodes[0] ||
    null;
  const endNode =
    cfg.nodes.find((n) => n.shape === "terminal" && n.label.startsWith("End")) ||
    null;

  const markNode = (id: string) => {
    visitedCounts[id] = (visitedCounts[id] || 0) + 1;
    const n = nodeById.get(id);
    if (n?.isLoopHeader) {
      loopIterations[id] = (loopIterations[id] || 0) + 1;
    }
  };

  let prevNode: CfgNode | null = startNode;
  let prevLine = startNode?.startLine ?? 0;
  let lastActiveEdgeId: string | null = null;
  let activeNodeId: string | null = startNode?.id ?? null;

  if (startNode) {
    markNode(startNode.id);
  }

  for (let i = 0; i <= clampedIdx; i++) {
    const step = steps[i];
    if (!step) continue;

    const fnMatch =
      step.function === cfg.name ||
      step.function.startsWith(`${cfg.name}(`);
    if (!fnMatch) {
      continue;
    }

    const node = findNodeForLine(cfg, step.line);
    if (!node) continue;

    if (prevNode && prevNode.id !== node.id) {
      const allowBack = step.line <= prevLine || Boolean(node.isLoopHeader);
      const path = findShortestPath(cfg, prevNode.id, node.id, allowBack);

      if (path.length > 0) {
        const firstEdge = path[0];
        if (
          (prevNode.shape === "condition" || prevNode.shape === "loop") &&
          (firstEdge.kind === "true" || firstEdge.kind === "false")
        ) {
          conditionVerdicts[prevNode.id] = firstEdge.kind;
        }

        for (const edge of path) {
          takenEdgeIds.add(edge.id);
          lastActiveEdgeId = edge.id;
          markNode(edge.target);
        }
      } else {
        markNode(node.id);
      }
    } else if (!prevNode) {
      markNode(node.id);
    }

    activeNodeId = node.id;
    if (
      (node.shape === "condition" || node.shape === "loop") &&
      step.conditionEval
    ) {
      conditionVerdicts[node.id] = step.conditionEval.result ? "true" : "false";
    }
    prevNode = node;
    prevLine = step.line;
  }

  // Peek next step to show verdict on currently active decision/loop node if conditionEval wasn't provided
  if (activeNodeId && !conditionVerdicts[activeNodeId] && clampedIdx + 1 < steps.length) {
    const currNode = nodeById.get(activeNodeId);
    const nextStep = steps[clampedIdx + 1];
    const nextNode = nextStep ? findNodeForLine(cfg, nextStep.line) : null;
    if (
      currNode &&
      nextNode &&
      currNode.id !== nextNode.id &&
      (currNode.shape === "condition" || currNode.shape === "loop")
    ) {
      const path = findShortestPath(
        cfg,
        currNode.id,
        nextNode.id,
        nextStep.line <= prevLine
      );
      const firstEdge = path[0];
      if (firstEdge && (firstEdge.kind === "true" || firstEdge.kind === "false")) {
        conditionVerdicts[currNode.id] = firstEdge.kind;
      }
    }
  }

  // On the final step of the trace, connect and land on the End terminal node
  if (clampedIdx === steps.length - 1 && endNode && prevNode && prevNode.id !== endNode.id) {
    const toEnd = findShortestPath(cfg, prevNode.id, endNode.id, false);
    if (toEnd.length > 0) {
      for (const edge of toEnd) {
        takenEdgeIds.add(edge.id);
        lastActiveEdgeId = edge.id;
        markNode(edge.target);
      }
      activeNodeId = endNode.id;
    }
  }

  return {
    activeNodeId,
    visitedCounts,
    takenEdgeIds,
    lastActiveEdgeId,
    conditionVerdicts,
    loopIterations,
  };
}
