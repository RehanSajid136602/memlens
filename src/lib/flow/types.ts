export type FlowNodeShape =
  | "terminal"
  | "statement"
  | "io"
  | "condition"
  | "loop"
  | "call";

export interface CfgNode {
  id: string;
  shape: FlowNodeShape;
  label: string;
  codeText: string;
  startLine: number;
  endLine: number;
  isLoopHeader?: boolean;
  isReturn?: boolean;
}

export type CfgEdgeKind = "normal" | "true" | "false" | "back" | "break" | "continue";

export interface CfgEdge {
  id: string;
  source: string;
  target: string;
  kind: CfgEdgeKind;
  label?: string;
}

export interface FunctionCfg {
  name: string;
  startLine: number;
  endLine: number;
  nodes: CfgNode[];
  edges: CfgEdge[];
}

export interface ProgramCfg {
  functions: FunctionCfg[];
  hasSyntaxError: boolean;
}

export interface DerivedFlowState {
  activeNodeId: string | null;
  visitedCounts: Record<string, number>;
  takenEdgeIds: Set<string>;
  lastActiveEdgeId: string | null;
  conditionVerdicts: Record<string, "true" | "false">;
  loopIterations: Record<string, number>;
}
