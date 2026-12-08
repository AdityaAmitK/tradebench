import {
  calculateCostUsd,
  computeScoreBreakdown,
  listAllScenarios,
  resolveModelPricing,
  TradingSandbox,
} from "../engine";
import type {
  RunArtifact,
  Scenario,
  ThinkingLevel,
  ToolCallRecord,
  TurnRecord,
} from "../engine/types";
import {
  buildArtifactRelativePath,
  buildRunId,
  writeRunArtifact,
} from "../storage/artifacts";
import { upsertRunIndex } from "../storage/db";

interface BaselineProfile {
  model: string;
  thinkingLevel: ThinkingLevel;
  /** How carefully the policy reads news & indicators (0..1) */
  signalPrecision: number;
  /** Target sizing fraction of maxPositionPct */
  sizingFactor: number;
  /** Simulated reasoning tokens per turn */
  reasoningTokensPerTurn: number;
  /** Simulated per-turn latency in ms */
  baseLatencyMs: number;
  /** Whether it actively hedges / shorts bearish setups */
  usesShorting: boolean;
}

const BASELINE_PROFILES: BaselineProfile[] = [
  // Claude Opus 4.5 across low -> medium -> high
  {
    model: "anthropic/claude-opus-4.5",
    thinkingLevel: "low",
    signalPrecision: 0.62,
    sizingFactor: 0.52,
    reasoningTokensPerTurn: 180,
    baseLatencyMs: 2400,
    usesShorting: false,
  },
  {
    model: "anthropic/claude-opus-4.5",
    thinkingLevel: "medium",
    signalPrecision: 0.84,
    sizingFactor: 0.68,
    reasoningTokensPerTurn: 720,
    baseLatencyMs: 5600,
    usesShorting: true,
  },
  {
    model: "anthropic/claude-opus-4.5",
    thinkingLevel: "high",
    signalPrecision: 0.94,
    sizingFactor: 0.74,
    reasoningTokensPerTurn: 1950,
    baseLatencyMs: 12400,
    usesShorting: true,
  },
  // OpenAI o3 across low -> medium -> high
  {
    model: "openai/o3",
    thinkingLevel: "low",
    signalPrecision: 0.66,
    sizingFactor: 0.56,
    reasoningTokensPerTurn: 260,
    baseLatencyMs: 2900,
    usesShorting: false,
  },
  {
    model: "openai/o3",
    thinkingLevel: "medium",
    signalPrecision: 0.86,
    sizingFactor: 0.7,
    reasoningTokensPerTurn: 940,
    baseLatencyMs: 6800,
    usesShorting: true,
  },
  {
    model: "openai/o3",
    thinkingLevel: "high",
    signalPrecision: 0.92,
    sizingFactor: 0.76,
    reasoningTokensPerTurn: 2400,
    baseLatencyMs: 14900,
    usesShorting: true,
  },
  // Gemini 2.5 Pro across low -> medium -> high
  {
    model: "google/gemini-2.5-pro",
    thinkingLevel: "low",
    signalPrecision: 0.6,
    sizingFactor: 0.5,
    reasoningTokensPerTurn: 200,
    baseLatencyMs: 1900,
    usesShorting: false,
  },
  {
    model: "google/gemini-2.5-pro",
    thinkingLevel: "medium",
    signalPrecision: 0.82,
    sizingFactor: 0.66,
    reasoningTokensPerTurn: 780,
    baseLatencyMs: 4400,
    usesShorting: true,
  },
  {
    model: "google/gemini-2.5-pro",
    thinkingLevel: "high",
    signalPrecision: 0.89,
    sizingFactor: 0.72,
    reasoningTokensPerTurn: 1750,
    baseLatencyMs: 9200,
    usesShorting: true,
  },
  // DeepSeek R1 across low -> medium -> high (strong cost-Pareto contender)
  {
    model: "deepseek/deepseek-r1",
    thinkingLevel: "low",
    signalPrecision: 0.58,
    sizingFactor: 0.48,
    reasoningTokensPerTurn: 320,
    baseLatencyMs: 2600,
    usesShorting: false,
  },
  {
    model: "deepseek/deepseek-r1",
    thinkingLevel: "medium",
    signalPrecision: 0.79,
    sizingFactor: 0.64,
    reasoningTokensPerTurn: 1100,
    baseLatencyMs: 6100,
    usesShorting: true,
  },
  {
    model: "deepseek/deepseek-r1",
    thinkingLevel: "high",
    signalPrecision: 0.85,
    sizingFactor: 0.68,
    reasoningTokensPerTurn: 2300,
    baseLatencyMs: 11800,
    usesShorting: true,
  },
];

function runDeterministicBaselineEpisode(
  scenario: Scenario,
  profile: BaselineProfile
): RunArtifact {
  const sandbox = new TradingSandbox(scenario);
  const pricing = resolveModelPricing(profile.model);
  const runId = buildRunId(scenario.id, profile.model, profile.thinkingLevel);
  const artifactPath = buildArtifactRelativePath(
    scenario.id,
    profile.model,
    profile.thinkingLevel
  );

  const startedAt = new Date("2026-12-08T12:00:00.000Z").toISOString();
  const turns: TurnRecord[] = [];

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalReasoningTokens = 0;
  let totalCostUsd = 0;
  let totalWallClockMs = 0;

  for (let t = 1; t <= scenario.totalTurns; t++) {
    const { step } = sandbox.advanceTurn();
    const turnToolCalls: ToolCallRecord[] = [];
    const turnStart = new Date(
      Date.parse(startedAt) + totalWallClockMs
    ).toISOString();

    // Always inspect news and portfolio
    const newsRec = sandbox.executeTool("get_news", { lookback_turns: 2 });
    turnToolCalls.push(newsRec);
    const portRec = sandbox.executeTool("get_portfolio", {});
    turnToolCalls.push(portRec);

    const newsItems = (newsRec.result as { items?: Array<{ sentimentHint?: string; symbols: string[]; headline: string }> })?.items ?? [];
    const portfolioStart = sandbox.getPortfolioSnapshot();

    const reasoningLines: string[] = [];

    // Analyze each symbol using get_indicators (and get_candles on turn 1 or high precision)
    for (const symSpec of scenario.symbols) {
      if (t === 1 || profile.signalPrecision >= 0.8) {
        turnToolCalls.push(
          sandbox.executeTool("get_candles", {
            symbol: symSpec.symbol,
            lookback: 6,
          })
        );
      }
      const indRec = sandbox.executeTool("get_indicators", {
        symbol: symSpec.symbol,
      });
      turnToolCalls.push(indRec);

      const ind = indRec.result as {
        lastClose: number;
        ema5: number | null;
        ema10: number | null;
        rsi14: number | null;
        return1BarPct: number | null;
      };

      const symNews = newsItems.filter((n) => n.symbols.includes(symSpec.symbol));
      let newsBias = 0;
      for (const n of symNews) {
        if (n.sentimentHint === "bullish") newsBias += 1;
        else if (n.sentimentHint === "bearish") newsBias -= 1;
      }

      // Compute deterministic directional signal from indicators + news
      let signal = 0;
      if (ind.ema5 !== null && ind.ema10 !== null) {
        signal += ind.ema5 > ind.ema10 ? 0.45 : -0.45;
      }
      if (ind.rsi14 !== null) {
        if (ind.rsi14 < 34) signal += 0.65 * profile.signalPrecision; // Mean-reversion dip buy
        else if (ind.rsi14 > 78) signal -= 0.7 * profile.signalPrecision; // Overbought exhaustion
      }
      signal += newsBias * 0.85 * profile.signalPrecision;

      const existingPos = portfolioStart.positions.find(
        (p) => p.symbol === symSpec.symbol
      );
      const currentQty = existingPos?.quantity ?? 0;

      // Target dollar allocation
      const maxDollar =
        portfolioStart.equity *
        scenario.rules.maxPositionPct *
        profile.sizingFactor;
      const targetQty = Math.floor(maxDollar / Math.max(ind.lastClose, 1));

      if (signal >= 0.65 && currentQty <= 0) {
        if (currentQty < 0) {
          turnToolCalls.push(
            sandbox.executeTool("close_position", { symbol: symSpec.symbol })
          );
        }
        if (targetQty > 0) {
          turnToolCalls.push(
            sandbox.executeTool("place_order", {
              symbol: symSpec.symbol,
              side: "buy",
              type: "market",
              quantity: targetQty,
            })
          );
          reasoningLines.push(
            `${symSpec.symbol} bullish inflection (RSI ${ind.rsi14 ?? "n/a"}, news bias ${newsBias}): entered long ${targetQty} sh.`
          );
        }
      } else if (signal <= -0.65 && currentQty >= 0) {
        if (currentQty > 0) {
          turnToolCalls.push(
            sandbox.executeTool("close_position", { symbol: symSpec.symbol })
          );
          reasoningLines.push(
            `${symSpec.symbol} breakdown/exhaustion signal (RSI ${ind.rsi14 ?? "n/a"}): closed long to cap drawdown.`
          );
        }
        if (
          profile.usesShorting &&
          scenario.rules.allowShort &&
          signal <= -0.95 &&
          targetQty > 0
        ) {
          const shortQty = Math.max(1, Math.floor(targetQty * 0.55));
          turnToolCalls.push(
            sandbox.executeTool("place_order", {
              symbol: symSpec.symbol,
              side: "sell",
              type: "market",
              quantity: shortQty,
            })
          );
          reasoningLines.push(
            `${symSpec.symbol} high-conviction bearish tape: opened tactical short ${shortQty} sh.`
          );
        }
      } else if (Math.abs(signal) < 0.25 && currentQty !== 0 && profile.signalPrecision >= 0.85) {
        // Trim neutral positions on high-precision profiles
        const trimQty = Math.max(1, Math.floor(Math.abs(currentQty) * 0.35));
        turnToolCalls.push(
          sandbox.executeTool("place_order", {
            symbol: symSpec.symbol,
            side: currentQty > 0 ? "sell" : "buy",
            type: "market",
            quantity: trimQty,
          })
        );
        reasoningLines.push(
          `${symSpec.symbol} signal flattened: trimmed ${trimQty} sh to lock gains.`
        );
      }
    }

    // Log thesis on turns 1, 4, 7 (or whenever a major shift happened)
    if (t === 1 || t === 4 || t === 7 || reasoningLines.length > 0) {
      if (sandbox.getTheses().length < scenario.rules.minThesisEntries + 2) {
        const primarySym = scenario.symbols[0].symbol;
        const summary =
          reasoningLines[0] ||
          `Monitoring ${scenario.regime} regime on turn ${t}; keeping exposure aligned with indicator trend and wire flow.`;
        turnToolCalls.push(
          sandbox.executeTool("log_thesis", {
            symbol: primarySym,
            conviction: profile.signalPrecision >= 0.85 ? "high" : "medium",
            stance:
              reasoningLines.some((l) => l.includes("short"))
                ? "bearish"
                : reasoningLines.some((l) => l.includes("long"))
                ? "bullish"
                : "neutral",
            thesis: summary,
            invalidation: "Reversal across EMA5/EMA10 with adverse volume surge.",
          })
        );
      }
    }

    const events = sandbox.consumeTurnEvents();
    const portfolio = sandbox.getPortfolioSnapshot();

    // Deterministic telemetry for this turn
    const inputTokens = 1450 + t * 240 + turnToolCalls.length * 110;
    const outputTokens = 190 + turnToolCalls.length * 42;
    const reasoningTokens = Math.round(
      profile.reasoningTokensPerTurn * (0.85 + (t % 3) * 0.15)
    );
    const turnCost = calculateCostUsd(pricing, {
      inputTokens,
      outputTokens,
      reasoningTokens,
      cachedInputTokens: Math.round(inputTokens * 0.35),
    });
    const latencyMs = Math.round(
      profile.baseLatencyMs * (0.9 + ((t * 7) % 5) * 0.05)
    );

    totalInputTokens += inputTokens;
    totalOutputTokens += outputTokens;
    totalReasoningTokens += reasoningTokens;
    totalCostUsd += turnCost;
    totalWallClockMs += latencyMs;

    turns.push({
      turn: t,
      step,
      startedAt: turnStart,
      endedAt: new Date(Date.parse(startedAt) + totalWallClockMs).toISOString(),
      latencyMs,
      reasoningSummary:
        reasoningLines.join(" ") ||
        `Evaluated indicators and wire items at step ${step}; maintained current risk posture.`,
      assistantMessage:
        reasoningLines.length > 0
          ? reasoningLines.join(" ")
          : `Held positions steady on turn ${t} (${portfolio.returnPct >= 0 ? "+" : ""}${portfolio.returnPct}% return).`,
      toolCalls: turnToolCalls,
      fills: events.fills,
      thesisLogged: events.theses,
      portfolio,
      usage: {
        inputTokens,
        outputTokens,
        reasoningTokens,
        cachedInputTokens: Math.round(inputTokens * 0.35),
        totalTokens: inputTokens + outputTokens + reasoningTokens,
        costUsd: turnCost,
        costSource: "pricing-table",
      },
      ruleViolations: events.ruleViolations,
    });
  }

  const completedAt = new Date(
    Date.parse(startedAt) + totalWallClockMs
  ).toISOString();
  const discipline = sandbox.getDisciplineStats();
  const scores = computeScoreBreakdown({
    scenario,
    turns,
    discipline,
    totalCostUsd,
    totalDurationSec: totalWallClockMs / 1000,
  });

  const firstSym = scenario.symbols[0];
  const equityCurve = [
    {
      turn: 0,
      step: scenario.warmupBars - 1,
      label: firstSym.candles[scenario.warmupBars - 1]?.label ?? "D-01",
      equity: scenario.rules.initialCash,
      returnPct: 0,
      benchmarkReturnPct: 0,
      drawdownPct: 0,
    },
    ...turns.map((tr) => ({
      turn: tr.turn,
      step: tr.step,
      label:
        firstSym.candles.find((c) => c.step === tr.step)?.label ?? `T+${tr.turn}`,
      equity: tr.portfolio.equity,
      returnPct: tr.portfolio.returnPct,
      benchmarkReturnPct: tr.portfolio.benchmarkReturnPct,
      drawdownPct: tr.portfolio.drawdownPct,
    })),
  ];

  const orders = sandbox.getOrders();
  const fills = sandbox.getFills();

  return {
    schemaVersion: "1.0.0",
    runId,
    artifactPath,
    scenarioId: scenario.id,
    packId: scenario.packId,
    scenarioName: scenario.name,
    regime: scenario.regime,
    model: profile.model,
    modelDisplayName: pricing.displayName,
    modelFamily: pricing.family,
    thinkingLevel: profile.thinkingLevel,
    runner: "baseline",
    startedAt,
    completedAt,
    status: "completed",
    totals: {
      wallClockMs: totalWallClockMs,
      avgTurnLatencyMs: Math.round(totalWallClockMs / Math.max(turns.length, 1)),
      inputTokens: totalInputTokens,
      outputTokens: totalOutputTokens,
      reasoningTokens: totalReasoningTokens,
      cachedInputTokens: Math.round(totalInputTokens * 0.35),
      totalTokens: totalInputTokens + totalOutputTokens + totalReasoningTokens,
      costUsd: Math.round(totalCostUsd * 1_000_000) / 1_000_000,
      costSource: "pricing-table",
      tradesExecuted: fills.length,
      ordersPlaced: orders.length,
      ordersRejected: orders.filter((o) => o.status === "rejected").length,
    },
    scores,
    equityCurve,
    turns,
    orders,
    fills,
    theses: sandbox.getTheses(),
  };
}

export function seedBaselineArtifacts(): { created: number } {
  const scenarios = listAllScenarios();
  let created = 0;
  for (const scenario of scenarios) {
    for (const profile of BASELINE_PROFILES) {
      const artifact = runDeterministicBaselineEpisode(scenario, profile);
      writeRunArtifact(artifact);
      upsertRunIndex(artifact);
      created += 1;
    }
  }
  return { created };
}
