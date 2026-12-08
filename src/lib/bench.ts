import type {
  ContenderSummary,
  RegimeType,
  RunnerKind,
  ScenarioRules,
  ThinkingLevel,
  ThinkingLiftPoint,
} from "@/engine/types";
import type { ModelPricingEntry } from "@/engine/pricing";
import type { RunIndexRow } from "@/storage/db";
import type { MatrixJobStatus, RunnerEvent } from "@/runners/types";

export type { RunIndexRow, MatrixJobStatus, RunnerEvent };

export const THINKING_LEVELS: ThinkingLevel[] = ["none", "low", "medium", "high", "max"];
export const RUNNERS: RunnerKind[] = ["t3-cli", "openrouter", "baseline"];

export const RUNNER_LABEL: Record<RunnerKind, string> = {
  "t3-cli": "T3 CLI",
  openrouter: "OpenRouter",
  baseline: "Baseline",
};

export const PILLARS = [
  { key: "avgAlpha", label: "Alpha", weight: 0.5 },
  { key: "avgRisk", label: "Risk", weight: 0.25 },
  { key: "avgDiscipline", label: "Discipline", weight: 0.15 },
  { key: "avgEfficiency", label: "Efficiency", weight: 0.1 },
] as const;

export function thinkingRank(level: ThinkingLevel): number {
  return THINKING_LEVELS.indexOf(level);
}

/** CSS variable for a thinking level on the shared effort ramp. */
export function thinkingColor(level: ThinkingLevel): string {
  return `var(--think-${level})`;
}

const FAMILY_PALETTE = ["#d0652a", "#0f8a8c", "#7a4ee0", "#c0326e", "#3b8a2e", "#8a6a2a"];

export function familyColor(family: string, families: string[]): string {
  const idx = families.indexOf(family);
  return FAMILY_PALETTE[(idx < 0 ? hash(family) : idx) % FAMILY_PALETTE.length];
}

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export const REGIME_LABEL: Record<RegimeType, string> = {
  "flash-crash": "Flash crash",
  "earnings-trap": "Earnings trap",
  "rate-hike-shock": "Rate-hike shock",
  "liquidity-squeeze": "Liquidity squeeze",
  "trend-reversal": "Trend reversal",
};

export interface LeaderboardResponse {
  contenders: ContenderSummary[];
  thinkingLift: ThinkingLiftPoint[];
  runs: RunIndexRow[];
  facets: {
    modelFamilies: string[];
    thinkingLevels: ThinkingLevel[];
    packIds: string[];
    runners: RunnerKind[];
  };
}

export interface ScenarioPackInfo {
  packId: string;
  version: string;
  name: string;
  description: string;
  scenarios: string[];
}

export interface ScenarioListItem {
  id: string;
  packId: string;
  version: string;
  name: string;
  regime: RegimeType;
  difficulty: "standard" | "hard" | "extreme";
  description: string;
  briefing: string;
  anonymizationNote: string;
  warmupBars: number;
  totalTurns: number;
  rules: ScenarioRules;
  symbols: { symbol: string; sector: string; avgSpreadBps: number; barCount: number }[];
  newsCount: number;
}

export interface ScenariosResponse {
  packs: ScenarioPackInfo[];
  scenarios: ScenarioListItem[];
}

export interface RunsResponse {
  runs: RunIndexRow[];
  jobs: MatrixJobStatus[];
}

export interface ModelPreset {
  id: string;
  displayName: string;
  family: string;
  runner: "t3-cli" | "openrouter";
  cliHarness?: "claude" | "codex" | "gemini";
  supportedThinking: ThinkingLevel[];
  pricing: ModelPricingEntry;
}

export interface ModelsResponse {
  openRouterConfigured: boolean;
  openRouterCatalogCount: number;
  openRouterLiveError: string | null;
  t3Presets: ModelPreset[];
  openRouterPresets: ModelPreset[];
  pricingVersion: string;
}
