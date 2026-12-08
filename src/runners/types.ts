import type {
  RunArtifact,
  RunnerKind,
  Scenario,
  ThinkingLevel,
  TurnRecord,
} from "../engine/types";

export interface EpisodeRunRequest {
  scenario: Scenario;
  model: string;
  thinkingLevel: ThinkingLevel;
  runner: RunnerKind;
  cliHarness?: "claude" | "codex" | "gemini";
  maxToolRoundsPerTurn?: number;
  apiKey?: string; // Optional BYOK override for OpenRouter (never logged/persisted)
}

export interface RunnerEvent {
  type:
    | "job_started"
    | "episode_started"
    | "turn_started"
    | "tool_called"
    | "turn_completed"
    | "episode_completed"
    | "episode_failed"
    | "job_completed";
  timestamp: string;
  jobId?: string;
  runId?: string;
  scenarioId?: string;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  turn?: number;
  totalTurns?: number;
  toolName?: string;
  equity?: number;
  returnPct?: number;
  costUsd?: number;
  latencyMs?: number;
  compositeScore?: number;
  message?: string;
}

export type RunnerEventListener = (event: RunnerEvent) => void;

export interface RunnerAdapter {
  readonly kind: RunnerKind;
  runEpisode(
    req: EpisodeRunRequest,
    onEvent?: RunnerEventListener
  ): Promise<RunArtifact>;
}

export interface MatrixRunRequest {
  scenarioIds: string[];
  models: {
    model: string;
    runner: RunnerKind;
    cliHarness?: "claude" | "codex" | "gemini";
  }[];
  thinkingLevels: ThinkingLevel[];
  concurrency?: number;
  apiKey?: string;
}

export interface MatrixJobStatus {
  jobId: string;
  status: "queued" | "running" | "completed" | "failed";
  startedAt: string;
  completedAt?: string;
  totalEpisodes: number;
  completedEpisodes: number;
  failedEpisodes: number;
  totalCostUsd: number;
  currentEpisode?: {
    runId: string;
    scenarioId: string;
    model: string;
    thinkingLevel: ThinkingLevel;
    turn: number;
    totalTurns: number;
  };
  results: {
    runId: string;
    scenarioId: string;
    model: string;
    thinkingLevel: ThinkingLevel;
    status: "completed" | "failed";
    compositeScore?: number;
    costUsd?: number;
    durationSec?: number;
    error?: string;
  }[];
  events: RunnerEvent[];
}

export interface TurnExecutionResult {
  turnRecord: TurnRecord;
}
