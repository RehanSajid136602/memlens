import type { SyntaxNodeLike } from "./flow/cfgBuilder";
import type { TraceStep } from "@/types/trace";
import { evaluateConditionExpression, type EvalValue } from "./safeEvaluator";

export interface AstBranchOutcome {
  kind: "if" | "while" | "for" | "do-while" | "ternary";
  conditionLine: number;
  expression: string;
  result: boolean;
  takenStartLine: number;
  takenEndLine: number;
  skippedStartLine?: number;
  skippedEndLine?: number;
  hasElse: boolean;
  nextLine: number;
}

function findConditionNodeAtLine(
  node: SyntaxNodeLike,
  line: number
): SyntaxNodeLike | null {
  const start = node.startPosition.row + 1;
  const end = node.endPosition.row + 1;
  if (line < start || line > end) return null;

  if (
    start === line &&
    (node.type === "if_statement" ||
      node.type === "while_statement" ||
      node.type === "for_statement" ||
      node.type === "do_statement" ||
      node.type === "conditional_expression")
  ) {
    return node;
  }

  for (const c of node.namedChildren) {
    const found = findConditionNodeAtLine(c, line);
    if (found) return found;
  }
  return null;
}

function stripOuterParens(t: string): string {
  const s = t.trim();
  if (s.startsWith("(") && s.endsWith(")")) return s.slice(1, -1).trim();
  return s;
}

function collectFrameVars(step: TraceStep): Record<string, EvalValue> {
  const out: Record<string, EvalValue> = {};
  const fr = step.frames[0];
  if (!fr) return out;
  for (const v of fr.variables) {
    if (v.kind === "array" && v.elements) {
      for (const el of v.elements) {
        const n = Number(el.value);
        if (!Number.isNaN(n)) out[`${v.name}[${el.index}]`] = n;
      }
      continue;
    }
    if (v.value === "true") out[v.name] = true;
    else if (v.value === "false") out[v.name] = false;
    else {
      const n = Number(v.value);
      if (!Number.isNaN(n)) out[v.name] = n;
    }
  }
  return out;
}

/**
 * Resolves the real taken branch for a condition node using tree-sitter AST ranges
 * and the next step in the SAME stack frame (same frame depth & function).
 */
export function resolveAstBranchOutcome(
  rootNode: SyntaxNodeLike,
  steps: TraceStep[],
  stepIndex: number
): AstBranchOutcome | null {
  const curr = steps[stepIndex];
  const next = stepIndex + 1 < steps.length ? steps[stepIndex + 1] : null;
  if (!curr || !next) return null;

  // Same-frame rule: recursion calls have different frame depths
  if (
    curr.frames.length !== next.frames.length ||
    curr.function !== next.function
  ) {
    return null;
  }

  const astNode = findConditionNodeAtLine(rootNode, curr.line);
  if (!astNode) return null;

  let kind: AstBranchOutcome["kind"] = "if";
  let expression = "";
  let consStart = curr.line;
  let consEnd = curr.line;
  let altStart: number | undefined;
  let altEnd: number | undefined;
  let hasElse = false;

  if (astNode.type === "if_statement") {
    kind = "if";
    const cond = astNode.childForFieldName("condition");
    const cons = astNode.childForFieldName("consequence");
    const alt = astNode.childForFieldName("alternative");
    expression = cond ? stripOuterParens(cond.text) : "";
    if (cons) {
      consStart = cons.startPosition.row + 1;
      consEnd = cons.endPosition.row + 1;
    }
    if (alt) {
      hasElse = true;
      const inner =
        alt.type === "else_clause" && alt.namedChildren.length > 0
          ? alt.namedChildren[0]
          : alt;
      altStart = inner.startPosition.row + 1;
      altEnd = inner.endPosition.row + 1;
    }
  } else if (
    astNode.type === "while_statement" ||
    astNode.type === "for_statement" ||
    astNode.type === "do_statement"
  ) {
    kind =
      astNode.type === "while_statement"
        ? "while"
        : astNode.type === "for_statement"
        ? "for"
        : "do-while";
    const cond = astNode.childForFieldName("condition");
    const body = astNode.childForFieldName("body");
    expression = cond ? stripOuterParens(cond.text) : "";
    if (body) {
      consStart = body.startPosition.row + 1;
      consEnd = body.endPosition.row + 1;
    }
  } else if (astNode.type === "conditional_expression") {
    kind = "ternary";
    const cond = astNode.childForFieldName("condition");
    expression = cond ? stripOuterParens(cond.text) : "";
  }

  const nextLine = next.line;
  let result = false;

  if (kind === "if") {
    const insideCons = nextLine >= consStart && nextLine <= consEnd && nextLine !== curr.line;
    result = insideCons;
  } else if (kind === "for" || kind === "while") {
    result = nextLine >= consStart && nextLine <= consEnd && nextLine !== curr.line;
  } else if (kind === "do-while") {
    result = nextLine < curr.line;
  } else {
    result = nextLine !== curr.line;
  }

  // Cross-check with safe expression evaluator
  const vars = collectFrameVars(curr);
  const evaluated = evaluateConditionExpression(expression, vars);
  if (evaluated.ok && evaluated.boolValue !== result) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        `[MemLens] Condition evaluator (${evaluated.boolValue}) disagreed with control-flow (${result}) on "${expression}" at line ${curr.line}; trusting control-flow.`
      );
    }
  }

  return {
    kind,
    conditionLine: curr.line,
    expression,
    result,
    takenStartLine: result ? consStart : (altStart ?? nextLine),
    takenEndLine: result ? consEnd : (altEnd ?? nextLine),
    skippedStartLine: result ? altStart : consStart,
    skippedEndLine: result ? altEnd : consEnd,
    hasElse,
    nextLine,
  };
}
