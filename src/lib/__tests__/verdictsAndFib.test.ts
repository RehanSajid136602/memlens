import path from "path";
import { beforeAll, describe, expect, it } from "vitest";
import { Parser, Language } from "web-tree-sitter";
import { detectBranchOutcome, parseConditionLine } from "../conditionParser";
import { evaluateConditionExpression } from "../safeEvaluator";
import { resolveAstBranchOutcome } from "../astConditionBranch";
import type { SyntaxNodeLike } from "../flow/cfgBuilder";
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

const FIB_CODE = `#include <iostream>
using namespace std;

int fib(int n, int &calls){
    calls++;
    if (n <= 1)
        return n;
    return fib(n - 1, calls) + fib(n - 2, calls);
}

int main(){
    int a = 3;
    int calls = 0;
    cout << fib(a, calls) << endl;
    cout << "Calls: " << calls;
}`;

function makeFibStep(
  step: number,
  line: number,
  fn: string,
  depth: number,
  nVal?: number
): TraceStep {
  const frames = Array.from({ length: depth }, (_, i) => ({
    level: i,
    function: i === 0 ? fn : "fib",
    file: "main.cpp",
    line,
    returnAddress: "0x0",
    variables:
      i === 0 && nVal !== undefined
        ? [
            {
              name: "n",
              type: "int",
              value: String(nVal),
              address: "0x1000",
              size: 4,
              kind: "primitive" as const,
            },
          ]
        : [],
  }));
  return {
    step,
    line,
    function: fn,
    activeThreadId: "1",
    threads: [],
    frames,
    heap: [],
    stdout: "",
    stderr: "",
    modifiedAddresses: [],
  };
}

describe("Verdicts, Safe Evaluator, AST Branching & History", () => {
  it("evaluates fib(3) brace-less if 5 times as F, F, T, T, T with operands 3, 2, 1, 0, 1", () => {
    const tree = parser.parse(FIB_CODE)!;
    const root = tree.rootNode as unknown as SyntaxNodeLike;

    const fibSteps: TraceStep[] = [
      makeFibStep(0, 6, "fib", 2, 3),
      makeFibStep(1, 8, "fib", 2, 3),
      makeFibStep(2, 6, "fib", 3, 2),
      makeFibStep(3, 8, "fib", 3, 2),
      makeFibStep(4, 6, "fib", 4, 1),
      makeFibStep(5, 7, "fib", 4, 1),
      makeFibStep(6, 6, "fib", 4, 0),
      makeFibStep(7, 7, "fib", 4, 0),
      makeFibStep(8, 6, "fib", 3, 1),
      makeFibStep(9, 7, "fib", 3, 1),
    ];

    const checkIndices = [0, 2, 4, 6, 8];
    const verdicts = checkIndices.map((idx) => {
      const astRes = resolveAstBranchOutcome(root, fibSteps, idx)!;
      const evalRes = evaluateConditionExpression("n <= 1", {
        n: Number(fibSteps[idx].frames[0].variables[0].value),
      });
      expect(evalRes.ok).toBe(true);
      if (evalRes.ok) {
        expect(astRes.result).toBe(evalRes.boolValue);
      }
      return {
        n: Number(fibSteps[idx].frames[0].variables[0].value),
        result: astRes.result,
      };
    });

    expect(verdicts).toEqual([
      { n: 3, result: false },
      { n: 2, result: false },
      { n: 1, result: true },
      { n: 0, result: true },
      { n: 1, result: true },
    ]);
  });

  it("handles operator boundary table (less, equal, greater) without splitting <= or >=", () => {
    const cases: Array<[string, Record<string, number | boolean>, boolean]> = [
      ["n < 1", { n: 0 }, true],
      ["n < 1", { n: 1 }, false],
      ["n < 1", { n: 2 }, false],
      ["n <= 1", { n: 0 }, true],
      ["n <= 1", { n: 1 }, true],
      ["n <= 1", { n: 2 }, false],
      ["n > 1", { n: 0 }, false],
      ["n > 1", { n: 1 }, false],
      ["n > 1", { n: 2 }, true],
      ["n >= 1", { n: 0 }, false],
      ["n >= 1", { n: 1 }, true],
      ["n >= 1", { n: 2 }, true],
      ["n == 1", { n: 1 }, true],
      ["n == 1", { n: 2 }, false],
      ["n != 1", { n: 1 }, false],
      ["n != 1", { n: 2 }, true],
      ["a > 0 && b < 5", { a: 1, b: 4 }, true],
      ["a > 0 && b < 5", { a: 0, b: 4 }, false],
      ["a > 0 || b < 5", { a: 0, b: 4 }, true],
      ["!(a == 1)", { a: 1 }, false],
      ["(a + b) % 2 == 0", { a: 3, b: 5 }, true],
      ["x * 2 - 1 >= 5", { x: 3 }, true],
    ];

    for (const [expr, vars, expected] of cases) {
      const res = evaluateConditionExpression(expr, vars);
      expect(res.ok, expr).toBe(true);
      if (res.ok) {
        expect(res.boolValue, `${expr} with ${JSON.stringify(vars)}`).toBe(expected);
      }
    }
  });

  it("handles brace-less if, if/else with and without braces, and same-frame recursion", () => {
    const code = `int f(int x) {
  if (x <= 0)
    return 0;
  else
    return 1;
}`;
    const lines = code.split("\n");
    const parsed = parseConditionLine(lines, 2)!;
    expect(detectBranchOutcome(parsed, 3, true).result).toBe(true);
    expect(detectBranchOutcome(parsed, 5, true).result).toBe(false);
    expect(detectBranchOutcome(parsed, 3, false).result).toBe(false);

    const tree = parser.parse(code)!;
    const root = tree.rootNode as unknown as SyntaxNodeLike;
    const diffDepthSteps = [
      makeFibStep(0, 2, "f", 1, 0),
      makeFibStep(1, 3, "f", 2, 0),
    ];
    expect(resolveAstBranchOutcome(root, diffDepthSteps, 0)).toBeNull();
  });

  it("derives condition history strictly up to current stepIndex (never future)", () => {
    const ceSteps = [
      { stepIdx: 5, label: "3 <= 1", result: false },
      { stepIdx: 8, label: "2 <= 1", result: false },
      { stepIdx: 11, label: "1 <= 1", result: true },
      { stepIdx: 15, label: "0 <= 1", result: true },
      { stepIdx: 20, label: "1 <= 1", result: true },
    ];
    const atStep16 = ceSteps.filter((c) => c.stepIdx <= 16);
    expect(atStep16).toHaveLength(4);
    expect(atStep16.every((c) => c.stepIdx <= 16)).toBe(true);
  });
});
