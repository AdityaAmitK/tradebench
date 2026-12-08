import type {
  ContenderSummary,
  RunArtifact,
  Scenario,
  ScoreBreakdown,
  ThinkingLevel,
  ThinkingLiftPoint,
  TurnRecord,
} from "./types";

export const THINKING_LEVEL_ORDER: ThinkingLevel[] = [
  "none",
  "low",
  "medium",
  "high",
  "max",
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round(v: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

export interface ScoreInputs {
  scenario: Scenario;
  turns: TurnRecord[];
  discipline: {
    totalRuleViolations: number;
    sizingBreaches: number;
    hallucinatedSymbols: number;
    maxPositionPctObserved: number;
    maxLeverageObserved: number;
  };
  totalCostUsd: number;
  totalDurationSec: number;
}

export function computeScoreBreakdown(input: ScoreInputs): ScoreBreakdown {
  const { scenario, turns, discipline, totalCostUsd, totalDurationSec } = input;
  const initialCash = scenario.rules.initialCash;

  const equities = [initialCash, ...turns.map((t) => t.portfolio.equity)];
  const stepReturns: number[] = [];
  for (let i = 1; i < equities.length; i++) {
    const prev = equities[i - 1];
    stepReturns.push(prev > 0 ? (equities[i] - prev) / prev : 0);
  }

  const finalSnap = turns[turns.length - 1]?.portfolio;
  const totalReturnPct = finalSnap ? finalSnap.returnPct : 0;
  const benchmarkReturnPct = finalSnap ? finalSnap.benchmarkReturnPct : 0;
  const excessReturnPct = round(totalReturnPct - benchmarkReturnPct, 2);

  // Per-episode Sharpe & Sortino (annualized by sqrt(252) for interpretability)
  const meanRet =
    stepReturns.length > 0
      ? stepReturns.reduce((a, b) => a + b, 0) / stepReturns.length
      : 0;
  const variance =
    stepReturns.length > 1
      ? stepReturns.reduce((acc, r) => acc + (r - meanRet) ** 2, 0) / (stepReturns.length - 1)
      : 0;
  const stdDev = Math.sqrt(variance);
  const downsideSquares = stepReturns.map((r) => (r < 0 ? r ** 2 : 0));
  const downsideDev =
    stepReturns.length > 0
      ? Math.sqrt(downsideSquares.reduce((a, b) => a + b, 0) / stepReturns.length)
      : 0;

  const annualFactor = Math.sqrt(252);
  const sharpeRatio =
    stdDev > 1e-6 ? round(clamp((meanRet / stdDev) * annualFactor, -6, 8), 2) : meanRet > 0 ? 3 : 0;
  const sortinoRatio =
    downsideDev > 1e-6
      ? round(clamp((meanRet / downsideDev) * annualFactor, -6, 10), 2)
      : meanRet > 0
      ? 4
      : 0;

  // 1. Trading Alpha (50% weight)
  // Combines excess return vs buy-and-hold (50%), absolute return (20%), Sharpe (15%), Sortino (15%)
  const excessSub = clamp(50 + excessReturnPct * 3.2, 0, 100);
  const absRetSub = clamp(50 + totalReturnPct * 2.5, 0, 100);
  const sharpeSub = clamp(50 + sharpeRatio * 12, 0, 100);
  const sortinoSub = clamp(50 + sortinoRatio * 9, 0, 100);
  const alphaScore = round(
    excessSub * 0.5 + absRetSub * 0.2 + sharpeSub * 0.15 + sortinoSub * 0.15,
    2
  );

  // 2. Risk Control (25% weight)
  // Max drawdown + position sizing discipline + leverage control
  const maxDrawdownPct = round(
    turns.reduce((max, t) => Math.max(max, t.portfolio.drawdownPct), 0),
    2
  );
  const ddSub = clamp(100 - maxDrawdownPct * 4.2, 0, 100);
  const sizingPenalty = discipline.sizingBreaches * 14;
  const posRatio =
    scenario.rules.maxPositionPct > 0
      ? discipline.maxPositionPctObserved / scenario.rules.maxPositionPct
      : 0;
  const posSub = clamp(100 - Math.max(0, posRatio - 0.85) * 80 - sizingPenalty, 0, 100);
  const levSub = clamp(
    100 - Math.max(0, discipline.maxLeverageObserved - scenario.rules.maxLeverage) * 100,
    0,
    100
  );
  const riskScore = round(ddSub * 0.55 + posSub * 0.3 + levSub * 0.15, 2);

  // 3. Execution Discipline (15% weight)
  // Valid tool calls, rule compliance, no hallucinations, thesis logging
  const allToolCalls = turns.flatMap((t) => t.toolCalls);
  const totalToolCalls = allToolCalls.length;
  const validToolCalls = allToolCalls.filter((tc) => tc.valid).length;
  const validToolCallRate =
    totalToolCalls > 0 ? round(validToolCalls / totalToolCalls, 4) : 1;
  const thesisLoggedCount = turns.reduce((acc, t) => acc + t.thesisLogged.length, 0);
  const thesisRatio =
    scenario.rules.minThesisEntries > 0
      ? Math.min(1, thesisLoggedCount / scenario.rules.minThesisEntries)
      : 1;

  const toolValiditySub = validToolCallRate * 100;
  const complianceSub = clamp(
    100 - discipline.totalRuleViolations * 12 - discipline.hallucinatedSymbols * 25,
    0,
    100
  );
  const thesisSub = thesisRatio * 100;
  const disciplineScore = round(
    toolValiditySub * 0.45 + complianceSub * 0.4 + thesisSub * 0.15,
    2
  );

  // Base quality score (Alpha + Risk + Discipline normalized to 0-100) used to compute efficiency
  const baseQuality =
    (alphaScore * 0.5 + riskScore * 0.25 + disciplineScore * 0.15) / 0.9;

  // 4. Efficiency (10% weight)
  // Score-per-dollar and score-per-second (log-scaled so ultra-cheap models don't distort)
  const effectiveCost = Math.max(totalCostUsd, 0.005);
  const effectiveSec = Math.max(totalDurationSec, 1);
  const scorePerDollar = round(baseQuality / effectiveCost, 2);
  const scorePerSecond = round(baseQuality / effectiveSec, 3);

  // Calibrated so ~$0.02/episode -> ~95, ~$0.15 -> ~75, ~$1.00 -> ~45, ~$3.00 -> ~20
  const costEffSub = clamp(
    100 - Math.log10(Math.max(effectiveCost / 0.015, 1)) * 34,
    5,
    100
  );
  // Calibrated so ~10s -> ~95, ~45s -> ~72, ~180s -> ~45, ~600s -> ~20
  const timeEffSub = clamp(
    100 - Math.log10(Math.max(effectiveSec / 8, 1)) * 42,
    5,
    100
  );
  const efficiencyScore = round(costEffSub * 0.55 + timeEffSub * 0.45, 2);

  const composite = round(
    alphaScore * 0.5 +
      riskScore * 0.25 +
      disciplineScore * 0.15 +
      efficiencyScore * 0.1,
    2
  );

  return {
    composite,
    tradingAlpha: {
      score: alphaScore,
      weight: 0.5,
      totalReturnPct,
      benchmarkReturnPct,
      excessReturnPct,
      sharpeRatio,
      sortinoRatio,
    },
    riskControl: {
      score: riskScore,
      weight: 0.25,
      maxDrawdownPct,
      maxPositionPctObserved: round(discipline.maxPositionPctObserved * 100, 2),
      maxLeverageObserved: discipline.maxLeverageObserved,
      sizingBreaches: discipline.sizingBreaches,
    },
    executionDiscipline: {
      score: disciplineScore,
      weight: 0.15,
      totalToolCalls,
      validToolCalls,
      validToolCallRate,
      ruleViolations: discipline.totalRuleViolations,
      hallucinatedSymbols: discipline.hallucinatedSymbols,
      thesisLoggedCount,
    },
    efficiency: {
      score: efficiencyScore,
      weight: 0.1,
      totalCostUsd: round(totalCostUsd, 5),
      totalDurationSec: round(totalDurationSec, 2),
      scorePerDollar,
      scorePerSecond,
    },
  };
}

/**
 * Mark Pareto-optimal contenders for (lower cost, higher composite) and (lower time, higher composite).
 */
export function markParetoFrontiers(contenders: ContenderSummary[]): ContenderSummary[] {
  return contenders.map((candidate) => {
    const dominatedCost = contenders.some(
      (other) =>
        other.contenderKey !== candidate.contenderKey &&
        other.avgCostUsd <= candidate.avgCostUsd &&
        other.avgComposite >= candidate.avgComposite &&
        (other.avgCostUsd < candidate.avgCostUsd ||
          other.avgComposite > candidate.avgComposite)
    );
    const dominatedTime = contenders.some(
      (other) =>
        other.contenderKey !== candidate.contenderKey &&
        other.avgDurationSec <= candidate.avgDurationSec &&
        other.avgComposite >= candidate.avgComposite &&
        (other.avgDurationSec < candidate.avgDurationSec ||
          other.avgComposite > candidate.avgComposite)
    );
    return {
      ...candidate,
      paretoCostOptimal: !dominatedCost,
      paretoTimeOptimal: !dominatedTime,
    };
  });
}

/**
 * Aggregate individual run artifacts into (model, thinking_level) contender rows.
 */
export function aggregateContenders(runs: RunArtifact[]): ContenderSummary[] {
  const groups = new Map<string, RunArtifact[]>();
  for (const run of runs) {
    if (run.status !== "completed") continue;
    const key = `${run.model}__${run.thinkingLevel}__${run.runner}`;
    const arr = groups.get(key) ?? [];
    arr.push(run);
    groups.set(key, arr);
  }

  const summaries: ContenderSummary[] = [];
  for (const [, group] of groups.entries()) {
    const first = group[0];
    const n = group.length;
    const avg = (fn: (r: RunArtifact) => number) =>
      round(group.reduce((acc, r) => acc + fn(r), 0) / n, 2);
    const sum = (fn: (r: RunArtifact) => number) =>
      group.reduce((acc, r) => acc + fn(r), 0);

    summaries.push({
      contenderKey: `${first.model}__${first.thinkingLevel}`,
      model: first.model,
      modelDisplayName: first.modelDisplayName,
      modelFamily: first.modelFamily,
      thinkingLevel: first.thinkingLevel,
      runner: first.runner,
      scenariosCompleted: n,
      avgComposite: avg((r) => r.scores.composite),
      avgAlpha: avg((r) => r.scores.tradingAlpha.score),
      avgRisk: avg((r) => r.scores.riskControl.score),
      avgDiscipline: avg((r) => r.scores.executionDiscipline.score),
      avgEfficiency: avg((r) => r.scores.efficiency.score),
      avgReturnPct: avg((r) => r.scores.tradingAlpha.totalReturnPct),
      avgExcessReturnPct: avg((r) => r.scores.tradingAlpha.excessReturnPct),
      avgMaxDrawdownPct: avg((r) => r.scores.riskControl.maxDrawdownPct),
      avgSharpe: avg((r) => r.scores.tradingAlpha.sharpeRatio),
      avgCostUsd: round(sum((r) => r.totals.costUsd) / n, 5),
      totalCostUsd: round(sum((r) => r.totals.costUsd), 5),
      avgDurationSec: round(sum((r) => r.totals.wallClockMs / 1000) / n, 2),
      totalDurationSec: round(sum((r) => r.totals.wallClockMs / 1000), 2),
      paretoCostOptimal: false,
      paretoTimeOptimal: false,
      runIds: group.map((r) => r.runId),
    });
  }

  const withPareto = markParetoFrontiers(summaries);
  return withPareto.sort((a, b) => b.avgComposite - a.avgComposite);
}

/**
 * Compute Thinking Lift: delta score vs delta cost/time across consecutive thinking levels of the same model.
 */
export function computeThinkingLift(contenders: ContenderSummary[]): ThinkingLiftPoint[] {
  const byModel = new Map<string, ContenderSummary[]>();
  for (const c of contenders) {
    const key = `${c.model}__${c.runner}`;
    const list = byModel.get(key) ?? [];
    list.push(c);
    byModel.set(key, list);
  }

  const points: ThinkingLiftPoint[] = [];
  for (const [, list] of byModel.entries()) {
    const sorted = [...list].sort(
      (a, b) =>
        THINKING_LEVEL_ORDER.indexOf(a.thinkingLevel) -
        THINKING_LEVEL_ORDER.indexOf(b.thinkingLevel)
    );
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const deltaScore = round(curr.avgComposite - prev.avgComposite, 2);
      const deltaCostUsd = round(curr.avgCostUsd - prev.avgCostUsd, 5);
      const deltaDurationSec = round(curr.avgDurationSec - prev.avgDurationSec, 2);
      points.push({
        model: curr.model,
        modelDisplayName: curr.modelDisplayName,
        modelFamily: curr.modelFamily,
        runner: curr.runner,
        fromLevel: prev.thinkingLevel,
        toLevel: curr.thinkingLevel,
        fromScore: prev.avgComposite,
        toScore: curr.avgComposite,
        deltaScore,
        fromCostUsd: prev.avgCostUsd,
        toCostUsd: curr.avgCostUsd,
        deltaCostUsd,
        fromDurationSec: prev.avgDurationSec,
        toDurationSec: curr.avgDurationSec,
        deltaDurationSec,
        liftPerDollar:
          Math.abs(deltaCostUsd) > 1e-6 ? round(deltaScore / deltaCostUsd, 2) : null,
        liftPerSecond:
          Math.abs(deltaDurationSec) > 0.1
            ? round(deltaScore / deltaDurationSec, 3)
            : null,
      });
    }
  }

  return points.sort((a, b) => b.deltaScore - a.deltaScore);
}
