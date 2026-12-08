import {
  calculateCostUsd,
  computeScoreBreakdown,
  fetchOpenRouterCatalog,
  inferModelFamily,
  resolveModelPricing,
  TradingSandbox,
} from "../engine";
import type {
  RunArtifact,
  ThinkingLevel,
  ToolCallRecord,
  TurnRecord,
  TurnUsage,
} from "../engine/types";
import { buildArtifactRelativePath, buildRunId } from "../storage/artifacts";
import {
  buildSystemPrompt,
  buildTurnPrompt,
  SANDBOX_TOOL_DEFINITIONS,
} from "./prompt";
import type { EpisodeRunRequest, RunnerAdapter, RunnerEventListener } from "./types";

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

interface OpenRouterCompletionResponse {
  id?: string;
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: {
          name: string;
          arguments: string;
        };
      }>;
    };
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
    completion_tokens_details?: {
      reasoning_tokens?: number;
    };
  };
  error?: {
    message?: string;
    code?: number;
  };
}

function mapReasoningParam(level: ThinkingLevel): Record<string, unknown> | undefined {
  if (level === "none") {
    return { enabled: false };
  }
  const effortMap: Record<Exclude<ThinkingLevel, "none">, string> = {
    low: "low",
    medium: "medium",
    high: "high",
    max: "high",
  };
  return { effort: effortMap[level] };
}

export class OpenRouterRunner implements RunnerAdapter {
  public readonly kind = "openrouter" as const;

  public async runEpisode(
    req: EpisodeRunRequest,
    onEvent?: RunnerEventListener
  ): Promise<RunArtifact> {
    const apiKey = req.apiKey || process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      throw new Error(
        "OPENROUTER_API_KEY is not configured. Set it in .env or pass a BYOK key in the Run Console."
      );
    }

    const baseUrl = (
      process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1"
    ).replace(/\/$/, "");
    const sandbox = new TradingSandbox(req.scenario);
    const runId = buildRunId(req.scenario.id, req.model, req.thinkingLevel);
    const artifactPath = buildArtifactRelativePath(
      req.scenario.id,
      req.model,
      req.thinkingLevel
    );

    // Resolve live OpenRouter catalog pricing if available, falling back to config/pricing.json
    let pricing = resolveModelPricing(req.model);
    try {
      const catalog = await fetchOpenRouterCatalog();
      const hit = catalog.find((m) => m.id === req.model);
      if (hit) {
        pricing = {
          family: inferModelFamily(hit.id),
          provider: "openrouter",
          displayName: hit.name,
          ...hit.pricing,
        };
      }
    } catch {
      // Fallback to local pricing.json silently
    }

    const startedAt = new Date().toISOString();
    const episodeStartMs = performance.now();

    onEvent?.({
      type: "episode_started",
      timestamp: startedAt,
      runId,
      scenarioId: req.scenario.id,
      model: req.model,
      thinkingLevel: req.thinkingLevel,
      totalTurns: req.scenario.totalTurns,
    });

    const messages: ChatMessage[] = [
      { role: "system", content: buildSystemPrompt(req.scenario) },
    ];

    const turns: TurnRecord[] = [];
    const maxRounds = req.maxToolRoundsPerTurn ?? 8;

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalReasoningTokens = 0;
    let totalCachedTokens = 0;
    let totalCostUsd = 0;
    let usedExactCost = false;

    for (let t = 1; t <= req.scenario.totalTurns; t++) {
      const { step } = sandbox.advanceTurn();
      const snapAtStart = sandbox.getPortfolioSnapshot();
      const firstSym = req.scenario.symbols[0];
      const stepLabel =
        firstSym.candles.find((c) => c.step === step)?.label ?? `T+${t}`;
      const newNewsCount = req.scenario.news.filter((n) => n.step === step).length;

      const turnStartedAt = new Date().toISOString();
      const turnStartMs = performance.now();

      onEvent?.({
        type: "turn_started",
        timestamp: turnStartedAt,
        runId,
        scenarioId: req.scenario.id,
        model: req.model,
        thinkingLevel: req.thinkingLevel,
        turn: t,
        totalTurns: req.scenario.totalTurns,
      });

      messages.push({
        role: "user",
        content: buildTurnPrompt(
          t,
          req.scenario.totalTurns,
          stepLabel,
          snapAtStart,
          newNewsCount
        ),
      });

      const turnToolCalls: ToolCallRecord[] = [];
      const reasoningChunks: string[] = [];
      let assistantSummary = "";
      const turnUsage: TurnUsage = {
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        cachedInputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        costSource: "pricing-table",
      };

      for (let round = 0; round < maxRounds; round++) {
        const body: Record<string, unknown> = {
          model: req.model,
          messages,
          tools: SANDBOX_TOOL_DEFINITIONS,
          tool_choice: "auto",
          temperature: req.thinkingLevel === "none" ? 0.2 : 0.4,
        };
        const reasoningParam = mapReasoningParam(req.thinkingLevel);
        if (reasoningParam) {
          body.reasoning = reasoningParam;
        }

        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer":
              process.env.OPENROUTER_SITE_URL || "http://localhost:3000",
            "X-Title": process.env.OPENROUTER_APP_NAME || "TradeBench",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(120_000),
        });

        const payload = (await res.json()) as OpenRouterCompletionResponse;
        if (!res.ok || payload.error) {
          throw new Error(
            `OpenRouter API error (${res.status}): ${payload.error?.message || res.statusText}`
          );
        }

        const u = payload.usage;
        if (u) {
          const inTok = u.prompt_tokens ?? 0;
          const outTok = u.completion_tokens ?? 0;
          const reasTok = u.completion_tokens_details?.reasoning_tokens ?? 0;
          const cacheTok = u.prompt_tokens_details?.cached_tokens ?? 0;
          turnUsage.inputTokens += inTok;
          turnUsage.outputTokens += outTok;
          turnUsage.reasoningTokens += reasTok;
          turnUsage.cachedInputTokens += cacheTok;
          turnUsage.totalTokens += u.total_tokens ?? inTok + outTok;

          if (typeof u.cost === "number" && Number.isFinite(u.cost)) {
            turnUsage.costUsd += u.cost;
            turnUsage.costSource = "openrouter-exact";
            usedExactCost = true;
          } else {
            turnUsage.costUsd += calculateCostUsd(pricing, {
              inputTokens: inTok,
              outputTokens: outTok,
              reasoningTokens: reasTok,
              cachedInputTokens: cacheTok,
            });
          }
        }

        const msg = payload.choices?.[0]?.message;
        if (!msg) break;

        const reasoningText = msg.reasoning || msg.reasoning_content;
        if (reasoningText) {
          reasoningChunks.push(reasoningText.trim());
        }

        const toolCalls = msg.tool_calls ?? [];
        messages.push({
          role: "assistant",
          content: msg.content ?? null,
          tool_calls: toolCalls.length > 0 ? toolCalls : undefined,
        });

        if (toolCalls.length === 0) {
          assistantSummary = (msg.content ?? "").trim();
          break;
        }

        for (const call of toolCalls) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = call.function.arguments
              ? (JSON.parse(call.function.arguments) as Record<string, unknown>)
              : {};
          } catch {
            parsedArgs = { __raw: call.function.arguments };
          }

          const record = sandbox.executeTool(call.function.name, parsedArgs);
          turnToolCalls.push(record);

          onEvent?.({
            type: "tool_called",
            timestamp: new Date().toISOString(),
            runId,
            scenarioId: req.scenario.id,
            model: req.model,
            thinkingLevel: req.thinkingLevel,
            turn: t,
            totalTurns: req.scenario.totalTurns,
            toolName: call.function.name,
          });

          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(record.result),
          });
        }
      }

      const turnEndMs = performance.now();
      const turnLatencyMs = Math.round(turnEndMs - turnStartMs);
      const events = sandbox.consumeTurnEvents();
      const portfolio = sandbox.getPortfolioSnapshot();

      totalInputTokens += turnUsage.inputTokens;
      totalOutputTokens += turnUsage.outputTokens;
      totalReasoningTokens += turnUsage.reasoningTokens;
      totalCachedTokens += turnUsage.cachedInputTokens;
      totalCostUsd += turnUsage.costUsd;

      const turnRecord: TurnRecord = {
        turn: t,
        step,
        startedAt: turnStartedAt,
        endedAt: new Date().toISOString(),
        latencyMs: turnLatencyMs,
        reasoningSummary: reasoningChunks.join("\n").slice(0, 1200),
        assistantMessage: assistantSummary || "Turn completed.",
        toolCalls: turnToolCalls,
        fills: events.fills,
        thesisLogged: events.theses,
        portfolio,
        usage: {
          ...turnUsage,
          costUsd: Math.round(turnUsage.costUsd * 1_000_000) / 1_000_000,
        },
        ruleViolations: events.ruleViolations,
      };
      turns.push(turnRecord);

      onEvent?.({
        type: "turn_completed",
        timestamp: turnRecord.endedAt,
        runId,
        scenarioId: req.scenario.id,
        model: req.model,
        thinkingLevel: req.thinkingLevel,
        turn: t,
        totalTurns: req.scenario.totalTurns,
        equity: portfolio.equity,
        returnPct: portfolio.returnPct,
        costUsd: totalCostUsd,
        latencyMs: turnLatencyMs,
      });
    }

    const wallClockMs = Math.round(performance.now() - episodeStartMs);
    const completedAt = new Date().toISOString();
    const discipline = sandbox.getDisciplineStats();
    const scores = computeScoreBreakdown({
      scenario: req.scenario,
      turns,
      discipline,
      totalCostUsd,
      totalDurationSec: wallClockMs / 1000,
    });

    const firstSym = req.scenario.symbols[0];
    const equityCurve = [
      {
        turn: 0,
        step: req.scenario.warmupBars - 1,
        label: firstSym.candles[req.scenario.warmupBars - 1]?.label ?? "D-01",
        equity: req.scenario.rules.initialCash,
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

    const artifact: RunArtifact = {
      schemaVersion: "1.0.0",
      runId,
      artifactPath,
      scenarioId: req.scenario.id,
      packId: req.scenario.packId,
      scenarioName: req.scenario.name,
      regime: req.scenario.regime,
      model: req.model,
      modelDisplayName: pricing.displayName,
      modelFamily: pricing.family,
      thinkingLevel: req.thinkingLevel,
      runner: "openrouter",
      startedAt,
      completedAt,
      status: "completed",
      totals: {
        wallClockMs,
        avgTurnLatencyMs: Math.round(wallClockMs / Math.max(turns.length, 1)),
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        reasoningTokens: totalReasoningTokens,
        cachedInputTokens: totalCachedTokens,
        totalTokens: totalInputTokens + totalOutputTokens,
        costUsd: Math.round(totalCostUsd * 1_000_000) / 1_000_000,
        costSource: usedExactCost ? "openrouter-exact" : "pricing-table",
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

    onEvent?.({
      type: "episode_completed",
      timestamp: completedAt,
      runId,
      scenarioId: req.scenario.id,
      model: req.model,
      thinkingLevel: req.thinkingLevel,
      compositeScore: scores.composite,
      costUsd: artifact.totals.costUsd,
      latencyMs: wallClockMs,
    });

    return artifact;
  }
}
