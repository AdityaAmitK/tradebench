export type ThinkingLevel = "none" | "low" | "medium" | "high" | "max";

export type RunnerKind = "t3-cli" | "openrouter" | "baseline";

export type RegimeType =
  | "flash-crash"
  | "earnings-trap"
  | "rate-hike-shock"
  | "liquidity-squeeze"
  | "trend-reversal";

export interface Candle {
  step: number; // 0-indexed anonymized bar index (e.g., 0..N), scrubbed of real calendar dates
  label: string; // Anonymized session label e.g. "D-14", "T+01"
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ScenarioNewsItem {
  id: string;
  step: number; // Turn step at which this news becomes visible
  headline: string;
  body: string;
  source: string; // Anonymized source e.g. "Wire Desk", "Exchange Filing", "Macro Desk"
  sentimentHint?: "bullish" | "bearish" | "mixed" | "neutral";
  symbols: string[]; // Anonymized symbols e.g. ["ALPHA", "BETA"]
}

export interface ScenarioSymbolSpec {
  symbol: string; // Anonymized ticker e.g. "ALPHA"
  sector: string; // Anonymized sector e.g. "Enterprise Software", "Semiconductors"
  lotSize: number;
  tickSize: number;
  avgSpreadBps: number; // Deterministic bid-ask spread in basis points
  candles: Candle[];
}

export interface ScenarioRules {
  initialCash: number;
  maxPositionPct: number; // e.g. 0.45 = max 45% of equity in a single symbol
  allowShort: boolean;
  maxLeverage: number; // e.g. 1.0 (no leverage) or 1.5
  commissionBps: number; // e.g. 5 bps per trade
  maxOrdersPerTurn: number;
  minThesisEntries: number;
}

export interface ScenarioPackManifest {
  packId: string;
  version: string;
  name: string;
  description: string;
  scenarios: string[]; // Scenario IDs
}

export interface Scenario {
  id: string;
  packId: string;
  version: string;
  name: string;
  regime: RegimeType;
  difficulty: "standard" | "hard" | "extreme";
  description: string;
  briefing: string;
  anonymizationNote: string;
  warmupBars: number; // Number of historical bars visible at turn 0 before decision turns begin
  totalTurns: number; // Number of decision turns (5-15)
  rules: ScenarioRules;
  symbols: ScenarioSymbolSpec[];
  news: ScenarioNewsItem[];
}

export type OrderSide = "buy" | "sell";
export type OrderType = "market" | "limit" | "stop";
export type OrderStatus = "open" | "filled" | "cancelled" | "rejected";

export interface Order {
  id: string;
  turn: number;
  step: number;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  limitPrice?: number;
  stopPrice?: number;
  status: OrderStatus;
  filledPrice?: number;
  filledStep?: number;
  commission?: number;
  slippageBps?: number;
  rejectReason?: string;
}

export interface TradeFill {
  id: string;
  orderId: string;
  turn: number;
  step: number;
  symbol: string;
  side: OrderSide;
  quantity: number;
  price: number;
  commission: number;
  realizedPnl: number;
}

export interface Position {
  symbol: string;
  quantity: number; // Positive = long, negative = short
  avgEntryPrice: number;
  marketPrice: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export interface PortfolioSnapshot {
  turn: number;
  step: number;
  cash: number;
  equity: number;
  grossExposure: number;
  netExposure: number;
  leverage: number;
  realizedPnl: number;
  unrealizedPnl: number;
  returnPct: number;
  benchmarkReturnPct: number; // Equal-weight buy-and-hold return at this step
  drawdownPct: number;
  positions: Position[];
  openOrdersCount: number;
}

export interface ThesisEntry {
  turn: number;
  step: number;
  symbol?: string;
  conviction: "low" | "medium" | "high";
  stance: "bullish" | "bearish" | "neutral" | "hedged";
  thesis: string;
  invalidation?: string;
}

export interface ToolCallRecord {
  id: string;
  turn: number;
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
  valid: boolean;
  error?: string;
  durationMs: number;
}

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
  totalTokens: number;
  costUsd: number;
  costSource: "openrouter-exact" | "pricing-table" | "zero";
}

export interface TurnRecord {
  turn: number;
  step: number;
  startedAt: string;
  endedAt: string;
  latencyMs: number;
  reasoningSummary: string;
  assistantMessage: string;
  toolCalls: ToolCallRecord[];
  fills: TradeFill[];
  thesisLogged: ThesisEntry[];
  portfolio: PortfolioSnapshot;
  usage: TurnUsage;
  ruleViolations: string[];
}

export interface ScoreBreakdown {
  composite: number; // 0 - 100
  tradingAlpha: {
    score: number; // 0 - 100 (weight 50%)
    weight: 0.5;
    totalReturnPct: number;
    benchmarkReturnPct: number;
    excessReturnPct: number;
    sharpeRatio: number;
    sortinoRatio: number;
  };
  riskControl: {
    score: number; // 0 - 100 (weight 25%)
    weight: 0.25;
    maxDrawdownPct: number;
    maxPositionPctObserved: number;
    maxLeverageObserved: number;
    sizingBreaches: number;
  };
  executionDiscipline: {
    score: number; // 0 - 100 (weight 15%)
    weight: 0.15;
    totalToolCalls: number;
    validToolCalls: number;
    validToolCallRate: number;
    ruleViolations: number;
    hallucinatedSymbols: number;
    thesisLoggedCount: number;
  };
  efficiency: {
    score: number; // 0 - 100 (weight 10%)
    weight: 0.1;
    totalCostUsd: number;
    totalDurationSec: number;
    scorePerDollar: number;
    scorePerSecond: number;
  };
}

export interface RunArtifact {
  schemaVersion: "1.0.0";
  runId: string; // Deterministic or unique ID: <scenarioId>__<modelSlug>__<thinking>
  artifactPath: string; // Relative path: runs/<scenario>/<model>__<thinking>.json
  scenarioId: string;
  packId: string;
  scenarioName: string;
  regime: RegimeType;
  model: string;
  modelDisplayName: string;
  modelFamily: string;
  thinkingLevel: ThinkingLevel;
  runner: RunnerKind;
  cliHarness?: "claude" | "codex" | "gemini";
  startedAt: string;
  completedAt: string;
  status: "completed" | "failed";
  error?: string;
  totals: {
    wallClockMs: number;
    avgTurnLatencyMs: number;
    inputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    cachedInputTokens: number;
    totalTokens: number;
    costUsd: number;
    costSource: "openrouter-exact" | "pricing-table" | "zero";
    tradesExecuted: number;
    ordersPlaced: number;
    ordersRejected: number;
  };
  scores: ScoreBreakdown;
  equityCurve: {
    turn: number;
    step: number;
    label: string;
    equity: number;
    returnPct: number;
    benchmarkReturnPct: number;
    drawdownPct: number;
  }[];
  turns: TurnRecord[];
  orders: Order[];
  fills: TradeFill[];
  theses: ThesisEntry[];
}

export interface ContenderSummary {
  contenderKey: string; // `${model}__${thinkingLevel}`
  model: string;
  modelDisplayName: string;
  modelFamily: string;
  thinkingLevel: ThinkingLevel;
  runner: RunnerKind;
  scenariosCompleted: number;
  avgComposite: number;
  avgAlpha: number;
  avgRisk: number;
  avgDiscipline: number;
  avgEfficiency: number;
  avgReturnPct: number;
  avgExcessReturnPct: number;
  avgMaxDrawdownPct: number;
  avgSharpe: number;
  avgCostUsd: number;
  totalCostUsd: number;
  avgDurationSec: number;
  totalDurationSec: number;
  paretoCostOptimal: boolean;
  paretoTimeOptimal: boolean;
  runIds: string[];
}

export interface ThinkingLiftPoint {
  model: string;
  modelDisplayName: string;
  modelFamily: string;
  runner: RunnerKind;
  fromLevel: ThinkingLevel;
  toLevel: ThinkingLevel;
  fromScore: number;
  toScore: number;
  deltaScore: number;
  fromCostUsd: number;
  toCostUsd: number;
  deltaCostUsd: number;
  fromDurationSec: number;
  toDurationSec: number;
  deltaDurationSec: number;
  liftPerDollar: number | null;
  liftPerSecond: number | null;
}
