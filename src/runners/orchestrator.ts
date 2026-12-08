import crypto from "node:crypto";
import { loadScenario } from "../engine/scenarios";
import type { RunArtifact } from "../engine/types";
import { buildRunId, writeRunArtifact } from "../storage/artifacts";
import { upsertRunIndex } from "../storage/db";
import { OpenRouterRunner } from "./openrouter";
import { T3CliRunner } from "./t3-cli";
import type {
  EpisodeRunRequest,
  MatrixJobStatus,
  MatrixRunRequest,
  RunnerAdapter,
  RunnerEvent,
  RunnerEventListener,
} from "./types";

const globalJobs = globalThis as unknown as {
  __tradebenchJobs?: Map<string, MatrixJobStatus>;
  __tradebenchJobListeners?: Map<string, Set<RunnerEventListener>>;
};

if (!globalJobs.__tradebenchJobs) {
  globalJobs.__tradebenchJobs = new Map();
}
if (!globalJobs.__tradebenchJobListeners) {
  globalJobs.__tradebenchJobListeners = new Map();
}

const jobs = globalJobs.__tradebenchJobs;
const jobListeners = globalJobs.__tradebenchJobListeners;

const adapters: Record<string, RunnerAdapter> = {
  openrouter: new OpenRouterRunner(),
  "t3-cli": new T3CliRunner(),
};

export function getRunnerAdapter(kind: string): RunnerAdapter {
  const adapter = adapters[kind];
  if (!adapter) {
    throw new Error(`Unsupported runner kind: "${kind}"`);
  }
  return adapter;
}

export async function runSingleEpisode(
  req: EpisodeRunRequest,
  onEvent?: RunnerEventListener
): Promise<RunArtifact> {
  const adapter = getRunnerAdapter(req.runner);
  const artifact = await adapter.runEpisode(req, onEvent);
  writeRunArtifact(artifact);
  upsertRunIndex(artifact);
  return artifact;
}

export function getJobStatus(jobId: string): MatrixJobStatus | null {
  return jobs.get(jobId) ?? null;
}

export function listJobs(): MatrixJobStatus[] {
  return Array.from(jobs.values()).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt)
  );
}

export function subscribeToJob(
  jobId: string,
  listener: RunnerEventListener
): () => void {
  const set = jobListeners.get(jobId) ?? new Set<RunnerEventListener>();
  set.add(listener);
  jobListeners.set(jobId, set);
  return () => {
    set.delete(listener);
  };
}

function emitJobEvent(job: MatrixJobStatus, event: RunnerEvent) {
  const enriched: RunnerEvent = { ...event, jobId: job.jobId };
  job.events.push(enriched);
  if (job.events.length > 250) {
    job.events = job.events.slice(-250);
  }
  const listeners = jobListeners.get(job.jobId);
  if (listeners) {
    for (const fn of listeners) {
      try {
        fn(enriched);
      } catch {
        // Ignore subscriber error
      }
    }
  }
}

export function startMatrixJob(req: MatrixRunRequest): MatrixJobStatus {
  const jobId = `job-${crypto.randomBytes(4).toString("hex")}`;
  const episodes: Array<{
    scenarioId: string;
    model: string;
    runner: MatrixRunRequest["models"][number]["runner"];
    cliHarness?: "claude" | "codex" | "gemini";
    thinkingLevel: MatrixRunRequest["thinkingLevels"][number];
  }> = [];

  for (const scenarioId of req.scenarioIds) {
    for (const m of req.models) {
      for (const thinkingLevel of req.thinkingLevels) {
        episodes.push({
          scenarioId,
          model: m.model,
          runner: m.runner,
          cliHarness: m.cliHarness,
          thinkingLevel,
        });
      }
    }
  }

  const job: MatrixJobStatus = {
    jobId,
    status: "running",
    startedAt: new Date().toISOString(),
    totalEpisodes: episodes.length,
    completedEpisodes: 0,
    failedEpisodes: 0,
    totalCostUsd: 0,
    results: [],
    events: [],
  };

  jobs.set(jobId, job);

  emitJobEvent(job, {
    type: "job_started",
    timestamp: job.startedAt,
    message: `Started matrix job with ${episodes.length} episode(s).`,
  });

  // Execute asynchronously in the background
  void (async () => {
    for (const ep of episodes) {
      const runId = buildRunId(ep.scenarioId, ep.model, ep.thinkingLevel);
      try {
        const scenario = loadScenario(ep.scenarioId);
        job.currentEpisode = {
          runId,
          scenarioId: ep.scenarioId,
          model: ep.model,
          thinkingLevel: ep.thinkingLevel,
          turn: 0,
          totalTurns: scenario.totalTurns,
        };

        const artifact = await runSingleEpisode(
          {
            scenario,
            model: ep.model,
            thinkingLevel: ep.thinkingLevel,
            runner: ep.runner,
            cliHarness: ep.cliHarness,
            apiKey: req.apiKey,
          },
          (evt) => {
            if (evt.type === "turn_started" && job.currentEpisode && evt.turn) {
              job.currentEpisode.turn = evt.turn;
            }
            emitJobEvent(job, evt);
          }
        );

        job.completedEpisodes += 1;
        job.totalCostUsd =
          Math.round((job.totalCostUsd + artifact.totals.costUsd) * 1_000_000) /
          1_000_000;
        job.results.push({
          runId: artifact.runId,
          scenarioId: ep.scenarioId,
          model: ep.model,
          thinkingLevel: ep.thinkingLevel,
          status: "completed",
          compositeScore: artifact.scores.composite,
          costUsd: artifact.totals.costUsd,
          durationSec: Math.round(artifact.totals.wallClockMs / 10) / 100,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        job.failedEpisodes += 1;
        job.results.push({
          runId,
          scenarioId: ep.scenarioId,
          model: ep.model,
          thinkingLevel: ep.thinkingLevel,
          status: "failed",
          error: message,
        });
        emitJobEvent(job, {
          type: "episode_failed",
          timestamp: new Date().toISOString(),
          runId,
          scenarioId: ep.scenarioId,
          model: ep.model,
          thinkingLevel: ep.thinkingLevel,
          message,
        });
      }
    }

    job.currentEpisode = undefined;
    job.completedAt = new Date().toISOString();
    job.status =
      job.failedEpisodes > 0 && job.completedEpisodes === 0
        ? "failed"
        : "completed";

    emitJobEvent(job, {
      type: "job_completed",
      timestamp: job.completedAt,
      costUsd: job.totalCostUsd,
      message: `Completed ${job.completedEpisodes}/${job.totalEpisodes} episodes (${job.failedEpisodes} failed).`,
    });
  })();

  return job;
}
