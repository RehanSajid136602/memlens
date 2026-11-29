export interface CompilerDiagnostic {
  line: number;
  column: number;
  severity: "error" | "warning";
  message: string;
}

export interface MemoryField {
  name: string;
  type: string;
  value: string;
  address: string;
  size: number;
  isPointer?: boolean;
  pointerTarget?: string | null;
  isVptr?: boolean;
  children?: MemoryField[];
}

export interface ArrayElement {
  index: number;
  address: string;
  value: string;
  isPointer?: boolean;
  pointerTarget?: string | null;
}

export interface StackVariable {
  name: string;
  type: string;
  value: string;
  address: string;
  size: number;
  kind: "primitive" | "pointer" | "reference" | "array" | "struct";
  isReference?: boolean;
  aliasOf?: string | null;
  isPointer?: boolean;
  pointerTarget?: string | null;
  elements?: ArrayElement[];
  fields?: MemoryField[];
}

export interface StackFrame {
  level: number;
  function: string;
  file: string;
  line: number;
  returnAddress: string;
  variables: StackVariable[];
}

export interface HeapBlock {
  id: string;
  address: string;
  size: number;
  typeName: string;
  state: "allocated" | "freed";
  allocStep: number;
  freeStep?: number | null;
  value?: string;
  fields?: MemoryField[];
}

export interface ThreadInfo {
  id: string;
  targetId: string;
  state: string;
  current: boolean;
}

export interface FaultInfo {
  signal: string;
  meaning: string;
  line: number | null;
  file: string | null;
}

export type ConditionKind =
  | "if"
  | "else-if"
  | "else"
  | "while"
  | "do-while"
  | "for"
  | "switch"
  | "ternary";

export interface ConditionPart {
  text: string;
  valueText: string;
  result?: boolean;
  skipped?: boolean;
}

export interface ReadCellInfo {
  varName: string;
  index: number;
  address?: string;
  valueText?: string;
}

export interface ConditionEval {
  line: number;
  kind: ConditionKind;
  sourceText: string;
  resolvedText: string;
  valuesText: string;
  reducedText: string;
  parts: ConditionPart[];
  result: boolean;
  takenBranchStartLine: number;
  takenBranchEndLine: number;
  readCells?: ReadCellInfo[];
  readVars?: string[];
  iteration?: number;
  evaluable: boolean;
  note?: string;
  switchMatchedCase?: string;
}

export interface TraceStep {
  step: number;
  line: number;
  function: string;
  activeThreadId: string;
  threads: ThreadInfo[];
  frames: StackFrame[];
  heap: HeapBlock[];
  stdout: string;
  stderr: string;
  modifiedAddresses: string[];
  fault?: FaultInfo | null;
  conditionEval?: ConditionEval | null;
}

export interface TraceResponse {
  ok: boolean;
  compileError?: boolean;
  diagnostics?: CompilerDiagnostic[];
  rawCompilerOutput?: string;
  steps: TraceStep[];
  truncated?: boolean;
  error?: string;
}

export interface CppPreset {
  id: string;
  semester: string;
  title: string;
  subtitle: string;
  defaultStdin: string;
  code: string;
}

export interface ConditionBlockState {
  conditionLine: number;
  expression: string;
  status: "true" | "false";
  blockStartLine: number;
  blockEndLine: number;
  dimmedStartLine?: number;
  dimmedEndLine?: number;
  hasElse?: boolean;
  conditionEval?: ConditionEval | null;
}
