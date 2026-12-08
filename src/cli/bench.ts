#!/usr/bin/env tsx
import { listAllScenarios, listScenarioPacks, loadScenario } from "../engine/scenarios";
import type { RunnerKind, ThinkingLevel } from "../engine/types";
import { seedBaselineArtifacts } from "../runners/baseline";
import { runSingleEpisode } from "../runners/orchestrator";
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
    const model = args.model;
    if (!model) {
      console.error("Missing required --model flag.");
      process.exit(1);
    }
    const runner = (args.runner || "openrouter") as RunnerKind;
    const cliHarness = args.harness as "claude" | "codex" | "gemini" | undefined;
    const thinkingLevels = (args.thinking || "medium")
      .split(",")
      .map((s) => s.trim()) as ThinkingLevel[];

    const scenarios =
      scenarioArg === "all"
        ? listAllScenarios()
        : scenarioArg.split(",").map((id) => loadScenario(id.trim()));

    for (const scenario of scenarios) {
      for (const thinkingLevel of thinkingLevels) {
        console.log(
          `\n▶ Running ${scenario.id} | ${model} [${thinkingLevel}] via ${runner}...`
        );
        const artifact = await runSingleEpisode(
          {
            scenario,
            model,
            thinkingLevel,
            runner,
            cliHarness,
          },
          (evt) => {
            if (evt.type === "turn_completed") {
              console.log(
                `  Turn ${evt.turn}/${evt.totalTurns} | Equity $${evt.equity?.toFixed(2)} (${evt.returnPct?.toFixed(2)}%) | Cost $${evt.costUsd?.toFixed(4)} | ${evt.latencyMs}ms`
              );
            }
          }
        );
        console.log(
          `✓ Done: Composite ${artifact.scores.composite.toFixed(1)} | Return ${artifact.scores.tradingAlpha.totalReturnPct.toFixed(2)}% | MaxDD ${artifact.scores.riskControl.maxDrawdownPct.toFixed(2)}% | Cost $${artifact.totals.costUsd.toFixed(4)} | Artifact: ${artifact.artifactPath}`
        );
      }
    }
    return;
  }

  console.log(`TradeBench CLI

Usage:
  npm run bench -- list
  npm run bench -- reindex
  npm run bench -- seed-baselines
  npm run bench -- run --scenario <id|all> --model <modelId> [--thinking low,medium,high] [--runner openrouter|t3-cli] [--harness claude|codex|gemini]
`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
