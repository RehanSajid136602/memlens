import { describe, it, expect } from "vitest";
import {
  detectBranchOutcome,
  extractArraySubscripts,
  formatConditionSubstitution,
  hasSideEffects,
  maskLiterals,
  parseConditionLine,
  splitLogicalOperands,
} from "../conditionParser";

describe("conditionParser", () => {
  it("ignores operators and parens inside string/char literals", () => {
    const masked = maskLiterals('s == "a && b ) || (" && ch != \')\'');
    expect(masked).not.toContain("&& b");
    const split = splitLogicalOperands('s == "a && b ) || (" && ch != \')\'');
    expect(split.operator).toBe("&&");
    expect(split.operands).toEqual(['s == "a && b ) || ("', "ch != ')'"]);
  });

  it("splits nested parens and logical && / || / !", () => {
    const split = splitLogicalOperands("((a > 0 && b < 5) || !flag)");
    expect(split.operator).toBe("||");
    expect(split.operands).toEqual(["(a > 0 && b < 5)", "!flag"]);
  });

  it("extracts array subscripts including nested expressions", () => {
    const subs = extractArraySubscripts("nums[i] % 2 == 0 && grid[r + 1] > 3");
    expect(subs).toEqual([
      { full: "nums[i]", varName: "nums", indexExpr: "i" },
      { full: "grid[r + 1]", varName: "grid", indexExpr: "r + 1" },
    ]);
  });

  it("detects side effects cleanly without false positives on ==, !=, <=, >=", () => {
    expect(hasSideEffects("i < 4")).toBe(false);
    expect(hasSideEffects("nums[i] % 2 == 0 && a != b && c <= d")).toBe(false);
    expect(hasSideEffects("++i < 4")).toBe(true);
    expect(hasSideEffects("x-- > 0")).toBe(true);
    expect(hasSideEffects("(x = 5) > 0")).toBe(true);
    expect(hasSideEffects("check(x)")).toBe(true);
  });

  it("formats substitution and arithmetic reduction steps", () => {
    const values: Record<string, string> = {
      i: "1",
      "nums[1]": "8",
      "8 % 2": "0",
      "0": "0",
    };
    const res = formatConditionSubstitution(
      "nums[i] % 2 == 0",
      (expr) => values[expr] ?? null
    );
    expect(res.resolvedText).toBe("nums[1] % 2 == 0");
    expect(res.valuesText).toBe("8 % 2 == 0");
    expect(res.reducedText).toBe("0 == 0");
  });

  it("parses and detects branches for if / else if / else", () => {
    const lines = [
      "if (x > 10) {",
      "    y = 1;",
      "} else if (x > 5) {",
      "    y = 2;",
      "} else {",
      "    y = 3;",
      "}",
    ];
    const pIf = parseConditionLine(lines, 1)!;
    expect(pIf.kind).toBe("if");
    expect(detectBranchOutcome(pIf, 2, true)).toMatchObject({
      result: true,
      takenStartLine: 1,
      takenEndLine: 3,
      dimmedStartLine: 3,
      dimmedEndLine: 5,
    });
    expect(detectBranchOutcome(pIf, 3, true)).toMatchObject({
      result: false,
      takenStartLine: 3,
      takenEndLine: 5,
      dimmedStartLine: 1,
      dimmedEndLine: 3,
    });

    const pElseIf = parseConditionLine(lines, 3)!;
    expect(pElseIf.kind).toBe("else-if");
    expect(detectBranchOutcome(pElseIf, 4, true).result).toBe(true);
    expect(detectBranchOutcome(pElseIf, 6, true).result).toBe(false);
  });

  it("parses and detects branches for for and while loops", () => {
    const lines = [
      "for (int i = 0; i < 4; ++i) {",
      "    sum += i;",
      "}",
      "while (sum > 0) {",
      "    sum--;",
      "}",
    ];
    const pFor = parseConditionLine(lines, 1)!;
    expect(pFor.kind).toBe("for");
    expect(pFor.expression).toBe("i < 4");
    expect(detectBranchOutcome(pFor, 2, true).result).toBe(true);
    expect(detectBranchOutcome(pFor, 4, true).result).toBe(false);

    const pWhile = parseConditionLine(lines, 4)!;
    expect(pWhile.kind).toBe("while");
    expect(detectBranchOutcome(pWhile, 5, true).result).toBe(true);
    expect(detectBranchOutcome(pWhile, 7, true).result).toBe(false);
  });
});
