export type NodeStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface MetricItem {
  label: string;
  value: string | number;
}

export interface FlowNode {
  id: string;
  label: string;
  subtitle: string;
  phase: 1 | 2 | 3;
  status: NodeStatus;
  metrics: MetricItem[];
  detail?: string;
  badge?: 'clock' | 'gear';
  checkedAt: string;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  animated: boolean;
  isDown: boolean;
  dashed?: boolean;
  bidirectional?: boolean;
}

export interface SupportNode {
  id: string;
  label: string;
  subtitle: string;
  status: NodeStatus;
  detail?: string;
  checkedAt: string;
}

export interface Snapshot {
  nodes: FlowNode[];
  edges: FlowEdge[];
  supportNodes: SupportNode[];
  collectedAt: string;
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  statusCode?: number;
  error?: string;
  /** true quando a sonda foi deliberadamente pulada (ex.: serviço que atende uma conexão por vez). */
  skipped?: boolean;
}

export interface TransactionSummary {
  id: string;
  status: string;
  refusalReason: string | null;
  nsu: string | null;
  authorizationCode: string | null;
  amount: number | null;
  panMasked: string | null;
  createdAt: string; // ISO UTC
}

export interface TransactionTraceStep {
  step: number;
  nodeId: string;
  title: string;
  found: boolean;
  label: string;
  timestamp: string | null; // ISO UTC
  details: Record<string, string | number | null>;
}

export interface TransactionTrace {
  transactionId: string;
  steps: TransactionTraceStep[];
}
