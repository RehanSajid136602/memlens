import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { Parser, Language } from "web-tree-sitter";
import { buildProgramCfg, type SyntaxNodeLike } from "../cfgBuilder";
import { deriveFlowState, findNodeForLine } from "../deriveFlowState";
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

function makeStep(step: number, line: number, fn = "main"): TraceStep {
  return {
    step,
    line,
    function: fn,
    activeThreadId: "1",
    threads: [],
    frames: [],
    heap: [],
    stdout: "",
    stderr: "",
    modifiedAddresses: [],
  };
}

describe("CFG Builder & deriveFlowState", () => {
  it("builds CFG for if / else-if / else chains and early return", () => {
    const code = `
int classify(int x) {
  if (x > 10) {
    return 1;
  } else if (x > 0) {
    return 2;
  } else {
    return 0;
  }
}
`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    expect(cfg.hasSyntaxError).toBe(false);
    expect(cfg.functions).toHaveLength(1);
    const fn = cfg.functions[0];
    expect(fn.name).toBe("classify");
    const condNodes = fn.nodes.filter((n) => n.shape === "condition");
    expect(condNodes).toHaveLength(2);
    const returnNodes = fn.nodes.filter((n) => n.isReturn);
    expect(returnNodes).toHaveLength(3);
  });

  it("builds CFG for nested loops with break and continue", () => {
    const code = `
int main() {
  for (int i = 0; i < 3; ++i) {
    while (i < 2) {
      if (i == 0) {
        continue;
      }
      break;
    }
  }
  return 0;
}
`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    expect(cfg.hasSyntaxError).toBe(false);
    const mainCfg = cfg.functions[0];
    expect(mainCfg.nodes.some((n) => n.shape === "loop")).toBe(true);
    expect(mainCfg.edges.some((e) => e.kind === "back")).toBe(true);
    expect(mainCfg.edges.some((e) => e.kind === "break")).toBe(true);
    expect(mainCfg.edges.some((e) => e.kind === "continue")).toBe(true);
  });

  it("builds CFG for do-while and switch statements", () => {
    const code = `
int main() {
  int x = 1;
  do {
    switch (x) {
      case 1:
        x = 2;
        break;
      default:
        x = 0;
        break;
    }
  } while (x > 0);
  return 0;
}
`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    expect(cfg.hasSyntaxError).toBe(false);
    const mainCfg = cfg.functions[0];
    expect(mainCfg.nodes.some((n) => n.shape === "loop")).toBe(true);
    expect(mainCfg.edges.some((e) => e.label === "case 1")).toBe(true);
    expect(mainCfg.edges.some((e) => e.label === "default")).toBe(true);
  });

  it("flags syntax errors cleanly", () => {
    const code = `int main() { int x = ; return 0; }`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    expect(cfg.hasSyntaxError).toBe(true);
  });

  it("derives visit counts, taken edges, and restores exactly on backward scrub", () => {
    const code = `int main() {
  int sum = 0;
  for (int i = 0; i < 2; ++i) {
    if (i == 0) {
      sum += 1;
    } else {
      sum += 2;
    }
  }
  return 0;
}`;
    const tree = parser.parse(code)!;
    const cfg = buildProgramCfg(tree.rootNode as unknown as SyntaxNodeLike);
    const mainCfg = cfg.functions[0];

    const steps: TraceStep[] = [
      makeStep(0, 2), // sum = 0
      makeStep(1, 3), // for header (iter 1)
      makeStep(2, 4), // if (i == 0) -> true
      makeStep(3, 5), // sum += 1
      makeStep(4, 3), // for header (iter 2)
      makeStep(5, 4), // if (i == 0) -> false
      makeStep(6, 7), // sum += 2
      makeStep(7, 3), // for header (exit)
      makeStep(8, 10), // return 0
    ];

    const loopNode = findNodeForLine(mainCfg, 3)!;
    const ifNode = findNodeForLine(mainCfg, 4)!;
    const thenNode = findNodeForLine(mainCfg, 5)!;
    const elseNode = findNodeForLine(mainCfg, 7)!;

    const atStep3 = deriveFlowState(mainCfg, steps, 3);
    expect(atStep3.activeNodeId).toBe(thenNode.id);
    expect(atStep3.visitedCounts[loopNode.id]).toBe(1);
    expect(atStep3.conditionVerdicts[ifNode.id]).toBe("true");
    expect(atStep3.visitedCounts[elseNode.id] || 0).toBe(0);

    const atStep6 = deriveFlowState(mainCfg, steps, 6);
    expect(atStep6.activeNodeId).toBe(elseNode.id);
    expect(atStep6.visitedCounts[loopNode.id]).toBe(2);
    expect(atStep6.conditionVerdicts[ifNode.id]).toBe("false");

    // Scrubbing backward to step 3 must match atStep3 identically
    const scrubbedBack = deriveFlowState(mainCfg, steps, 3);
    expect(scrubbedBack.activeNodeId).toBe(atStep3.activeNodeId);
    expect(scrubbedBack.visitedCounts).toEqual(atStep3.visitedCounts);
    expect(Array.from(scrubbedBack.takenEdgeIds)).toEqual(
      Array.from(atStep3.takenEdgeIds)
    );
  });
});
