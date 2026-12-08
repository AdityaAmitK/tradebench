import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  aggregateContenders,
  computeThinkingLift,
  markParetoFrontiers,
} from "../engine/scoring";
import type {
  ContenderSummary,
  RegimeType,
  RunArtifact,
  RunnerKind,
  ThinkingLevel,
  ThinkingLiftPoint,
} from "../engine/types";
import { loadRunArtifactById, scanAllRunArtifacts } from "./artifacts";

export interface RunIndexRow {
  runId: string;
  artifactPath: string;
  scenarioId: string;
  packId: string;
  scenarioName: string;
  regime: RegimeType;
  model: string;
  modelDisplayName: string;
  modelFamily: string;
  thinkingLevel: ThinkingLevel;
  runner: RunnerKind;
  status: string;
  startedAt: string;
  completedAt: string;
  compositeScore: number;
  alphaScore: number;
  riskScore: number;
  disciplineScore: number;
  efficiencyScore: number;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  excessReturnPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  costUsd: number;
  wallClockMs: number;
  totalTokens: number;
  tradesExecuted: number;
}

export interface LeaderboardFilter {
  modelFamily?: string;
  thinkingLevel?: ThinkingLevel;
  packId?: string;
  scenarioId?: string;
  runner?: RunnerKind;
}

let dbInstance: DatabaseSync | null = null;
let hasSyncedOnce = false;

export function getDbPath(): string {
  const rel = process.env.TRADEBENCH_DB_PATH || "data/tradebench.sqlite";
  return path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS runs (
      run_id TEXT PRIMARY KEY,
      artifact_path TEXT NOT NULL,
      scenario_id TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      scenario_name TEXT NOT NULL,
      regime TEXT NOT NULL,
      model TEXT NOT NULL,
      model_display_name TEXT NOT NULL,
      model_family TEXT NOT NULL,
      thinking_level TEXT NOT NULL,
      runner TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      composite_score REAL NOT NULL,
      alpha_score REAL NOT NULL,
      risk_score REAL NOT NULL,
      discipline_score REAL NOT NULL,
      efficiency_score REAL NOT NULL,
      total_return_pct REAL NOT NULL,
      benchmark_return_pct REAL NOT NULL,
      excess_return_pct REAL NOT NULL,
      max_drawdown_pct REAL NOT NULL,
      sharpe_ratio REAL NOT NULL,
      sortino_ratio REAL NOT NULL,
      cost_usd REAL NOT NULL,
      wall_clock_ms REAL NOT NULL,
      total_tokens INTEGER NOT NULL,
      trades_executed INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_runs_scenario ON runs(scenario_id);
    CREATE INDEX IF NOT EXISTS idx_runs_model ON runs(model, thinking_level);
    CREATE INDEX IF NOT EXISTS idx_runs_family ON runs(model_family);
    CREATE INDEX IF NOT EXISTS idx_runs_pack ON runs(pack_id);
    CREATE INDEX IF NOT EXISTS idx_runs_runner ON runs(runner);
  `);
  dbInstance = db;

  if (!hasSyncedOnce) {
    hasSyncedOnce = true;
    reindexAllRuns();
  }

  return db;
}

export function upsertRunIndex(artifact: RunArtifact): void {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO runs (
      run_id, artifact_path, scenario_id, pack_id, scenario_name, regime,
      model, model_display_name, model_family, thinking_level, runner, status,
      started_at, completed_at,
      composite_score, alpha_score, risk_score, discipline_score, efficiency_score,
      total_return_pct, benchmark_return_pct, excess_return_pct, max_drawdown_pct,
      sharpe_ratio, sortino_ratio, cost_usd, wall_clock_ms, total_tokens, trades_executed
    ) VALUES (
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?
    )
    ON CONFLICT(run_id) DO UPDATE SET
      artifact_path = excluded.artifact_path,
      scenario_name = excluded.scenario_name,
      status = excluded.status,
      completed_at = excluded.completed_at,
      composite_score = excluded.composite_score,
      alpha_score = excluded.alpha_score,
      risk_score = excluded.risk_score,
      discipline_score = excluded.discipline_score,
      efficiency_score = excluded.efficiency_score,
      total_return_pct = excluded.total_return_pct,
      benchmark_return_pct = excluded.benchmark_return_pct,
      excess_return_pct = excluded.excess_return_pct,
      max_drawdown_pct = excluded.max_drawdown_pct,
      sharpe_ratio = excluded.sharpe_ratio,
      sortino_ratio = excluded.sortino_ratio,
      cost_usd = excluded.cost_usd,
      wall_clock_ms = excluded.wall_clock_ms,
      total_tokens = excluded.total_tokens,
      trades_executed = excluded.trades_executed
  `);

  stmt.run(
    artifact.runId,
    artifact.artifactPath,
    artifact.scenarioId,
    artifact.packId,
    artifact.scenarioName,
    artifact.regime,
    artifact.model,
    artifact.modelDisplayName,
    artifact.modelFamily,
    artifact.thinkingLevel,
    artifact.runner,
    artifact.status,
    artifact.startedAt,
    artifact.completedAt,
    artifact.scores.composite,
    artifact.scores.tradingAlpha.score,
    artifact.scores.riskControl.score,
    artifact.scores.executionDiscipline.score,
    artifact.scores.efficiency.score,
    artifact.scores.tradingAlpha.totalReturnPct,
    artifact.scores.tradingAlpha.benchmarkReturnPct,
    artifact.scores.tradingAlpha.excessReturnPct,
    artifact.scores.riskControl.maxDrawdownPct,
    artifact.scores.tradingAlpha.sharpeRatio,
    artifact.scores.tradingAlpha.sortinoRatio,
    artifact.totals.costUsd,
    artifact.totals.wallClockMs,
    artifact.totals.totalTokens,
    artifact.totals.tradesExecuted
  );
}

export function reindexAllRuns(): { indexed: number } {
  const db = getDb();
  const artifacts = scanAllRunArtifacts();
  db.exec("DELETE FROM runs");
  for (const art of artifacts) {
    upsertRunIndex(art);
  }
  return { indexed: artifacts.length };
}

export function queryRuns(filter: LeaderboardFilter = {}): RunIndexRow[] {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (filter.modelFamily) {
    where.push("model_family = ?");
    params.push(filter.modelFamily);
  }
  if (filter.thinkingLevel) {
    where.push("thinking_level = ?");
    params.push(filter.thinkingLevel);
  }
  if (filter.packId) {
    where.push("pack_id = ?");
    params.push(filter.packId);
  }
  if (filter.scenarioId) {
    where.push("scenario_id = ?");
    params.push(filter.scenarioId);
  }
  if (filter.runner) {
    where.push("runner = ?");
    params.push(filter.runner);
  }

  const sql = `
    SELECT
      run_id as runId,
      artifact_path as artifactPath,
      scenario_id as scenarioId,
      pack_id as packId,
      scenario_name as scenarioName,
      regime,
      model,
      model_display_name as modelDisplayName,
      model_family as modelFamily,
      thinking_level as thinkingLevel,
      runner,
      status,
      started_at as startedAt,
      completed_at as completedAt,
      composite_score as compositeScore,
      alpha_score as alphaScore,
      risk_score as riskScore,
      discipline_score as disciplineScore,
      efficiency_score as efficiencyScore,
      total_return_pct as totalReturnPct,
      benchmark_return_pct as benchmarkReturnPct,
      excess_return_pct as excessReturnPct,
      max_drawdown_pct as maxDrawdownPct,
      sharpe_ratio as sharpeRatio,
      sortino_ratio as sortinoRatio,
      cost_usd as costUsd,
      wall_clock_ms as wallClockMs,
      total_tokens as totalTokens,
      trades_executed as tradesExecuted
    FROM runs
    ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY composite_score DESC, cost_usd ASC
  `;

  const stmt = db.prepare(sql);
  return stmt.all(...params) as unknown as RunIndexRow[];
}

export function queryLeaderboard(filter: LeaderboardFilter = {}): {
  contenders: ContenderSummary[];
  thinkingLift: ThinkingLiftPoint[];
  runs: RunIndexRow[];
  facets: {
    modelFamilies: string[];
    thinkingLevels: ThinkingLevel[];
    packIds: string[];
    runners: RunnerKind[];
  };
} {
  const allRows = queryRuns({});
  const rows = queryRuns(filter);

  // Aggregate filtered rows directly from SQLite rows for speed
  const groups = new Map<string, RunIndexRow[]>();
  for (const r of rows) {
    if (r.status !== "completed") continue;
    const key = `${r.model}__${r.thinkingLevel}__${r.runner}`;
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }

  const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  const rawContenders: ContenderSummary[] = [];

  for (const [, group] of groups.entries()) {
    const first = group[0];
    const n = group.length;
    const avg = (fn: (r: RunIndexRow) => number) =>
      round(group.reduce((a, b) => a + fn(b), 0) / n, 2);
    const sum = (fn: (r: RunIndexRow) => number) =>
      group.reduce((a, b) => a + fn(b), 0);

    rawContenders.push({
      contenderKey: `${first.model}__${first.thinkingLevel}`,
      model: first.model,
      modelDisplayName: first.modelDisplayName,
      modelFamily: first.modelFamily,
      thinkingLevel: first.thinkingLevel,
      runner: first.runner,
      scenariosCompleted: n,
      avgComposite: avg((r) => r.compositeScore),
      avgAlpha: avg((r) => r.alphaScore),
      avgRisk: avg((r) => r.riskScore),
      avgDiscipline: avg((r) => r.disciplineScore),
      avgEfficiency: avg((r) => r.efficiencyScore),
      avgReturnPct: avg((r) => r.totalReturnPct),
      avgExcessReturnPct: avg((r) => r.excessReturnPct),
      avgMaxDrawdownPct: avg((r) => r.maxDrawdownPct),
      avgSharpe: avg((r) => r.sharpeRatio),
      avgCostUsd: round(sum((r) => r.costUsd) / n, 5),
      totalCostUsd: round(sum((r) => r.costUsd), 5),
      avgDurationSec: round(sum((r) => r.wallClockMs / 1000) / n, 2),
      totalDurationSec: round(sum((r) => r.wallClockMs / 1000), 2),
      paretoCostOptimal: false,
      paretoTimeOptimal: false,
      runIds: group.map((r) => r.runId),
    });
  }

  const contenders = markParetoFrontiers(rawContenders).sort(
    (a, b) => b.avgComposite - a.avgComposite
  );
  const thinkingLift = computeThinkingLift(contenders);

  const facets = {
    modelFamilies: Array.from(new Set(allRows.map((r) => r.modelFamily))).sort(),
    thinkingLevels: Array.from(new Set(allRows.map((r) => r.thinkingLevel))) as ThinkingLevel[],
    packIds: Array.from(new Set(allRows.map((r) => r.packId))).sort(),
    runners: Array.from(new Set(allRows.map((r) => r.runner))) as RunnerKind[],
  };

  return { contenders, thinkingLift, runs: rows, facets };
}

export { loadRunArtifactById, aggregateContenders };
