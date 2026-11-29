export type EvalValue = number | boolean;

type TokenKind =
  | "number"
  | "bool"
  | "ident"
  | "op"
  | "lparen"
  | "rparen";

interface Token {
  kind: TokenKind;
  value: string;
}

const TWO_CHAR_OPS = new Set(["<=", ">=", "==", "!=", "&&", "||"]);
const ONE_CHAR_OPS = new Set(["<", ">", "+", "-", "*", "/", "%", "!"]);

export function tokenizeExpression(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === "(") {
      tokens.push({ kind: "lparen", value: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", value: ")" });
      i++;
      continue;
    }

    // Char literal: 'a' or '\n'
    if (ch === "'") {
      let code = 0;
      if (i + 1 < expr.length && expr[i + 1] === "\\") {
        const esc = expr[i + 2] || "";
        const map: Record<string, number> = {
          n: 10,
          t: 9,
          r: 13,
          "0": 0,
          "\\": 92,
          "'": 39,
        };
        code = map[esc] ?? esc.charCodeAt(0);
        i += 4;
      } else if (i + 2 < expr.length && expr[i + 2] === "'") {
        code = expr.charCodeAt(i + 1);
        i += 3;
      } else {
        throw new Error(`Invalid char literal at ${i}`);
      }
      tokens.push({ kind: "number", value: String(code) });
      continue;
    }

    // Two-char operators MUST be checked before one-char operators so <= is never split
    const two = expr.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }

    if (ONE_CHAR_OPS.has(ch)) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }

    // Number (int or double)
    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < expr.length && /[0-9]/.test(expr[i + 1]))) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      tokens.push({ kind: "number", value: expr.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier / boolean / array subscript like nums[i]
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_]/.test(expr[j])) j++;
      // Handle optional [index] suffix as single identifier lookup if present
      if (j < expr.length && expr[j] === "[") {
        let depth = 0;
        let k = j;
        while (k < expr.length) {
          if (expr[k] === "[") depth++;
          else if (expr[k] === "]") {
            depth--;
            if (depth === 0) {
              k++;
              break;
            }
          }
          k++;
        }
        j = k;
      }
      const word = expr.slice(i, j);
      if (word === "true" || word === "false") {
        tokens.push({ kind: "bool", value: word });
      } else {
        tokens.push({ kind: "ident", value: word });
      }
      i = j;
      continue;
    }

    throw new Error(`Unexpected character '${ch}' in expression`);
  }

  return tokens;
}

class ExprParser {
  private pos = 0;

  constructor(
    private tokens: Token[],
    private vars: Record<string, EvalValue>
  ) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    const t = this.tokens[this.pos];
    this.pos += 1;
    return t;
  }

  private toNum(v: EvalValue): number {
    return typeof v === "boolean" ? (v ? 1 : 0) : v;
  }

  private toBool(v: EvalValue): boolean {
    return typeof v === "boolean" ? v : v !== 0;
  }

  public parse(): EvalValue {
    const val = this.parseOr();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected token '${this.tokens[this.pos].value}'`);
    }
    return val;
  }

  private parseOr(): EvalValue {
    let left = this.parseAnd();
    while (this.peek()?.kind === "op" && this.peek()?.value === "||") {
      this.consume();
      const right = this.parseAnd();
      left = this.toBool(left) || this.toBool(right);
    }
    return left;
  }

  private parseAnd(): EvalValue {
    let left = this.parseEquality();
    while (this.peek()?.kind === "op" && this.peek()?.value === "&&") {
      this.consume();
      const right = this.parseEquality();
      left = this.toBool(left) && this.toBool(right);
    }
    return left;
  }

  private parseEquality(): EvalValue {
    let left = this.parseRelational();
    while (
      this.peek()?.kind === "op" &&
      (this.peek()?.value === "==" || this.peek()?.value === "!=")
    ) {
      const op = this.consume().value;
      const right = this.parseRelational();
      const eq = this.toNum(left) === this.toNum(right);
      left = op === "==" ? eq : !eq;
    }
    return left;
  }

  private parseRelational(): EvalValue {
    let left = this.parseAdditive();
    while (
      this.peek()?.kind === "op" &&
      (this.peek()?.value === "<" ||
        this.peek()?.value === "<=" ||
        this.peek()?.value === ">" ||
        this.peek()?.value === ">=")
    ) {
      const op = this.consume().value;
      const right = this.parseAdditive();
      const l = this.toNum(left);
      const r = this.toNum(right);
      if (op === "<") left = l < r;
      else if (op === "<=") left = l <= r;
      else if (op === ">") left = l > r;
      else left = l >= r;
    }
    return left;
  }

  private parseAdditive(): EvalValue {
    let left = this.parseMultiplicative();
    while (
      this.peek()?.kind === "op" &&
      (this.peek()?.value === "+" || this.peek()?.value === "-")
    ) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      left = op === "+" ? this.toNum(left) + this.toNum(right) : this.toNum(left) - this.toNum(right);
    }
    return left;
  }

  private parseMultiplicative(): EvalValue {
    let left = this.parseUnary();
    while (
      this.peek()?.kind === "op" &&
      (this.peek()?.value === "*" ||
        this.peek()?.value === "/" ||
        this.peek()?.value === "%")
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      const l = this.toNum(left);
      const r = this.toNum(right);
      if (op === "*") left = l * r;
      else if (op === "/") {
        if (r === 0) throw new Error("Division by zero");
        left = Math.trunc(l / r);
      } else {
        if (r === 0) throw new Error("Modulo by zero");
        left = l % r;
      }
    }
    return left;
  }

  private parseUnary(): EvalValue {
    const t = this.peek();
    if (t?.kind === "op" && (t.value === "!" || t.value === "-" || t.value === "+")) {
      const op = this.consume().value;
      const operand = this.parseUnary();
      if (op === "!") return !this.toBool(operand);
      if (op === "-") return -this.toNum(operand);
      return this.toNum(operand);
    }
    return this.parsePrimary();
  }

  private parsePrimary(): EvalValue {
    const t = this.peek();
    if (!t) throw new Error("Unexpected end of expression");

    if (t.kind === "lparen") {
      this.consume();
      const inner = this.parseOr();
      const close = this.peek();
      if (close?.kind !== "rparen") {
        throw new Error("Missing closing parenthesis");
      }
      this.consume();
      return inner;
    }

    if (t.kind === "number") {
      this.consume();
      const n = Number(t.value);
      if (Number.isNaN(n)) throw new Error(`Invalid number ${t.value}`);
      return n;
    }

    if (t.kind === "bool") {
      this.consume();
      return t.value === "true";
    }

    if (t.kind === "ident") {
      this.consume();
      if (Object.prototype.hasOwnProperty.call(this.vars, t.value)) {
        return this.vars[t.value];
      }
      throw new Error(`Unknown variable '${t.value}'`);
    }

    throw new Error(`Unexpected token '${t.value}'`);
  }
}

export function evaluateConditionExpression(
  expr: string,
  vars: Record<string, EvalValue> = {}
): { ok: true; value: EvalValue; boolValue: boolean } | { ok: false } {
  try {
    const tokens = tokenizeExpression(expr);
    if (tokens.length === 0) return { ok: false };
    const parser = new ExprParser(tokens, vars);
    const value = parser.parse();
    const boolValue = typeof value === "boolean" ? value : value !== 0;
    return { ok: true, value, boolValue };
  } catch {
    return { ok: false };
  }
}
