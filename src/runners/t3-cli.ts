import { spawn } from "node:child_process";
import {
  calculateCostUsd,
  computeScoreBreakdown,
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

type CliHarness = "claude" | "codex" | "gemini";

interface CliInvocationResult {
  text: string;
  reasoning?: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
}

interface ParsedTurnDirective {
  reasoning?: string;
  tool_calls?: Array<{
    name: string;
    arguments?: Record<string, unknown>;
  }>;
  summary?: string;
}

function detectHarness(model: string, explicit?: CliHarness): CliHarness {
  if (explicit) return explicit;
  const m = model.toLowerCase();
  if (m.includes("claude")) return "claude";
  if (m.includes("gemini")) return "gemini";
  return "codex";
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function buildCliArgs(
  harness: CliHarness,
  model: string,
  thinkingLevel: ThinkingLevel,
  prompt: string
): { bin: string; args: string[]; stdinText?: string } {
  if (harness === "claude") {
    const bin = process.env.TRADEBENCH_CLAUDE_BIN || "claude";
    const args = ["-p", "--output-format", "json", "--model", model, "--tools", ""];
    if (thinkingLevel !== "none") {
      args.push("--effort", thinkingLevel === "max" ? "max" : thinkingLevel);
    }
    return { bin, args, stdinText: prompt };
  }

  if (harness === "codex") {
    const bin = process.env.TRADEBENCH_CODEX_BIN || "codex";
    const effort =
      thinkingLevel === "none"
        ? "low"
        : thinkingLevel === "max"
        ? "max"
        : thinkingLevel;
    const args = [
      "exec",
      "--json",
      "--model",
      model,
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "-c",
      'approval_policy="never"',
      "-c",
      `model_reasoning_effort="${effort}"`,
      prompt,
    ];
    return { bin, args };
  }

  // Gemini / Antigravity CLI
  const bin = process.env.TRADEBENCH_GEMINI_BIN || "agy";
  const args = [
    "-p",
    prompt,
    "--output-format",
    "json",
    "--model",
    model,
    "--disable-slash-commands",
  ];
  if (thinkingLevel !== "none") {
    args.push("--effort", thinkingLevel === "max" ? "max" : thinkingLevel);
  }
  return { bin, args };
}

function parseCliOutput(
  harness: CliHarness,
  stdout: string,
  promptForEstimate: string
): CliInvocationResult {
  const trimmed = stdout.trim();
  const fallbackIn = estimateTokens(promptForEstimate);

  if (harness === "claude") {
    try {
      const json = JSON.parse(trimmed) as {
        result?: string;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
          output_tokens_details?: {
            thinking_tokens?: number;
          };
        };
      };
      const text = json.result ?? trimmed;
      const inTok =
        (json.usage?.input_tokens ?? 0) +
        (json.usage?.cache_creation_input_tokens ?? 0) +
        (json.usage?.cache_read_input_tokens ?? 0);
      return {
        text,
        inputTokens: inTok || fallbackIn,
        outputTokens: json.usage?.output_tokens ?? estimateTokens(text),
        reasoningTokens: json.usage?.output_tokens_details?.thinking_tokens ?? 0,
        cachedInputTokens: json.usage?.cache_read_input_tokens ?? 0,
      };
    } catch {
      return {
        text: trimmed,
        inputTokens: fallbackIn,
        outputTokens: estimateTokens(trimmed),
        reasoningTokens: 0,
        cachedInputTokens: 0,
      };
    }
  }

  if (harness === "codex") {
    // Codex --json emits JSONL events
    let lastText = "";
    let inTok = 0;
    let outTok = 0;
    let reasTok = 0;
    let cachedTok = 0;
    for (const line of trimmed.split("\n")) {
      try {
        const evt = JSON.parse(line) as {
          type?: string;
          item?: { text?: string; type?: string };
          usage?: {
            input_tokens?: number;
            cached_input_tokens?: number;
            output_tokens?: number;
            reasoning_tokens?: number;
            reasoning_output_tokens?: number;
          };
        };
        if (evt.item?.type === "agent_message" && evt.item.text) {
          lastText = evt.item.text;
        } else if (evt.item?.text && !lastText) {
          lastText = evt.item.text;
        }
        if (evt.usage) {
          inTok = evt.usage.input_tokens ?? inTok;
          cachedTok = evt.usage.cached_input_tokens ?? cachedTok;
          outTok = evt.usage.output_tokens ?? outTok;
          reasTok =
            evt.usage.reasoning_output_tokens ??
            evt.usage.reasoning_tokens ??
            reasTok;
        }
      } catch {
        // Ignore non-JSON lines
      }
    }
    const text = lastText || trimmed;
    return {
      text,
      inputTokens: inTok || fallbackIn,
      outputTokens: outTok || estimateTokens(text),
      reasoningTokens: reasTok,
      cachedInputTokens: cachedTok,
    };
  }

  try {
    const json = JSON.parse(trimmed) as {
      result?: string;
      text?: string;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        reasoning_tokens?: number;
      };
    };
    const text = json.result ?? json.text ?? trimmed;
    return {
      text,
      inputTokens: json.usage?.input_tokens ?? fallbackIn,
      outputTokens: json.usage?.output_tokens ?? estimateTokens(text),
      reasoningTokens: json.usage?.reasoning_tokens ?? 0,
      cachedInputTokens: 0,
    };
  } catch {
    return {
      text: trimmed,
      inputTokens: fallbackIn,
      outputTokens: estimateTokens(trimmed),
      reasoningTokens: 0,
      cachedInputTokens: 0,
    };
  }
}

function invokeLocalCli(
  harness: CliHarness,
  model: string,
  thinkingLevel: ThinkingLevel,
  prompt: string
): Promise<CliInvocationResult> {
  return new Promise((resolve, reject) => {
    const { bin, args, stdinText } = buildCliArgs(harness, model, thinkingLevel, prompt);
    const child = spawn(bin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`CLI harness "${bin}" timed out after 180s`));
    }, 180_000);

    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to launch CLI harness "${bin}": ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) {
        reject(
          new Error(
            `CLI harness "${bin}" exited with code ${code}: ${stderr.trim().slice(0, 400)}`
          )
        );
        return;
      }
      resolve(parseCliOutput(harness, stdout, prompt));
    });

    if (stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

function extractJsonDirective(rawText: string): ParsedTurnDirective {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : rawText.trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(candidate.slice(start, end + 1)) as ParsedTurnDirective;
    } catch {
      // Fall through
    }
  }
  return { summary: rawText.trim().slice(0, 500) };
}

export class T3CliRunner implements RunnerAdapter {
  public readonly kind = "t3-cli" as const;

  public async runEpisode(
    req: EpisodeRunRequest,
    onEvent?: RunnerEventListener
  ): Promise<RunArtifact> {
    const harness = detectHarness(req.model, req.cliHarness);
    const sandbox = new TradingSandbox(req.scenario);
    const pricing = resolveModelPricing(req.model);
    const runId = buildRunId(req.scenario.id, req.model, req.thinkingLevel);
    const artifactPath = buildArtifactRelativePath(
      req.scenario.id,
      req.model,
      req.thinkingLevel
    );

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

    const systemContext = buildSystemPrompt(req.scenario);
    const toolSchemaSummary = JSON.stringify(
      SANDBOX_TOOL_DEFINITIONS.map((t) => ({
        name: t.function.name,
        parameters: t.function.parameters,
      }))
    );

    const turns: TurnRecord[] = [];
    const maxRounds = req.maxToolRoundsPerTurn ?? 3;
    const historyLog: string[] = [];

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalReasoningTokens = 0;
    let totalCachedTokens = 0;
    let totalCostUsd = 0;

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

      let roundContext = buildTurnPrompt(
        t,
        req.scenario.totalTurns,
        stepLabel,
        snapAtStart,
        newNewsCount
      );

      for (let round = 0; round < maxRounds; round++) {
        const prompt = [
          systemContext,
          "",
          "HOW TO CALL SANDBOX TOOLS (CRITICAL):",
          "Do NOT look for native IDE/shell tools. You invoke TradeBench sandbox tools by returning them inside the `tool_calls` array of your JSON response. This harness executes every tool in `tool_calls` deterministically and returns the results to you in the next round of this turn.",
          "Example round-1 response to inspect data:",
          `{"reasoning": "Inspect indicators and wire news before sizing.", "tool_calls": [{"name": "get_indicators", "arguments": {"symbol": "${req.scenario.symbols[0].symbol}"}}, {"name": "get_news", "arguments": {"lookback_turns": 2}}]}`,
          "Example round-2 response to trade and finish the turn:",
          `{"reasoning": "Momentum and wire flow confirm entry.", "tool_calls": [{"name": "place_order", "arguments": {"symbol": "${req.scenario.symbols[0].symbol}", "side": "buy", "type": "market", "quantity": 100}}, {"name": "log_thesis", "arguments": {"symbol": "${req.scenario.symbols[0].symbol}", "conviction": "medium", "stance": "bullish", "thesis": "Trend continuation on expanding volume."}}], "summary": "Bought 100 shares and logged bullish thesis."}`,
          "",
          "AVAILABLE SANDBOX TOOLS (JSON Schema):",
          toolSchemaSummary,
          "",
          historyLog.length > 0
            ? `RECENT EPISODE LOG:\n${historyLog.slice(-6).join("\n")}\n`
            : "",
          roundContext,
          "",
          `Respond ONLY with a single raw JSON object (no markdown prose outside JSON):`,
          `{"reasoning": "brief rationale", "tool_calls": [{"name": "tool_name", "arguments": {...}}], "summary": "2-sentence turn summary when finished"}`,
          `If you include both action tool_calls (like place_order/log_thesis) AND a non-empty "summary", the harness will execute those tool_calls and end the turn immediately.`,
        ].join("\n");

        const cliRes = await invokeLocalCli(
          harness,
          req.model,
          req.thinkingLevel,
          prompt
        );

        const cost = calculateCostUsd(pricing, {
          inputTokens: cliRes.inputTokens,
          outputTokens: cliRes.outputTokens,
          reasoningTokens: cliRes.reasoningTokens,
          cachedInputTokens: cliRes.cachedInputTokens,
        });

        turnUsage.inputTokens += cliRes.inputTokens;
        turnUsage.outputTokens += cliRes.outputTokens;
        turnUsage.reasoningTokens += cliRes.reasoningTokens;
        turnUsage.cachedInputTokens += cliRes.cachedInputTokens;
        turnUsage.totalTokens += cliRes.inputTokens + cliRes.outputTokens;
        turnUsage.costUsd += cost;

        const directive = extractJsonDirective(cliRes.text);
        if (directive.reasoning) reasoningChunks.push(directive.reasoning);

        const calls = directive.tool_calls ?? [];
        if (calls.length === 0) {
          assistantSummary = directive.summary || "Turn completed.";
          break;
        }

        const resultsForNextRound: Array<{ tool: string; result: unknown }> = [];
        for (const call of calls) {
          const rec = sandbox.executeTool(call.name, call.arguments ?? {});
          turnToolCalls.push(rec);
          resultsForNextRound.push({ tool: call.name, result: rec.result });

          onEvent?.({
            type: "tool_called",
            timestamp: new Date().toISOString(),
            runId,
            scenarioId: req.scenario.id,
            model: req.model,
            thinkingLevel: req.thinkingLevel,
            turn: t,
            totalTurns: req.scenario.totalTurns,
            toolName: call.name,
          });
        }

        const hasReadTool = calls.some((c) =>
          ["get_candles", "get_indicators", "get_news", "get_portfolio"].includes(
            c.name
          )
        );
        if (directive.summary && (!hasReadTool || round === maxRounds - 1)) {
          assistantSummary = directive.summary;
          break;
        }

        roundContext = [
          `TURN ${t} TOOL RESULTS (round ${round + 1}):`,
          JSON.stringify(resultsForNextRound),
          `Continue with further tool calls if needed, or return {"tool_calls": [], "summary": "..."} to finish Turn ${t}.`,
        ].join("\n");
      }

      const turnLatencyMs = Math.round(performance.now() - turnStartMs);
      const events = sandbox.consumeTurnEvents();
      const portfolio = sandbox.getPortfolioSnapshot();

      totalInputTokens += turnUsage.inputTokens;
      totalOutputTokens += turnUsage.outputTokens;
      totalReasoningTokens += turnUsage.reasoningTokens;
      totalCachedTokens += turnUsage.cachedInputTokens;
      totalCostUsd += turnUsage.costUsd;

      historyLog.push(
        `Turn ${t} (${stepLabel}): Equity $${portfolio.equity}, Fills ${events.fills.length}, Summary: ${assistantSummary.slice(0, 160)}`
      );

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
      runner: "t3-cli",
      cliHarness: harness,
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
