import fs from "fs";
import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import dagre from "@dagrejs/dagre";
import { Parser, Language } from "web-tree-sitter";
import { buildProgramCfg, type SyntaxNodeLike } from "../flow/cfgBuilder";
import { deriveFlowState, findNodeForLine } from "../flow/deriveFlowState";
import { getNodeDimensions } from "../flow/useAutoLayout";
import { getCurrentLine, getOutputUpToStep } from "../traceSelectors";
import type { TraceStep } from "@/types/trace";

let parser: Parser;

beforeAll(async () => {
  await Parser.init({
    locateFile() {
      return path.resolve(process.cwd(), "public/wasm/web-tree-sitter.wasm");
    },
  });
  parser = new Parser();
  const cpp = await Language.load(
    path.resolve(process.cwd(), "public/wasm/tree-sitter-cpp.wasm")
  );
  parser.setLanguage(cpp);
});

function makeStep(
  step: number,
  line: number,
  opts: Partial<TraceStep> = {}
): TraceStep {
  return {
    step,
    line,
    function: "main",
    activeThreadId: "1",
    threads: [],
    frames: [
      {
        level: 0,
        function: "main",
        file: "main.cpp",
        line,
        returnAddress: "0x0",
        variables: [],
      },
    ],
    heap: [],
    stdout: "",
    stderr: "",
    modifiedAddresses: [],
    ...opts,
  };
}

describe("Layout centering, path reconstruction, getCurrentLine, Output & font-base", () => {
  it("centers all spine nodes on the same X without overlaps for a/b/swap", () => {
    const code = `
#include <iostream>
using namespace std;
void swapVals(int& x, int& y) { int t = x; x = y; y = t; }
int main() {
  int a = 5;
  int b = 10;
  cout << a << " " << b << "\\n";
  swapVals(a, b);
  cout << a << " " << b << "\\n";
  return 0;
}
`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    const mainCfg = cfg.functions.find((f) => f.name === "main")!;

    const g = new dagre.graphlib.Graph();
    g.setDefaultEdgeLabel(() => ({}));
    g.setGraph({ rankdir: "TB", nodesep: 56, ranksep: 48, marginx: 32, marginy: 28 });
    for (const n of mainCfg.nodes) g.setNode(n.id, getNodeDimensions(n));
    for (const e of mainCfg.edges) {
      if (e.kind !== "back") g.setEdge(e.source, e.target);
    }
    dagre.layout(g);

    const positioned = mainCfg.nodes.map((n) => {
      const pos = g.node(n.id);
      const dims = getNodeDimensions(n);
      return {
        id: n.id,
        cx: pos.x,
        cy: pos.y,
        left: pos.x - dims.width / 2,
        right: pos.x + dims.width / 2,
        top: pos.y - dims.height / 2,
        bottom: pos.y + dims.height / 2,
      };
    });

    const baseCx = positioned[0].cx;
    for (const p of positioned) {
      expect(Math.abs(p.cx - baseCx)).toBeLessThanOrEqual(1);
    }

    // No overlaps
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i];
        const b = positioned[j];
        const overlapX = a.left < b.right && a.right > b.left;
        const overlapY = a.top < b.bottom && a.bottom > b.top;
        expect(overlapX && overlapY).toBe(false);
      }
    }
  });

  it("marks stepped-over swapVals() as visited count 1 and lands final step on End", () => {
    const code = `int main() {
  int a = 5;
  int b = 10;
  swapVals(a, b);
  return 0;
}`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    const mainCfg = cfg.functions[0];

    // Trace stepped over line 4 (swapVals)
    const steps: TraceStep[] = [
      makeStep(0, 2),
      makeStep(1, 3),
      makeStep(2, 5),
    ];

    const swapNode = findNodeForLine(mainCfg, 4)!;
    const endNode = mainCfg.nodes.find((n) => n.label.startsWith("End"))!;
    const finalState = deriveFlowState(mainCfg, steps, 2);

    expect(finalState.visitedCounts[swapNode.id]).toBe(1);
    expect(finalState.activeNodeId).toBe(endNode.id);
    expect(getCurrentLine(steps, 2)).toBe(steps[2].frames[0].line);
  });

  it("counts 4 loop iterations and marks only taken if/else branch, restoring on backward scrub", () => {
    const code = `int main() {
  int sum = 0;
  for (int i = 0; i < 4; ++i) {
    if (i % 2 == 0) {
      sum += i;
    } else {
      sum += 1;
    }
  }
  return 0;
}`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    const mainCfg = cfg.functions[0];

    const steps: TraceStep[] = [
      makeStep(0, 2),
      makeStep(1, 3), makeStep(2, 4), makeStep(3, 5), // i=0 (even)
      makeStep(4, 3), makeStep(5, 4), makeStep(6, 7), // i=1 (odd)
      makeStep(7, 3), makeStep(8, 4), makeStep(9, 5), // i=2 (even)
      makeStep(10, 3), makeStep(11, 4), makeStep(12, 7), // i=3 (odd)
      makeStep(13, 3), makeStep(14, 10),
    ];

    const thenNode = findNodeForLine(mainCfg, 5)!;
    const elseNode = findNodeForLine(mainCfg, 7)!;

    const atStep3 = deriveFlowState(mainCfg, steps, 3);
    expect(atStep3.visitedCounts[thenNode.id]).toBe(1);
    expect(atStep3.visitedCounts[elseNode.id] || 0).toBe(0);

    const atEnd = deriveFlowState(mainCfg, steps, 14);
    expect(atEnd.visitedCounts[thenNode.id]).toBe(2);
    expect(atEnd.visitedCounts[elseNode.id]).toBe(2);

    const scrubbed = deriveFlowState(mainCfg, steps, 3);
    expect(scrubbed.visitedCounts).toEqual(atStep3.visitedCounts);
  });

  it("derives Output up to step for forward, backward, empty, stderr, and fault", () => {
    const steps: TraceStep[] = [
      makeStep(0, 2, { stdout: "" }),
      makeStep(1, 3, { stdout: "5 10\n" }),
      makeStep(2, 4, { stdout: "5 10\n10 5\n", stderr: "warn\n" }),
      makeStep(3, 5, {
        stdout: "5 10\n10 5\n",
        fault: { signal: "SIGSEGV", meaning: "Segmentation fault", line: 5, file: "main.cpp" },
      }),
    ];

    expect(getOutputUpToStep(steps, 0).lines).toEqual([]);
    const s1 = getOutputUpToStep(steps, 1);
    expect(s1.lines).toEqual(["5 10"]);
    expect(s1.highlightedLineIndex).toBe(0);

    const s2 = getOutputUpToStep(steps, 2);
    expect(s2.lines).toEqual(["5 10", "10 5"]);
    expect(s2.highlightedLineIndex).toBe(1);
    expect(s2.stderrText).toBe("warn\n");

    const s3 = getOutputUpToStep(steps, 3);
    expect(s3.faultLine).toContain("SIGSEGV");

    // Stepping backward to step 0 removes output
    expect(getOutputUpToStep(steps, 0).lines).toEqual([]);
  });

  it("defines --font-base: 18px in globals.css", () => {
    const css = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/globals.css"),
      "utf-8"
    );
    expect(css).toContain("--font-base: 18px;");
  });
});
