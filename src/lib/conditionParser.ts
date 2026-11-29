import type { ConditionKind } from "@/types/trace";

export interface ParsedCondition {
  kind: ConditionKind;
  line: number;
  sourceText: string;
  expression: string;
  hasSideEffects: boolean;
  openBraceLine: number;
  closeBraceLine: number;
  hasBraces?: boolean;
  elseInfo?: {
    kind: "else" | "else-if";
    line: number;
    openLine: number;
    closeLine: number;
    hasBraces?: boolean;
  } | null;
}

export interface LogicalSplit {
  operator: "&&" | "||" | null;
  operands: string[];
}

export interface ArraySubscriptRef {
  full: string;
  varName: string;
  indexExpr: string;
}

/**
 * Strip string and char literals (replacing their contents with spaces) so
 * parenthesis/operator scanning never gets tricked by operators inside quotes.
 */
export function maskLiterals(src: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out.push(quote);
      i++;
      while (i < src.length) {
        if (src[i] === "\\" && i + 1 < src.length) {
          out.push(" ", " ");
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          out.push(quote);
          i++;
          break;
        }
        out.push(" ");
        i++;
      }
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      while (i < src.length) {
        out.push(" ");
        i++;
      }
      break;
    }
    out.push(ch);
    i++;
  }
  return out.join("");
}

export function extractBalancedParen(
  line: string,
  openParenIdx: number
): { inner: string; closeIdx: number } | null {
  if (line[openParenIdx] !== "(") return null;
  const masked = maskLiterals(line);
  let depth = 0;
  for (let i = openParenIdx; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return {
          inner: line.slice(openParenIdx + 1, i),
          closeIdx: i,
        };
      }
    }
  }
  return null;
}

export function extractForCondition(inner: string): string {
  const masked = maskLiterals(inner);
  const parts: string[] = [];
  let depth = 0;
  let bracketDepth = 0;
  let start = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth--;
    else if (ch === ";" && depth === 0 && bracketDepth === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(inner.slice(start));
  if (parts.length >= 2) {
    return parts[1].trim() || "true";
  }
  return inner.trim();
}

export function hasSideEffects(expr: string): boolean {
  const masked = maskLiterals(expr);
  if (/(\+\+|--)/.test(masked)) return true;
  // Assignment (=, +=, -=, *=, /=, %=, &=, |=, ^=, <<=, >>=) but not ==, !=, <=, >=
  for (let i = 0; i < masked.length; i++) {
    if (masked[i] === "=") {
      const prev = i > 0 ? masked[i - 1] : "";
      const next = i + 1 < masked.length ? masked[i + 1] : "";
      if (next === "=" || prev === "=" || prev === "!" || prev === "<" || prev === ">") {
        continue;
      }
      return true;
    }
  }
  // Function call: identifier followed by optional whitespace and '('
  if (/\b[A-Za-z_]\w*\s*\(/.test(masked)) return true;
  return false;
}

export function splitLogicalOperands(expr: string): LogicalSplit {
  const trimmed = expr.trim();
  const masked = maskLiterals(trimmed);

  // Strip outer redundant parens if they wrap the entire expression
  if (trimmed.startsWith("(") && trimmed.endsWith(")")) {
    const p = extractBalancedParen(trimmed, 0);
    if (p && p.closeIdx === trimmed.length - 1) {
      return splitLogicalOperands(p.inner);
    }
  }

  // Lowest precedence among logical ops is ||, then &&
  for (const targetOp of ["||", "&&"] as const) {
    const positions: number[] = [];
    let paren = 0;
    let bracket = 0;
    for (let i = 0; i < masked.length - 1; i++) {
      const ch = masked[i];
      if (ch === "(") paren++;
      else if (ch === ")") paren--;
      else if (ch === "[") bracket++;
      else if (ch === "]") bracket--;
      else if (paren === 0 && bracket === 0 && masked.slice(i, i + 2) === targetOp) {
        positions.push(i);
        i++;
      }
    }
    if (positions.length > 0) {
      const operands: string[] = [];
      let prev = 0;
      for (const pos of positions) {
        operands.push(trimmed.slice(prev, pos).trim());
        prev = pos + 2;
      }
      operands.push(trimmed.slice(prev).trim());
      return { operator: targetOp, operands };
    }
  }

  return { operator: null, operands: [trimmed] };
}

export function extractArraySubscripts(expr: string): ArraySubscriptRef[] {
  const masked = maskLiterals(expr);
  const refs: ArraySubscriptRef[] = [];
  const re = /\b([A-Za-z_]\w*)\s*\[/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const varName = m[1];
    const openBracket = m.index + m[0].length - 1;
    let depth = 0;
    let closeBracket = -1;
    for (let i = openBracket; i < masked.length; i++) {
      if (masked[i] === "[") depth++;
      else if (masked[i] === "]") {
        depth--;
        if (depth === 0) {
          closeBracket = i;
          break;
        }
      }
    }
    if (closeBracket !== -1) {
      refs.push({
        full: expr.slice(m.index, closeBracket + 1),
        varName,
        indexExpr: expr.slice(openBracket + 1, closeBracket).trim(),
      });
    }
  }
  return refs;
}

export function findBlockRange(
  lines: string[],
  startLineIdx: number,
  startCol: number
): { openLine: number; closeLine: number; hasBraces: boolean } {
  let openLine = -1;
  let depth = 0;

  for (let i = startLineIdx; i < lines.length; i++) {
    const masked = maskLiterals(lines[i]);
    const colStart = i === startLineIdx ? startCol : 0;
    for (let c = colStart; c < masked.length; c++) {
      const ch = masked[c];
      if (openLine === -1) {
        if (ch === "{") {
          openLine = i + 1;
          depth = 1;
        } else if (ch === ";") {
          return { openLine: i + 1, closeLine: i + 1, hasBraces: false };
        }
      } else {
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            return { openLine, closeLine: i + 1, hasBraces: true };
          }
        }
      }
    }
  }

  return { openLine: startLineIdx + 1, closeLine: startLineIdx + 1, hasBraces: false };
}

export function findElseBranch(
  lines: string[],
  ifCloseLine: number
): ParsedCondition["elseInfo"] {
  for (const idx of [ifCloseLine - 1, ifCloseLine]) {
    if (idx < 0 || idx >= lines.length) continue;
    const masked = maskLiterals(lines[idx]);
    const match = /\belse\b/.exec(masked);
    if (!match) continue;
    const afterElse = masked.slice(match.index + 4);
    const elseIfMatch = /^\s+if\s*\(/.exec(afterElse);
    if (elseIfMatch) {
      const openParen = match.index + 4 + elseIfMatch[0].length - 1;
      const paren = extractBalancedParen(lines[idx], openParen);
      const blk = paren
        ? findBlockRange(lines, idx, paren.closeIdx + 1)
        : { openLine: idx + 1, closeLine: idx + 1 };
      return {
        kind: "else-if",
        line: idx + 1,
        openLine: blk.openLine,
        closeLine: blk.closeLine,
      };
    }
    const blk = findBlockRange(lines, idx, match.index + 4);
    return {
      kind: "else",
      line: idx + 1,
      openLine: blk.openLine,
      closeLine: blk.closeLine,
    };
  }
  return null;
}

export function parseConditionLine(
  lines: string[],
  lineNum: number
): ParsedCondition | null {
  if (lineNum < 1 || lineNum > lines.length) return null;
  const rawLine = lines[lineNum - 1];
  const masked = maskLiterals(rawLine);

  // do-while closing: `} while (cond);`
  const doWhileMatch = /^\s*(?:\}\s*)?while\s*\(/.exec(masked);
  if (doWhileMatch && /^\s*\}/.test(masked)) {
    const paren = extractBalancedParen(rawLine, doWhileMatch[0].length - 1);
    if (paren && masked.slice(paren.closeIdx + 1).trim().startsWith(";")) {
      const expr = paren.inner.trim();
      return {
        kind: "do-while",
        line: lineNum,
        sourceText: rawLine.trim(),
        expression: expr,
        hasSideEffects: hasSideEffects(expr),
        openBraceLine: lineNum,
        closeBraceLine: lineNum,
      };
    }
  }

  // else if / if
  const elseIfMatch = /^(?:\s*\}\s*)?\s*else\s+if\s*\(/.exec(masked);
  const ifMatch = !elseIfMatch ? /^\s*if\s*\(/.exec(masked) : null;
  const condIfMatch = elseIfMatch || ifMatch;
  if (condIfMatch) {
    const paren = extractBalancedParen(rawLine, condIfMatch[0].length - 1);
    if (!paren) return null;
    const expr = paren.inner.trim();
    const blk = findBlockRange(lines, lineNum - 1, paren.closeIdx + 1);
    const elseInfo = findElseBranch(lines, blk.closeLine);
    return {
      kind: elseIfMatch ? "else-if" : "if",
      line: lineNum,
      sourceText: `${elseIfMatch ? "else if" : "if"} (${expr})`,
      expression: expr,
      hasSideEffects: hasSideEffects(expr),
      openBraceLine: blk.openLine,
      closeBraceLine: blk.closeLine,
      hasBraces: blk.hasBraces,
      elseInfo,
    };
  }

  // for / while
  const loopMatch = /^\s*(for|while)\s*\(/.exec(masked);
  if (loopMatch) {
    const paren = extractBalancedParen(rawLine, loopMatch[0].length - 1);
    if (!paren) return null;
    if (masked.slice(paren.closeIdx + 1).trim().startsWith(";")) return null;
    const expr =
      loopMatch[1] === "for" ? extractForCondition(paren.inner) : paren.inner.trim();
    const blk = findBlockRange(lines, lineNum - 1, paren.closeIdx + 1);
    return {
      kind: loopMatch[1] as "for" | "while",
      line: lineNum,
      sourceText: `${loopMatch[1]} (${expr})`,
      expression: expr,
      hasSideEffects: hasSideEffects(expr),
      openBraceLine: blk.openLine,
      closeBraceLine: blk.closeLine,
      hasBraces: blk.hasBraces,
    };
  }

  // switch
  const switchMatch = /^\s*switch\s*\(/.exec(masked);
  if (switchMatch) {
    const paren = extractBalancedParen(rawLine, switchMatch[0].length - 1);
    if (!paren) return null;
    const expr = paren.inner.trim();
    const blk = findBlockRange(lines, lineNum - 1, paren.closeIdx + 1);
    return {
      kind: "switch",
      line: lineNum,
      sourceText: `switch (${expr})`,
      expression: expr,
      hasSideEffects: hasSideEffects(expr),
      openBraceLine: blk.openLine,
      closeBraceLine: blk.closeLine,
      hasBraces: blk.hasBraces,
    };
  }

  // ternary ?:
  const qIdx = masked.indexOf("?");
  if (qIdx !== -1 && masked.indexOf(":", qIdx + 1) !== -1) {
    const eqIdx = masked.indexOf("=");
    const start = eqIdx !== -1 && eqIdx < qIdx ? eqIdx + 1 : 0;
    const expr = rawLine.slice(start, qIdx).trim();
    if (expr) {
      return {
        kind: "ternary",
        line: lineNum,
        sourceText: rawLine.trim(),
        expression: expr,
        hasSideEffects: hasSideEffects(expr),
        openBraceLine: lineNum,
        closeBraceLine: lineNum,
      };
    }
  }

  return null;
}

/**
 * Format substitution and arithmetic reduction steps for an expression:
 * e.g. `nums[i] % 2 == 0` ->
 *   resolvedText: `nums[1] % 2 == 0`
 *   valuesText:   `8 % 2 == 0`
 *   reducedText:  `0 == 0`
 */
export function formatConditionSubstitution(
  expression: string,
  evaluate: (subExpr: string) => string | null
): {
  resolvedText: string;
  valuesText: string;
  reducedText: string;
} {
  let resolvedText = expression;
  const subscripts = extractArraySubscripts(expression);
  for (const sub of subscripts) {
    if (/^[A-Za-z_]\w*$/.test(sub.indexExpr)) {
      const idxVal = evaluate(sub.indexExpr);
      if (idxVal !== null) {
        resolvedText = resolvedText.replace(sub.full, `${sub.varName}[${idxVal}]`);
      }
    }
  }

  let valuesText = resolvedText;
  for (const sub of extractArraySubscripts(resolvedText)) {
    const elemVal = evaluate(sub.full);
    if (elemVal !== null) {
      valuesText = valuesText.replace(sub.full, elemVal);
    }
  }

  // Replace remaining standalone identifiers (not followed by [ or ()
  const maskedVals = maskLiterals(valuesText);
  const identMatches: Array<{ start: number; end: number; name: string }> = [];
  const identRe = /\b([A-Za-z_]\w*)\b/g;
  let m: RegExpExecArray | null;
  const KEYWORDS = new Set(["true", "false", "nullptr", "sizeof"]);
  while ((m = identRe.exec(maskedVals)) !== null) {
    const name = m[1];
    if (KEYWORDS.has(name)) continue;
    const after = maskedVals.slice(m.index + name.length).trimStart();
    if (after.startsWith("[") || after.startsWith("(")) continue;
    identMatches.push({ start: m.index, end: m.index + name.length, name });
  }
  for (let k = identMatches.length - 1; k >= 0; k--) {
    const { start, end, name } = identMatches[k];
    const v = evaluate(name);
    if (v !== null) {
      valuesText = valuesText.slice(0, start) + v + valuesText.slice(end);
    }
  }

  // Reduce binary comparison sides (e.g. `8 % 2 == 0` -> `0 == 0`)
  let reducedText = valuesText;
  const maskedForCmp = maskLiterals(valuesText);
  let cmpOp: string | null = null;
  let cmpIdx = -1;
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < maskedForCmp.length; i++) {
    const ch = maskedForCmp[i];
    if (ch === "(") paren++;
    else if (ch === ")") paren--;
    else if (ch === "[") bracket++;
    else if (ch === "]") bracket--;
    else if (paren === 0 && bracket === 0) {
      const two = maskedForCmp.slice(i, i + 2);
      if (two === "==" || two === "!=" || two === "<=" || two === ">=") {
        cmpOp = two;
        cmpIdx = i;
        break;
      }
      if ((ch === "<" || ch === ">") && maskedForCmp[i + 1] !== ch) {
        cmpOp = ch;
        cmpIdx = i;
        break;
      }
    }
  }

  if (cmpOp && cmpIdx !== -1) {
    const lhsRaw = valuesText.slice(0, cmpIdx).trim();
    const rhsRaw = valuesText.slice(cmpIdx + cmpOp.length).trim();
    // Use original expression sides for GDB evaluation if valuesText has literals,
    // or evaluate lhs/rhs directly
    const lhsEval = evaluate(lhsRaw) ?? lhsRaw;
    const rhsEval = evaluate(rhsRaw) ?? rhsRaw;
    reducedText = `${lhsEval} ${cmpOp} ${rhsEval}`;
  }

  return { resolvedText, valuesText, reducedText };
}

export function detectBranchOutcome(
  parsed: ParsedCondition,
  nextLine: number,
  sameFrame: boolean
): {
  result: boolean;
  takenStartLine: number;
  takenEndLine: number;
  dimmedStartLine?: number;
  dimmedEndLine?: number;
} {
  if (!sameFrame) {
    return {
      result: false,
      takenStartLine: nextLine,
      takenEndLine: nextLine,
    };
  }

  if (parsed.kind === "if" || parsed.kind === "else-if") {
    const hasBraces = parsed.hasBraces ?? parsed.closeBraceLine > parsed.openBraceLine;
    const enteredIf = hasBraces
      ? parsed.closeBraceLine > parsed.line
        ? nextLine >= parsed.openBraceLine &&
          nextLine < parsed.closeBraceLine &&
          nextLine !== parsed.line
        : nextLine === parsed.line
      : nextLine >= parsed.openBraceLine &&
        nextLine <= parsed.closeBraceLine &&
        nextLine !== parsed.line;

    if (enteredIf) {
      return {
        result: true,
        takenStartLine: parsed.openBraceLine,
        takenEndLine: parsed.closeBraceLine,
        dimmedStartLine: parsed.elseInfo?.openLine,
        dimmedEndLine: parsed.elseInfo?.closeLine,
      };
    }

    return {
      result: false,
      takenStartLine: parsed.elseInfo ? parsed.elseInfo.openLine : nextLine,
      takenEndLine: parsed.elseInfo ? parsed.elseInfo.closeLine : nextLine,
      dimmedStartLine: parsed.openBraceLine,
      dimmedEndLine: parsed.closeBraceLine,
    };
  }

  if (parsed.kind === "for" || parsed.kind === "while") {
    const enteredLoop = nextLine > parsed.line && nextLine <= parsed.closeBraceLine;
    if (enteredLoop) {
      return {
        result: true,
        takenStartLine: parsed.openBraceLine,
        takenEndLine: parsed.closeBraceLine,
      };
    }
    return {
      result: false,
      takenStartLine: nextLine,
      takenEndLine: nextLine,
      dimmedStartLine: parsed.openBraceLine,
      dimmedEndLine: parsed.closeBraceLine,
    };
  }

  return {
    result: nextLine !== parsed.line,
    takenStartLine: nextLine,
    takenEndLine: nextLine,
  };
}
