#!/usr/bin/env tsx
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  calculateCostUsd,
  computeScoreBreakdown,
  loadScenario,
  resolveModelPricing,
  TradingSandbox,
} from "../engine";
import type {
  RunArtifact,
  ThinkingLevel,
  ToolCallRecord,
  TurnRecord,
} from "../engine/types";
import { buildSystemPrompt, buildTurnPrompt } from "../runners/prompt";
import {
  buildArtifactRelativePath,
  buildRunId,
  writeRunArtifact,
} from "../storage/artifacts";
import { upsertRunIndex } from "../storage/db";

const SESSION_DIR = path.join(os.tmpdir(), "tradebench-sessions");

interface RecordedTurnAction {
  toolName: string;
  args: Record<string, unknown>;
}

interface SessionState {
  sessionId: string;
  scenarioId: string;
  model: string;
  thinkingLevel: ThinkingLevel;
  startedAt: string;
  episodeStartMs: number;
  currentTurn: number;
  turnStartMs: number;
  turnStartedAt: string;
  /** Completed turns' action history for deterministic replay */
  completedTurns: Array<{
    turn: number;
    startedAt: string;
    endedAt: string;
    latencyMs: number;
    reasoning: string;
    summary: string;
    actions: RecordedTurnAction[];
  }>;
  /** Actions taken so far in the active turn */
  currentActions: RecordedTurnAction[];
}

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith("--")) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = "true";
      }
    } else {
      positional.push(tok);
    }
  }
  return { command: positional[0] || "help", args };
}

function sessionPath(id: string): string {
  return path.join(SESSION_DIR, `${id}.json`);
}

function loadSession(id: string): SessionState {
  const p = sessionPath(id);
  if (!fs.existsSync(p)) {
    throw new Error(`Session "${id}" not found`);
  }
  return JSON.parse(fs.readFileSync(p, "utf-8")) as SessionState;
}

function saveSession(state: SessionState): void {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
  fs.writeFileSync(sessionPath(state.sessionId), JSON.stringify(state, null, 2), "utf-8");
}

function estimateTokens(str: string): number {
  return Math.max(1, Math.ceil(str.length / 4));
}

/**
 * Reconstruct the exact deterministic TradingSandbox state up to the current action
 * by replaying all prior completed turns and current-turn tool calls.
 */
function replaySandbox(state: SessionState): {
  sandbox: TradingSandbox;
  turns: TurnRecord[];
  currentToolCalls: ToolCallRecord[];
} {
  const scenario = loadScenario(state.scenarioId);
  const pricing = resolveModelPricing(state.model);
  const sandbox = new TradingSandbox(scenario);
  const turns: TurnRecord[] = [];

  for (const ct of state.completedTurns) {
    const { step } = sandbox.advanceTurn();
    const toolCalls: ToolCallRecord[] = [];
    for (const act of ct.actions) {
      toolCalls.push(sandbox.executeTool(act.toolName, act.args));
    }
    const events = sandbox.consumeTurnEvents();
    const portfolio = sandbox.getPortfolioSnapshot();

    const inTok = 1600 + ct.turn * 260 + toolCalls.length * 140;
    const outTok =
      estimateTokens(ct.summary + " " + ct.reasoning) + toolCalls.length * 48;
    const reasMult =
      state.thinkingLevel === "low"
        ? 250
        : state.thinkingLevel === "medium"
        ? 850
        : state.thinkingLevel === "high"
        ? 1900
        : 3200;
    const costUsd = calculateCostUsd(pricing, {
      inputTokens: inTok,
      outputTokens: outTok,
      reasoningTokens: reasMult,
      cachedInputTokens: Math.round(inTok * 0.3),
    });

    turns.push({
      turn: ct.turn,
      step,
      startedAt: ct.startedAt,
      endedAt: ct.endedAt,
      latencyMs: ct.latencyMs,
      reasoningSummary: ct.reasoning.slice(0, 1200),
      assistantMessage: ct.summary || "Turn completed.",
      toolCalls,
      fills: events.fills,
      thesisLogged: events.theses,
      portfolio,
      usage: {
        inputTokens: inTok,
        outputTokens: outTok,
        reasoningTokens: reasMult,
        cachedInputTokens: Math.round(inTok * 0.3),
        totalTokens: inTok + outTok + reasMult,
        costUsd,
        costSource: "pricing-table",
      },
      ruleViolations: events.ruleViolations,
    });
  }

  const currentToolCalls: ToolCallRecord[] = [];
  if (state.currentTurn <= scenario.totalTurns) {
    sandbox.advanceTurn();
    for (const act of state.currentActions) {
      currentToolCalls.push(sandbox.executeTool(act.toolName, act.args));
    }
  }

  return { sandbox, turns, currentToolCalls };
}

function main() {
  const { command, args } = parseArgs(process.argv.slice(2));

  if (command === "start") {
    const scenarioId = args.scenario;
    const model = args.model || "gemini-4-neon";
    const thinkingLevel = (args.thinking || "medium") as ThinkingLevel;
    if (!scenarioId) {
      throw new Error("Missing --scenario");
    }

    const scenario = loadScenario(scenarioId);
    const now = Date.now();
    const state: SessionState = {
      sessionId: `sess-${crypto.randomBytes(4).toString("hex")}`,
      scenarioId,
      model,
      thinkingLevel,
      startedAt: new Date(now).toISOString(),
      episodeStartMs: now,
      currentTurn: 1,
      turnStartMs: now,
      turnStartedAt: new Date(now).toISOString(),
      completedTurns: [],
      currentActions: [],
    };
    saveSession(state);

    const { sandbox } = replaySandbox(state);
    const snap = sandbox.getPortfolioSnapshot();
    const step = sandbox.getStep();
    const stepLabel =
      scenario.symbols[0].candles.find((c) => c.step === step)?.label ?? "T+1";
    const newNewsCount = scenario.news.filter((n) => n.step === step).length;

    console.log(
      JSON.stringify(
        {
          sessionId: state.sessionId,
          scenarioId,
          model,
          thinkingLevel,
          turn: 1,
          totalTurns: scenario.totalTurns,
          systemPrompt: buildSystemPrompt(scenario),
          turnPrompt: buildTurnPrompt(
            1,
            scenario.totalTurns,
            stepLabel,
            snap,
            newNewsCount
          ),
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "call") {
    const state = loadSession(args.session);
    const toolName = args.tool;
    if (!toolName) throw new Error("Missing --tool");
    const parsedArgs = args.args
      ? (JSON.parse(args.args) as Record<string, unknown>)
      : {};

    const { sandbox } = replaySandbox(state);
    const rec = sandbox.executeTool(toolName, parsedArgs);
    state.currentActions.push({ toolName, args: parsedArgs });
    saveSession(state);

    console.log(
      JSON.stringify(
        {
          turn: state.currentTurn,
          toolName: rec.toolName,
          valid: rec.valid,
          error: rec.error,
          result: rec.result,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === "end-turn") {
    const state = loadSession(args.session);
    const scenario = loadScenario(state.scenarioId);
    const now = Date.now();
    const latencyMs = Math.max(500, now - state.turnStartMs);

    state.completedTurns.push({
      turn: state.currentTurn,
      startedAt: state.turnStartedAt,
      endedAt: new Date(now).toISOString(),
      latencyMs,
      reasoning: args.reasoning || "",
      summary: args.summary || "Turn completed.",
      actions: state.currentActions,
    });
    state.currentActions = [];
    state.currentTurn += 1;
    state.turnStartMs = now;
    state.turnStartedAt = new Date(now).toISOString();

    if (state.currentTurn <= scenario.totalTurns) {
      saveSession(state);
      const { sandbox } = replaySandbox(state);
      const snap = sandbox.getPortfolioSnapshot();
      const step = sandbox.getStep();
      const stepLabel =
        scenario.symbols[0].candles.find((c) => c.step === step)?.label ??
        `T+${state.currentTurn}`;
      const newNewsCount = scenario.news.filter((n) => n.step === step).length;

      console.log(
        JSON.stringify(
          {
            status: "next_turn",
            sessionId: state.sessionId,
            turn: state.currentTurn,
            totalTurns: scenario.totalTurns,
            turnPrompt: buildTurnPrompt(
              state.currentTurn,
              scenario.totalTurns,
              stepLabel,
              snap,
              newNewsCount
            ),
          },
          null,
          2
        )
      );
      return;
    }

    // Finalize episode and write immutable RunArtifact
    const { sandbox, turns } = replaySandbox(state);
    const pricing = resolveModelPricing(state.model);
    const wallClockMs = Math.max(1000, now - state.episodeStartMs);
    const totalInputTokens = turns.reduce((a, t) => a + t.usage.inputTokens, 0);
    const totalOutputTokens = turns.reduce((a, t) => a + t.usage.outputTokens, 0);
    const totalReasoningTokens = turns.reduce(
      (a, t) => a + t.usage.reasoningTokens,
      0
    );
    const totalCachedTokens = turns.reduce(
      (a, t) => a + t.usage.cachedInputTokens,
      0
    );
    const totalCostUsd =
      Math.round(turns.reduce((a, t) => a + t.usage.costUsd, 0) * 1_000_000) /
      1_000_000;

    const discipline = sandbox.getDisciplineStats();
    const scores = computeScoreBreakdown({
      scenario,
      turns,
      discipline,
      totalCostUsd,
      totalDurationSec: wallClockMs / 1000,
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
    const runId = buildRunId(scenario.id, state.model, state.thinkingLevel);
    const artifactPath = buildArtifactRelativePath(
      scenario.id,
      state.model,
      state.thinkingLevel
    );

    const artifact: RunArtifact = {
      schemaVersion: "1.0.0",
      runId,
      artifactPath,
      scenarioId: scenario.id,
      packId: scenario.packId,
      scenarioName: scenario.name,
      regime: scenario.regime,
      model: state.model,
      modelDisplayName: pricing.displayName,
      modelFamily: pricing.family,
      thinkingLevel: state.thinkingLevel,
      runner: "t3-cli",
      cliHarness: "gemini",
      startedAt: state.startedAt,
      completedAt: new Date(now).toISOString(),
      status: "completed",
      totals: {
        wallClockMs,
        avgTurnLatencyMs: Math.round(wallClockMs / Math.max(turns.length, 1)),
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        reasoningTokens: totalReasoningTokens,
        cachedInputTokens: totalCachedTokens,
        totalTokens: totalInputTokens + totalOutputTokens + totalReasoningTokens,
        costUsd: totalCostUsd,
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

    writeRunArtifact(artifact);
    upsertRunIndex(artifact);
    fs.rmSync(sessionPath(state.sessionId), { force: true });

    console.log(
      JSON.stringify(
        {
          status: "completed",
          runId,
          artifactPath,
          compositeScore: scores.composite,
          returnPct: scores.tradingAlpha.totalReturnPct,
          maxDrawdownPct: scores.riskControl.maxDrawdownPct,
          costUsd: totalCostUsd,
          durationSec: Math.round(wallClockMs / 100) / 10,
        },
        null,
        2
      )
    );
    return;
  }

  console.log(`Usage:
  npx tsx src/cli/session-runner.ts start --scenario <id> --model <model> --thinking <low|medium|high|max>
  npx tsx src/cli/session-runner.ts call --session <id> --tool <name> --args '<json>'
  npx tsx src/cli/session-runner.ts end-turn --session <id> --summary "<text>" --reasoning "<text>"
`);
}

main();
