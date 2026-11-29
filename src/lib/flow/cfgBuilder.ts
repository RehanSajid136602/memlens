import type { CfgEdge, CfgEdgeKind, CfgNode, FlowNodeShape, FunctionCfg, ProgramCfg } from "./types";

export interface SyntaxNodeLike {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  namedChildren: SyntaxNodeLike[];
  childForFieldName(fieldName: string): SyntaxNodeLike | null;
}

interface LoopContext {
  continueTargetId: string;
  breakTargetId: string;
}

interface SwitchContext {
  breakTargetId: string;
}

function truncateLabel(text: string, maxLen = 34): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function classifyStatementShape(node: SyntaxNodeLike): FlowNodeShape {
  const t = node.text;
  if (/\b(?:std::)?(?:cin|cout|cerr|getline|printf|scanf)\b/.test(t)) {
    return "io";
  }
  if (hasCallExpression(node)) {
    return "call";
  }
  return "statement";
}

function hasCallExpression(node: SyntaxNodeLike): boolean {
  if (node.type === "call_expression") return true;
  for (const child of node.namedChildren) {
    if (hasCallExpression(child)) return true;
  }
  return false;
}

function getFunctionName(fnNode: SyntaxNodeLike): string {
  const decl = fnNode.childForFieldName("declarator");
  if (!decl) return "anonymous";
  const findIdent = (n: SyntaxNodeLike): string | null => {
    if (n.type === "identifier" || n.type === "field_identifier") return n.text;
    const inner = n.childForFieldName("declarator");
    if (inner) {
      const res = findIdent(inner);
      if (res) return res;
    }
    for (const c of n.namedChildren) {
      const res = findIdent(c);
      if (res) return res;
    }
    return null;
  };
  return findIdent(decl) || "anonymous";
}

function stripOuterParens(text: string): string {
  const t = text.trim();
  if (t.startsWith("(") && t.endsWith(")")) {
    return t.slice(1, -1).trim();
  }
  return t;
}

class FunctionCfgBuilder {
  private nodes: CfgNode[] = [];
  private edges: CfgEdge[] = [];
  private idCounter = 0;
  private edgeCounter = 0;
  private loopStack: LoopContext[] = [];
  private switchStack: SwitchContext[] = [];
  private endNodeId: string;

  constructor(private fnName: string, private startLine: number, private endLine: number) {
    const startId = this.addNode({
      shape: "terminal",
      label: `Start ${fnName}()`,
      codeText: `${fnName}()`,
      startLine,
      endLine: startLine,
    });
    this.endNodeId = this.addNode({
      shape: "terminal",
      label: `End ${fnName}()`,
      codeText: `end ${fnName}()`,
      startLine: endLine,
      endLine,
    });
    this.startNodeId = startId;
  }

  public startNodeId: string;

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${this.fnName}_${prefix}_${this.idCounter}`;
  }

  private addNode(spec: Omit<CfgNode, "id">): string {
    const id = this.nextId(spec.shape);
    this.nodes.push({ id, ...spec });
    return id;
  }

  private addEdge(
    source: string,
    target: string,
    kind: CfgEdgeKind = "normal",
    label?: string
  ): void {
    this.edgeCounter += 1;
    this.edges.push({
      id: `${this.fnName}_e_${this.edgeCounter}`,
      source,
      target,
      kind,
      label,
    });
  }

  private createMergeNode(line: number): string {
    return this.addNode({
      shape: "statement",
      label: "continue",
      codeText: "",
      startLine: line,
      endLine: line,
    });
  }

  public build(body: SyntaxNodeLike | null): FunctionCfg {
    if (!body) {
      this.addEdge(this.startNodeId, this.endNodeId, "normal");
      return this.result();
    }

    const exits = this.visitBlock(body, [{ nodeId: this.startNodeId, kind: "normal" }]);
    for (const ex of exits) {
      this.addEdge(ex.nodeId, this.endNodeId, ex.kind, ex.label);
    }
    return this.result();
  }

  private result(): FunctionCfg {
    return {
      name: this.fnName,
      startLine: this.startLine,
      endLine: this.endLine,
      nodes: this.nodes,
      edges: this.edges,
    };
  }

  private connectAll(
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>,
    targetId: string
  ): void {
    for (const inc of incoming) {
      this.addEdge(inc.nodeId, targetId, inc.kind, inc.label);
    }
  }

  private visitBlock(
    block: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    let curr = incoming;
    for (const child of block.namedChildren) {
      if (curr.length === 0) break;
      curr = this.visitStatement(child, curr);
    }
    return curr;
  }

  private visitStatement(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const lineStart = stmt.startPosition.row + 1;
    const lineEnd = stmt.endPosition.row + 1;

    switch (stmt.type) {
      case "compound_statement":
        return this.visitBlock(stmt, incoming);

      case "if_statement":
        return this.visitIf(stmt, incoming);

      case "for_statement":
        return this.visitFor(stmt, incoming);

      case "for_range_loop":
        return this.visitRangeFor(stmt, incoming);

      case "while_statement":
        return this.visitWhile(stmt, incoming);

      case "do_statement":
        return this.visitDoWhile(stmt, incoming);

      case "switch_statement":
        return this.visitSwitch(stmt, incoming);

      case "break_statement": {
        const nodeId = this.addNode({
          shape: "statement",
          label: "break",
          codeText: "break;",
          startLine: lineStart,
          endLine: lineEnd,
        });
        this.connectAll(incoming, nodeId);
        const target =
          this.switchStack[this.switchStack.length - 1]?.breakTargetId ||
          this.loopStack[this.loopStack.length - 1]?.breakTargetId;
        if (target) {
          this.addEdge(nodeId, target, "break", "break");
        }
        return [];
      }

      case "continue_statement": {
        const nodeId = this.addNode({
          shape: "statement",
          label: "continue",
          codeText: "continue;",
          startLine: lineStart,
          endLine: lineEnd,
        });
        this.connectAll(incoming, nodeId);
        const target = this.loopStack[this.loopStack.length - 1]?.continueTargetId;
        if (target) {
          this.addEdge(nodeId, target, "continue", "continue");
        }
        return [];
      }

      case "return_statement": {
        const nodeId = this.addNode({
          shape: "statement",
          label: truncateLabel(stmt.text),
          codeText: stmt.text.trim(),
          startLine: lineStart,
          endLine: lineEnd,
          isReturn: true,
        });
        this.connectAll(incoming, nodeId);
        this.addEdge(nodeId, this.endNodeId, "normal");
        return [];
      }

      case "comment":
      case "preproc_include":
      case "preproc_def":
        return incoming;

      default: {
        const shape = classifyStatementShape(stmt);
        const nodeId = this.addNode({
          shape,
          label: truncateLabel(stmt.text),
          codeText: stmt.text.trim(),
          startLine: lineStart,
          endLine: lineEnd,
        });
        this.connectAll(incoming, nodeId);
        return [{ nodeId, kind: "normal" }];
      }
    }
  }

  private visitIf(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const condNode = stmt.childForFieldName("condition");
    const consNode = stmt.childForFieldName("consequence");
    const altNode = stmt.childForFieldName("alternative");
    const condText = condNode ? stripOuterParens(condNode.text) : "condition";
    const line = stmt.startPosition.row + 1;

    const condId = this.addNode({
      shape: "condition",
      label: truncateLabel(condText, 28),
      codeText: `if (${condText})`,
      startLine: line,
      endLine: condNode ? condNode.endPosition.row + 1 : line,
    });
    this.connectAll(incoming, condId);

    const exits: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> = [];

    if (consNode) {
      const consExits = this.visitStatement(consNode, [
        { nodeId: condId, kind: "true", label: "Yes" },
      ]);
      exits.push(...consExits);
    } else {
      exits.push({ nodeId: condId, kind: "true", label: "Yes" });
    }

    if (altNode) {
      // In tree-sitter-cpp, alternative is an `else_clause` wrapping either compound_statement or if_statement
      const inner =
        altNode.type === "else_clause" && altNode.namedChildren.length > 0
          ? altNode.namedChildren[0]
          : altNode;
      const altExits = this.visitStatement(inner, [
        { nodeId: condId, kind: "false", label: "No" },
      ]);
      exits.push(...altExits);
    } else {
      exits.push({ nodeId: condId, kind: "false", label: "No" });
    }

    return exits;
  }

  private visitFor(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const cond = stmt.childForFieldName("condition");
    const body = stmt.childForFieldName("body");
    const line = stmt.startPosition.row + 1;
    const condText = cond ? cond.text.trim() : "for loop";

    const headerId = this.addNode({
      shape: "loop",
      label: truncateLabel(condText, 28),
      codeText: stmt.text.split("{")[0].trim(),
      startLine: line,
      endLine: line,
      isLoopHeader: true,
    });
    this.connectAll(incoming, headerId);

    const exitMergeId = this.createMergeNode(stmt.endPosition.row + 1);
    // Remove synthetic merge node if not needed? Actually keeping a clean exit anchor or returning direct edges is cleaner.
    // Let's remove the synthetic merge node and instead track break targets cleanly if we use a pass-through or direct exit!
    this.nodes.pop(); // remove unused merge node; we'll use a dedicated loop exit anchor only if break occurs
    const breakAnchorId = this.addNode({
      shape: "statement",
      label: "after loop",
      codeText: "",
      startLine: stmt.endPosition.row + 1,
      endLine: stmt.endPosition.row + 1,
    });

    this.loopStack.push({ continueTargetId: headerId, breakTargetId: breakAnchorId });
    const bodyExits = body
      ? this.visitStatement(body, [{ nodeId: headerId, kind: "true", label: "Yes" }])
      : [{ nodeId: headerId, kind: "true" as CfgEdgeKind, label: "Yes" }];
    this.loopStack.pop();

    for (const ex of bodyExits) {
      this.addEdge(ex.nodeId, headerId, "back", "loop");
    }

    const hasBreakEdge = this.edges.some((e) => e.target === breakAnchorId);
    if (hasBreakEdge) {
      this.addEdge(headerId, breakAnchorId, "false", "No");
      return [{ nodeId: breakAnchorId, kind: "normal" }];
    }
    this.nodes = this.nodes.filter((n) => n.id !== breakAnchorId);
    return [{ nodeId: headerId, kind: "false", label: "No" }];
  }

  private visitRangeFor(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const body = stmt.childForFieldName("body");
    const line = stmt.startPosition.row + 1;
    const headerText = stmt.text.split("{")[0].trim();

    const headerId = this.addNode({
      shape: "loop",
      label: truncateLabel(headerText, 30),
      codeText: headerText,
      startLine: line,
      endLine: line,
      isLoopHeader: true,
    });
    this.connectAll(incoming, headerId);

    const breakAnchorId = this.addNode({
      shape: "statement",
      label: "after loop",
      codeText: "",
      startLine: stmt.endPosition.row + 1,
      endLine: stmt.endPosition.row + 1,
    });

    this.loopStack.push({ continueTargetId: headerId, breakTargetId: breakAnchorId });
    const bodyExits = body
      ? this.visitStatement(body, [{ nodeId: headerId, kind: "true", label: "next" }])
      : [{ nodeId: headerId, kind: "true" as CfgEdgeKind, label: "next" }];
    this.loopStack.pop();

    for (const ex of bodyExits) {
      this.addEdge(ex.nodeId, headerId, "back", "loop");
    }

    const hasBreakEdge = this.edges.some((e) => e.target === breakAnchorId);
    if (hasBreakEdge) {
      this.addEdge(headerId, breakAnchorId, "false", "done");
      return [{ nodeId: breakAnchorId, kind: "normal" }];
    }
    this.nodes = this.nodes.filter((n) => n.id !== breakAnchorId);
    return [{ nodeId: headerId, kind: "false", label: "done" }];
  }

  private visitWhile(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const cond = stmt.childForFieldName("condition");
    const body = stmt.childForFieldName("body");
    const line = stmt.startPosition.row + 1;
    const condText = cond ? stripOuterParens(cond.text) : "while";

    const headerId = this.addNode({
      shape: "loop",
      label: truncateLabel(condText, 28),
      codeText: `while (${condText})`,
      startLine: line,
      endLine: line,
      isLoopHeader: true,
    });
    this.connectAll(incoming, headerId);

    const breakAnchorId = this.addNode({
      shape: "statement",
      label: "after loop",
      codeText: "",
      startLine: stmt.endPosition.row + 1,
      endLine: stmt.endPosition.row + 1,
    });

    this.loopStack.push({ continueTargetId: headerId, breakTargetId: breakAnchorId });
    const bodyExits = body
      ? this.visitStatement(body, [{ nodeId: headerId, kind: "true", label: "Yes" }])
      : [{ nodeId: headerId, kind: "true" as CfgEdgeKind, label: "Yes" }];
    this.loopStack.pop();

    for (const ex of bodyExits) {
      this.addEdge(ex.nodeId, headerId, "back", "loop");
    }

    const hasBreakEdge = this.edges.some((e) => e.target === breakAnchorId);
    if (hasBreakEdge) {
      this.addEdge(headerId, breakAnchorId, "false", "No");
      return [{ nodeId: breakAnchorId, kind: "normal" }];
    }
    this.nodes = this.nodes.filter((n) => n.id !== breakAnchorId);
    return [{ nodeId: headerId, kind: "false", label: "No" }];
  }

  private visitDoWhile(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const body = stmt.childForFieldName("body");
    const cond = stmt.childForFieldName("condition");
    const condLine = cond ? cond.startPosition.row + 1 : stmt.endPosition.row + 1;
    const condText = cond ? stripOuterParens(cond.text) : "do-while";

    const condId = this.addNode({
      shape: "loop",
      label: truncateLabel(condText, 28),
      codeText: `while (${condText})`,
      startLine: condLine,
      endLine: condLine,
      isLoopHeader: true,
    });

    const breakAnchorId = this.addNode({
      shape: "statement",
      label: "after loop",
      codeText: "",
      startLine: stmt.endPosition.row + 1,
      endLine: stmt.endPosition.row + 1,
    });

    this.loopStack.push({ continueTargetId: condId, breakTargetId: breakAnchorId });
    const bodyExits = body ? this.visitStatement(body, incoming) : incoming;
    this.loopStack.pop();

    this.connectAll(bodyExits, condId);

    // Find first node of body for back-edge target
    const firstBodyNode = this.nodes.find(
      (n) =>
        n.id !== condId &&
        n.id !== breakAnchorId &&
        n.startLine >= stmt.startPosition.row + 1 &&
        n.startLine < condLine
    );
    if (firstBodyNode) {
      this.addEdge(condId, firstBodyNode.id, "back", "Yes");
    }

    const hasBreakEdge = this.edges.some((e) => e.target === breakAnchorId);
    if (hasBreakEdge) {
      this.addEdge(condId, breakAnchorId, "false", "No");
      return [{ nodeId: breakAnchorId, kind: "normal" }];
    }
    this.nodes = this.nodes.filter((n) => n.id !== breakAnchorId);
    return [{ nodeId: condId, kind: "false", label: "No" }];
  }

  private visitSwitch(
    stmt: SyntaxNodeLike,
    incoming: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }>
  ): Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> {
    const cond = stmt.childForFieldName("condition");
    const body = stmt.childForFieldName("body");
    const line = stmt.startPosition.row + 1;
    const condText = cond ? stripOuterParens(cond.text) : "switch";

    const switchId = this.addNode({
      shape: "condition",
      label: truncateLabel(`switch (${condText})`, 28),
      codeText: `switch (${condText})`,
      startLine: line,
      endLine: line,
    });
    this.connectAll(incoming, switchId);

    const exitAnchorId = this.addNode({
      shape: "statement",
      label: "end switch",
      codeText: "",
      startLine: stmt.endPosition.row + 1,
      endLine: stmt.endPosition.row + 1,
    });

    if (!body) {
      return [{ nodeId: switchId, kind: "normal" }];
    }

    this.switchStack.push({ breakTargetId: exitAnchorId });
    const caseExits: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> = [];
    let fallthrough: Array<{ nodeId: string; kind: CfgEdgeKind; label?: string }> = [];

    for (const child of body.namedChildren) {
      if (child.type === "case_statement") {
        const valNode = child.childForFieldName("value");
        const caseLabel = valNode ? `case ${valNode.text}` : "default";
        const caseIncoming = [
          { nodeId: switchId, kind: "normal" as CfgEdgeKind, label: caseLabel },
          ...fallthrough,
        ];
        const caseBodyNodes = child.namedChildren.filter((c) => c !== valNode);
        let curr = caseIncoming;
        for (const inner of caseBodyNodes) {
          if (curr.length === 0) break;
          curr = this.visitStatement(inner, curr);
        }
        fallthrough = curr;
      }
    }
    caseExits.push(...fallthrough);
    this.switchStack.pop();

    for (const ex of caseExits) {
      this.addEdge(ex.nodeId, exitAnchorId, ex.kind, ex.label);
    }

    return [{ nodeId: exitAnchorId, kind: "normal" }];
  }
}

function hasErrorNode(node: SyntaxNodeLike): boolean {
  if (node.type === "ERROR" || node.type === "MISSING") return true;
  for (const c of node.namedChildren) {
    if (hasErrorNode(c)) return true;
  }
  return false;
}

function collectFunctions(node: SyntaxNodeLike, out: SyntaxNodeLike[]): void {
  if (node.type === "function_definition") {
    out.push(node);
    return;
  }
  for (const child of node.namedChildren) {
    collectFunctions(child, out);
  }
}

export function buildProgramCfg(rootNode: SyntaxNodeLike): ProgramCfg {
  const fnNodes: SyntaxNodeLike[] = [];
  collectFunctions(rootNode, fnNodes);

  const functions: FunctionCfg[] = fnNodes.map((fn) => {
    const name = getFunctionName(fn);
    const startLine = fn.startPosition.row + 1;
    const endLine = fn.endPosition.row + 1;
    const body = fn.childForFieldName("body");
    const builder = new FunctionCfgBuilder(name, startLine, endLine);
    return builder.build(body);
  });

  return {
    functions,
    hasSyntaxError: hasErrorNode(rootNode),
  };
}
