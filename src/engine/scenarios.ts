import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Scenario, ScenarioPackManifest } from "./types";

const CandleSchema = z.object({
  step: z.number().int().nonnegative(),
  label: z.string().min(1),
  open: z.number().positive(),
  high: z.number().positive(),
  low: z.number().positive(),
  close: z.number().positive(),
  volume: z.number().nonnegative(),
});

const NewsSchema = z.object({
  id: z.string().min(1),
  step: z.number().int().nonnegative(),
  headline: z.string().min(1),
  body: z.string().min(1),
  source: z.string().min(1),
  sentimentHint: z.enum(["bullish", "bearish", "mixed", "neutral"]).optional(),
  symbols: z.array(z.string().min(1)),
});

const SymbolSpecSchema = z.object({
  symbol: z.string().min(1),
  sector: z.string().min(1),
  lotSize: z.number().int().positive(),
  tickSize: z.number().positive(),
  avgSpreadBps: z.number().nonnegative(),
  candles: z.array(CandleSchema).min(6),
});

const RulesSchema = z.object({
  initialCash: z.number().positive(),
  maxPositionPct: z.number().positive().max(1.5),
  allowShort: z.boolean(),
  maxLeverage: z.number().positive().max(5),
  commissionBps: z.number().nonnegative(),
  maxOrdersPerTurn: z.number().int().positive(),
  minThesisEntries: z.number().int().nonnegative(),
});

const ScenarioSchema = z.object({
  id: z.string().min(1),
  packId: z.string().min(1),
  version: z.string().min(1),
  name: z.string().min(1),
  regime: z.enum([
    "flash-crash",
    "earnings-trap",
    "rate-hike-shock",
    "liquidity-squeeze",
    "trend-reversal",
  ]),
  difficulty: z.enum(["standard", "hard", "extreme"]),
  description: z.string().min(1),
  briefing: z.string().min(1),
  anonymizationNote: z.string().min(1),
  warmupBars: z.number().int().positive(),
  totalTurns: z.number().int().min(5).max(15),
  rules: RulesSchema,
  symbols: z.array(SymbolSpecSchema).min(1),
  news: z.array(NewsSchema),
});

const ManifestSchema = z.object({
  packId: z.string().min(1),
  version: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  scenarios: z.array(z.string().min(1)).min(1),
});

export function getScenariosDir(): string {
  const rel = process.env.TRADEBENCH_SCENARIOS_DIR || "scenarios";
  return path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);
}

export function listScenarioPacks(): ScenarioPackManifest[] {
  const dir = getScenariosDir();
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const packs: ScenarioPackManifest[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const manifestPath = path.join(dir, entry.name, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
    packs.push(ManifestSchema.parse(raw));
  }

  return packs.sort((a, b) => a.packId.localeCompare(b.packId));
}

export function loadScenario(scenarioId: string): Scenario {
  const dir = getScenariosDir();
  const packs = listScenarioPacks();
  for (const pack of packs) {
    if (!pack.scenarios.includes(scenarioId)) continue;
    const filePath = path.join(dir, pack.packId, `${scenarioId}.json`);
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      return ScenarioSchema.parse(raw);
    }
  }
  throw new Error(`Scenario "${scenarioId}" not found in ${dir}`);
}

export function listAllScenarios(packId?: string): Scenario[] {
  const packs = listScenarioPacks().filter((p) => !packId || p.packId === packId);
  const scenarios: Scenario[] = [];
  for (const pack of packs) {
    for (const id of pack.scenarios) {
      scenarios.push(loadScenario(id));
    }
  }
  return scenarios;
}
