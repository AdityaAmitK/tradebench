#!/usr/bin/env tsx
import { listAllScenarios, listScenarioPacks, loadScenario } from "../engine/scenarios";
import type { RunnerKind, ThinkingLevel } from "../engine/types";
import { seedBaselineArtifacts } from "../runners/baseline";
import { runSingleEpisode } from "../runners/orchestrator";
import { buildRunId, loadRunArtifactById } from "../storage/artifacts";
import { reindexAllRuns } from "../storage/db";

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = "true";
      }
    } else {
      positional.push(token);
    }
  }
  return { command: positional[0] || "help", args };
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
) {
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const workers = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const { command, args } = parseArgs(process.argv.slice(2));

  if (command === "list") {
    const packs = listScenarioPacks();
    console.log("Scenario Packs:");
    for (const pack of packs) {
      console.log(`  - ${pack.packId} (v${pack.version}): ${pack.name}`);
      for (const id of pack.scenarios) {
        const s = loadScenario(id);
        console.log(
          `      * ${s.id} [${s.regime} | ${s.difficulty} | ${s.totalTurns} turns | ${s.symbols.map((x) => x.symbol).join(", ")}]`
        );
      }
    }
    return;
  }

  if (command === "reindex") {
    const res = reindexAllRuns();
    console.log(`Indexed ${res.indexed} run artifact(s) into SQLite.`);
    return;
  }

  if (command === "seed-baselines") {
    const res = seedBaselineArtifacts();
    console.log(
      `Generated and indexed ${res.created} deterministic baseline run artifact(s).`
    );
    return;
  }

  if (command === "run") {
    const scenarioArg = args.scenario || "flash-crash";
    const modelsArg = args.models || args.model;
    if (!modelsArg) {
      console.error("Missing required --model or --models flag.");
      process.exit(1);
    }
    const runner = (args.runner || "openrouter") as RunnerKind;
    const cliHarness = args.harness as "claude" | "codex" | "gemini" | undefined;
    const thinkingLevels = (args.thinking || "medium")
      .split(",")
      .map((s) => s.trim()) as ThinkingLevel[];
    const models = modelsArg
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const concurrency = Number(args.concurrency || "1") || 1;
    const resume = args.resume === "true";

    const scenarios =
      scenarioArg === "all"
        ? listAllScenarios()
        : scenarioArg.split(",").map((id) => loadScenario(id.trim()));

    const tasks: Array<{
      scenario: ReturnType<typeof loadScenario>;
      model: string;
      thinkingLevel: ThinkingLevel;
    }> = [];

    for (const scenario of scenarios) {
      for (const model of models) {
        for (const thinkingLevel of thinkingLevels) {
          if (resume) {
            const runId = buildRunId(scenario.id, model, thinkingLevel);
            const existing = loadRunArtifactById(runId);
            if (existing && existing.status === "completed" && existing.runner !== "baseline") {
              console.log(`↷ Skipping already completed ${runId}`);
              continue;
            }
          }
          tasks.push({ scenario, model, thinkingLevel });
        }
      }
    }

    console.log(
      `Starting ${tasks.length} episode(s) via ${runner} (concurrency=${concurrency})...`
    );

    let done = 0;
    let failed = 0;

    await runPool(tasks, concurrency, async ({ scenario, model, thinkingLevel }) => {
      const tag = `${scenario.id} | ${model} [${thinkingLevel}]`;
      console.log(`▶ [${done + failed + 1}/${tasks.length}] ${tag}`);
      try {
        const artifact = await runSingleEpisode(
          {
            scenario,
            model,
            thinkingLevel,
            runner,
            cliHarness,
          },
          (evt) => {
            if (evt.type === "turn_completed" && concurrency === 1) {
              console.log(
                `  Turn ${evt.turn}/${evt.totalTurns} | Equity $${evt.equity?.toFixed(2)} (${evt.returnPct?.toFixed(2)}%) | Cost $${evt.costUsd?.toFixed(4)} | ${evt.latencyMs}ms`
              );
            }
          }
        );
        done += 1;
        console.log(
          `✓ (${done}/${tasks.length}) ${tag} -> Composite ${artifact.scores.composite.toFixed(1)} | Return ${artifact.scores.tradingAlpha.totalReturnPct.toFixed(2)}% | MaxDD ${artifact.scores.riskControl.maxDrawdownPct.toFixed(2)}% | Cost $${artifact.totals.costUsd.toFixed(4)} | ${(artifact.totals.wallClockMs / 1000).toFixed(1)}s`
        );
      } catch (err) {
        failed += 1;
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`✗ (${failed} failed) ${tag}: ${msg}`);
      }
    });

    console.log(`\nFinished: ${done} completed, ${failed} failed.`);
    if (failed > 0 && done === 0) process.exit(1);
    return;
  }

  console.log(`TradeBench CLI

Usage:
  npm run bench -- list
  npm run bench -- reindex
  npm run bench -- seed-baselines
  npm run bench -- run --scenario <id|all> --models <m1,m2> [--thinking low,medium,high,max] [--runner openrouter|t3-cli] [--harness claude|codex|gemini] [--concurrency 3] [--resume]
`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
