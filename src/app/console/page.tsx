"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  DatabaseZap,
  KeyRound,
  Loader2,
  Plus,
  Rocket,
  Wrench,
  X,
} from "lucide-react";
import type { ThinkingLevel } from "@/engine/types";
import {
  THINKING_LEVELS,
  type MatrixJobStatus,
  type ModelPreset,
  type ModelsResponse,
  type RunnerEvent,
  type RunsResponse,
  type ScenariosResponse,
} from "@/lib/bench";
import { fmtCost, fmtEquity, fmtInt, fmtMs, fmtPct, fmtScore, fmtSec, fmtTime } from "@/lib/format";
import { useJson } from "@/lib/use-json";
import { cn } from "@/lib/utils";
import { BenchAlert, SectionHeading } from "@/components/bench/section";
import { PageHeader } from "@/components/bench/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { EmptyBlock, SignedValue, ThinkingLadder, ThinkingPill } from "@/components/bench/tokens";

type LaunchRunner = "openrouter" | "t3-cli";

interface SelectedModel {
  model: string;
  displayName: string;
  runner: LaunchRunner;
  cliHarness?: "claude" | "codex" | "gemini";
  custom?: boolean;
}

interface LiveEpisode {
  runId: string;
  turn: number;
  totalTurns: number;
  equity?: number;
  returnPct?: number;
  costUsd?: number;
}

const STATUS_TONE = {
  queued: "muted",
  running: "info",
  completed: "gain",
  failed: "loss",
} as const;

export default function ConsolePage() {
  if (process.env.NEXT_PUBLIC_TRADEBENCH_PUBLIC_MODE === "true") {
    return (
      <>
        <PageHeader eyebrow="Public showcase" title="Run console"
          description="This deployment provides read-only access to completed benchmarks." />
        <Card>
          <EmptyBlock
            icon={Rocket}
            title="Live runs are available on self-hosted instances"
            description="Browse benchmark scores, cost and runtime comparisons, and episode replays."
            action={<Button asChild><Link href="/">Back to leaderboard <ArrowUpRight data-icon="inline-end" /></Link></Button>}
          />
        </Card>
      </>
    );
  }
  return <ConsoleWorkspace />;
}

function ConsoleWorkspace() {
  const modelsQ = useJson<ModelsResponse>("/api/models");
  const scenQ = useJson<ScenariosResponse>("/api/scenarios");
  const runsQ = useJson<RunsResponse>("/api/runs");
  const reloadRuns = runsQ.reload;

  /* ------------------------------------------------------------- builder */
  const [runner, setRunner] = useState<LaunchRunner>("openrouter");
  const [selected, setSelected] = useState<SelectedModel[]>([]);
  const [customId, setCustomId] = useState("");
  const [levels, setLevels] = useState<ThinkingLevel[]>(["low", "medium", "high"]);
  const [scenarioIds, setScenarioIds] = useState<string[]>([]);
  const [apiKey, setApiKey] = useState("");
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const presets: ModelPreset[] =
    runner === "openrouter" ? modelsQ.data?.openRouterPresets ?? [] : modelsQ.data?.t3Presets ?? [];
  const runnerModels = selected.filter((m) => m.runner === runner);
  const needsKey = runner === "openrouter" && modelsQ.data != null && !modelsQ.data.openRouterConfigured;

  useEffect(() => {
    if (scenQ.data && scenarioIds.length === 0) {
      setScenarioIds(scenQ.data.scenarios.slice(0, 1).map((s) => s.id));
    }
    // Only seed once, when scenarios first arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenQ.data]);

  const toggleModel = (p: ModelPreset) => {
    setSelected((prev) =>
      prev.some((m) => m.model === p.id && m.runner === runner)
        ? prev.filter((m) => !(m.model === p.id && m.runner === runner))
        : [...prev, { model: p.id, displayName: p.displayName, runner, cliHarness: p.cliHarness }]
    );
  };

  const addCustom = () => {
    const id = customId.trim();
    if (!id || selected.some((m) => m.model === id && m.runner === "openrouter")) return;
    setSelected((prev) => [...prev, { model: id, displayName: id, runner: "openrouter", custom: true }]);
    setCustomId("");
  };

  const toggleScenario = (id: string) =>
    setScenarioIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const matrixSize = runnerModels.length * levels.length * scenarioIds.length;
  const blocker =
    runnerModels.length === 0
      ? "Pick at least one model."
      : levels.length === 0
        ? "Pick at least one thinking level."
        : scenarioIds.length === 0
          ? "Pick at least one scenario."
          : needsKey && !apiKey.trim()
            ? "Add an OpenRouter API key for this session."
            : null;

  /* ----------------------------------------------------------- telemetry */
  const [job, setJob] = useState<MatrixJobStatus | null>(null);
  const [events, setEvents] = useState<RunnerEvent[]>([]);
  const [live, setLive] = useState<Record<string, LiveEpisode>>({});
  const [streamState, setStreamState] = useState<"idle" | "open" | "closed" | "error">("idle");
  const esRef = useRef<EventSource | null>(null);
  const feedRef = useRef<HTMLOListElement>(null);

  const refreshJob = useCallback(async (jobId: string) => {
    try {
      const res = await fetch(`/api/runs/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { job: MatrixJobStatus };
      setJob(body.job);
    } catch {
      // Stream snapshot will reconcile.
    }
  }, []);

  const attach = useCallback(
    (jobId: string) => {
      esRef.current?.close();
      setEvents([]);
      setLive({});
      setStreamState("open");
      const es = new EventSource(`/api/runs/jobs/${encodeURIComponent(jobId)}?stream=1`);
      esRef.current = es;

      es.addEventListener("snapshot", (e) => {
        const snap = JSON.parse((e as MessageEvent<string>).data) as MatrixJobStatus;
        setJob(snap);
        setEvents((prev) => (prev.length === 0 ? snap.events.slice(-60) : prev));
        if (snap.status === "completed" || snap.status === "failed") {
          setStreamState("closed");
          es.close();
          reloadRuns();
        }
      });

      es.addEventListener("telemetry", (e) => {
        const evt = JSON.parse((e as MessageEvent<string>).data) as RunnerEvent;
        setEvents((prev) => [...prev.slice(-199), evt]);
        if (evt.runId && (evt.type === "turn_started" || evt.type === "turn_completed" || evt.type === "episode_started")) {
          setLive((prev) => {
            const cur = prev[evt.runId!] ?? { runId: evt.runId!, turn: 0, totalTurns: evt.totalTurns ?? 0 };
            return {
              ...prev,
              [evt.runId!]: {
                ...cur,
                turn: evt.turn ?? cur.turn,
                totalTurns: evt.totalTurns ?? cur.totalTurns,
                equity: evt.equity ?? cur.equity,
                returnPct: evt.returnPct ?? cur.returnPct,
                costUsd: evt.costUsd ?? cur.costUsd,
              },
            };
          });
        }
        if (evt.type === "turn_started") {
          setJob((j) =>
            j && j.currentEpisode && j.currentEpisode.runId === evt.runId
              ? { ...j, currentEpisode: { ...j.currentEpisode, turn: evt.turn ?? j.currentEpisode.turn } }
              : j
          );
        }
        if (
          evt.type === "episode_started" ||
          evt.type === "episode_completed" ||
          evt.type === "episode_failed"
        ) {
          void refreshJob(jobId);
        }
      });

      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) {
          setStreamState((s) => (s === "closed" ? s : "error"));
        }
      };
    },
    [refreshJob, reloadRuns]
  );

  useEffect(() => () => esRef.current?.close(), []);

  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events]);

  const launch = async () => {
    if (blocker) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenarioIds,
          models: runnerModels.map((m) => ({
            model: m.model,
            runner: m.runner,
            ...(m.cliHarness ? { cliHarness: m.cliHarness } : {}),
          })),
          thinkingLevels: levels,
          ...(runner === "openrouter" && apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as { job?: MatrixJobStatus; error?: string } | null;
      if (!res.ok || !body?.job) throw new Error(body?.error ?? `Launch failed (${res.status})`);
      setJob(body.job);
      attach(body.job.jobId);
      reloadRuns();
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  /* -------------------------------------------------------------- reindex */
  const [reindexing, setReindexing] = useState(false);
  const [reindexMsg, setReindexMsg] = useState<string | null>(null);
  const reindex = async () => {
    setReindexing(true);
    setReindexMsg(null);
    try {
      const res = await fetch("/api/reindex", { method: "POST" });
      const body = (await res.json()) as { indexed?: number; error?: string };
      if (!res.ok) throw new Error(body.error ?? `Reindex failed (${res.status})`);
      setReindexMsg(`Reindexed ${fmtInt(body.indexed ?? 0)} run artifacts.`);
      reloadRuns();
    } catch (err) {
      setReindexMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setReindexing(false);
    }
  };

  const scenarioName = useMemo(() => {
    const m = new Map((scenQ.data?.scenarios ?? []).map((s) => [s.id, s.name]));
    return (id?: string) => (id ? m.get(id) ?? id : "—");
  }, [scenQ.data]);

  const current = job?.currentEpisode;
  const currentLive = current ? live[current.runId] : undefined;
  const episodeTurn = currentLive?.turn ?? current?.turn ?? 0;
  const episodeTotal = currentLive?.totalTurns || current?.totalTurns || 0;
  const jobPct = job && job.totalEpisodes > 0 ? ((job.completedEpisodes + job.failedEpisodes) / job.totalEpisodes) * 100 : 0;
  const recentJobs = runsQ.data?.jobs ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Run console"
        title="Launch a benchmark matrix"
        description="Every selected model runs every scenario at every selected thinking level. Results land in runs/ and the SQLite index as each episode completes."
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* ---------------------------------------------------- Builder */}
        <Card>
          <SectionHeading title="Matrix builder" description="Runner, models, effort levels and scenarios." />
          <CardContent><FieldGroup>
            <fieldset className="flex flex-col gap-2">
              <legend className="eyebrow mb-2">Runner</legend>
              <ToggleGroup type="single" value={runner} variant="outline" aria-label="Runner"
                onValueChange={(value) => { if (value) setRunner(value as LaunchRunner); }}
                className="w-full">
                <ToggleGroupItem value="openrouter" className="min-h-10 flex-1"><KeyRound /> OpenRouter</ToggleGroupItem>
                <ToggleGroupItem value="t3-cli" className="min-h-10 flex-1"><Wrench /> T3 / CLI</ToggleGroupItem>
              </ToggleGroup>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="eyebrow mb-2 flex w-full items-center justify-between">
                Models
                <span className="num normal-case tracking-normal text-muted-foreground">
                  {runnerModels.length} selected
                </span>
              </legend>
              {modelsQ.loading && !modelsQ.data ? (
                <Skeleton className="h-20 w-full" />
              ) : modelsQ.error ? (
                <BenchAlert title="Couldn't load model presets">{modelsQ.error}</BenchAlert>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => {
                    const active = runnerModels.some((m) => m.model === p.id);
                    return (
                      <Button key={p.id} size="sm" variant={active ? "secondary" : "outline"} aria-pressed={active} onClick={() => toggleModel(p)} title={p.id}>
                        {p.displayName}
                        <span className={cn("text-[11px]", active ? "text-primary/70" : "text-subtle-foreground")}>
                          {p.family}
                        </span>
                      </Button>
                    );
                  })}
                  {runnerModels
                    .filter((m) => m.custom)
                    .map((m) => (
                      <span
                        key={m.model}
                        className="num inline-flex h-8 items-center gap-1 rounded-md border border-primary bg-primary-soft pl-2.5 pr-1 text-[12px] text-primary"
                      >
                        {m.model}
                        <button
                          type="button"
                          aria-label={`Remove ${m.model}`}
                          onClick={() => setSelected((prev) => prev.filter((x) => x !== m))}
                          className="inline-flex size-6 items-center justify-center rounded hover:bg-primary/10"
                        >
                          <X aria-hidden className="size-3.5" />
                        </button>
                      </span>
                    ))}
                </div>
              )}
              {runner === "openrouter" ? (
                <form
                  className="mt-1 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addCustom();
                  }}
                >
                  <label htmlFor="custom-model" className="sr-only">
                    Custom OpenRouter model ID
                  </label>
                  <Input
                    id="custom-model"
                    value={customId}
                    onChange={(e) => setCustomId(e.target.value)}
                    placeholder="Custom model ID, e.g. vendor/model-name"
                    autoComplete="off"
                    spellCheck={false}
                    className="num min-w-0 flex-1 placeholder:font-sans"
                  />
                  <Button type="submit" variant="outline" disabled={!customId.trim()}>
                    <Plus aria-hidden />
                    Add
                  </Button>
                </form>
              ) : null}
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="eyebrow mb-2">Thinking levels</legend>
              <ToggleGroup type="multiple" variant="outline" size="sm" value={levels}
                onValueChange={(value) => setLevels(THINKING_LEVELS.filter((l) => value.includes(l)))}
                aria-label="Thinking levels" className="flex-wrap">
                {THINKING_LEVELS.map((l) => (
                  <ToggleGroupItem key={l} value={l} className="capitalize">
                    <ThinkingLadder level={l} />
                    {l}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="eyebrow mb-2 flex w-full items-center justify-between">
                Scenarios
                {scenQ.data ? (
                  <button
                    type="button"
                    className="normal-case tracking-normal text-primary hover:underline"
                    onClick={() =>
                      setScenarioIds(
                        scenarioIds.length === scenQ.data!.scenarios.length
                          ? []
                          : scenQ.data!.scenarios.map((s) => s.id)
                      )
                    }
                  >
                    {scenarioIds.length === scenQ.data.scenarios.length ? "Clear" : "Select all"}
                  </button>
                ) : null}
              </legend>
              {!scenQ.data ? (
                <Skeleton className="h-16 w-full" />
              ) : (
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {scenQ.data.scenarios.map((s) => {
                    const on = scenarioIds.includes(s.id);
                    return (
                      <FieldLabel
                        htmlFor={`scenario-${s.id}`}
                        key={s.id}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 rounded-md border px-2.5 py-2 transition-colors",
                          on ? "border-primary bg-primary-soft/60" : "border-border hover:border-input"
                        )}
                      >
                        <Checkbox
                          id={`scenario-${s.id}`}
                          checked={on}
                          onCheckedChange={() => toggleScenario(s.id)}
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-medium">{s.name}</span>
                          <span className="num block text-[11px] text-subtle-foreground">
                            {s.totalTurns} turns · {s.symbols.length} symbols · {s.difficulty}
                          </span>
                        </span>
                      </FieldLabel>
                    );
                  })}
                </div>
              )}
            </fieldset>

            {needsKey ? (
              <Field>
                <FieldLabel htmlFor="or-key" className="eyebrow">
                  OpenRouter API key
                </FieldLabel>
                <Input
                  id="or-key"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-or-…"
                  autoComplete="off"
                  spellCheck={false}
                  className="num"
                />
                <FieldDescription>
                  No server key is configured. This key is sent with this launch only and is never written
                  to disk or run artifacts.
                </FieldDescription>
              </Field>
            ) : null}
          </FieldGroup></CardContent>

          {/* Matrix size + launch */}
          <CardFooter className="flex flex-col items-stretch gap-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Matrix size</p>
                <p className="num mt-1 text-[13px] text-muted-foreground">
                  {runnerModels.length} models × {levels.length} levels × {scenarioIds.length} scenarios
                </p>
              </div>
              <p className="num font-heading text-[30px] font-semibold leading-none tracking-tight">
                {matrixSize}
                <span className="ml-1.5 font-sans text-[13px] font-normal text-muted-foreground">episodes</span>
              </p>
            </div>
            {launchError ? <BenchAlert title="Launch failed">{launchError}</BenchAlert> : null}
            <Button
              type="button"
              size="lg"
              onClick={launch}
              disabled={Boolean(blocker) || launching}
              className="w-full"
            >
              {launching ? <Loader2 aria-hidden className="animate-spin" /> : <Rocket aria-hidden />}
              {launching ? "Launching…" : `Launch ${matrixSize} episode${matrixSize === 1 ? "" : "s"}`}
            </Button>
            {blocker ? <p className="text-center text-[12px] text-subtle-foreground">{blocker}</p> : null}
          </CardFooter>
        </Card>

        {/* -------------------------------------------------- Telemetry */}
        <div className="flex flex-col gap-4">
          <Card>
            <SectionHeading
              title={
                <span className="flex items-center gap-2">
                  Live telemetry
                  {streamState === "open" ? (
                    <span className="relative flex size-2" aria-label="Streaming">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-gain opacity-60" />
                      <span className="relative inline-flex size-2 rounded-full bg-gain" />
                    </span>
                  ) : null}
                </span>
              }
              description={job ? <span className="num">{job.jobId}</span> : "Launch a matrix or open a recent job."}
              actions={job ? <Badge variant={STATUS_TONE[job.status]} className="capitalize">{job.status}</Badge> : null}
            />
            {!job ? (
              <EmptyBlock
                title="No job attached"
                description="Telemetry streams here while a matrix runs: the current episode, turn progress, tool calls, equity and spend."
              />
            ) : (
              <div className="flex flex-col gap-5 px-4 py-4 sm:px-5">
                {streamState === "error" ? (
                  <BenchAlert warning title="Stream disconnected">
                    The job may still be running.{" "}
                    <button type="button" className="underline" onClick={() => attach(job.jobId)}>
                      Reconnect
                    </button>
                  </BenchAlert>
                ) : null}

                <div>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="eyebrow">Matrix progress</p>
                    <p className="num text-[13px]">
                      {job.completedEpisodes + job.failedEpisodes}
                      <span className="text-subtle-foreground">/{job.totalEpisodes}</span>
                      {job.failedEpisodes > 0 ? (
                        <span className="ml-2 text-loss">{job.failedEpisodes} failed</span>
                      ) : null}
                    </p>
                  </div>
                  <Progress value={jobPct} aria-label="Matrix progress" className="mt-2 h-2" />
                </div>

                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Metric label="Turn">
                    {current ? (
                      <>
                        {episodeTurn}
                        <span className="text-subtle-foreground">/{episodeTotal || "—"}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </Metric>
                  <Metric label="Equity">{fmtEquity(currentLive?.equity)}</Metric>
                  <Metric label="Return">
                    <SignedValue value={currentLive?.returnPct}>{fmtPct(currentLive?.returnPct)}</SignedValue>
                  </Metric>
                  <Metric label="Job spend">{fmtCost(job.totalCostUsd + (currentLive?.costUsd ?? 0))}</Metric>
                </dl>

                {current ? (
                  <div className="rounded-lg border border-border bg-muted px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[13px]">
                      <Activity aria-hidden className="size-4 text-primary" />
                      <span className="font-medium">{current.model}</span>
                      <ThinkingPill level={current.thinkingLevel} />
                      <span className="text-muted-foreground">on {scenarioName(current.scenarioId)}</span>
                    </div>
                    <Progress
                      value={episodeTotal ? (episodeTurn / episodeTotal) * 100 : 0}
                      className="mt-2.5"
                      aria-label="Episode progress"
                    />
                  </div>
                ) : null}

                <div>
                  <p className="eyebrow mb-2">Event feed</p>
                  <ol
                    ref={feedRef}
                    aria-live="polite"
                    className="scrollbar-thin num flex max-h-64 flex-col gap-px overflow-y-auto rounded-lg border border-border bg-surface-sunken p-1.5 text-[11.5px]"
                  >
                    {events.length === 0 ? (
                      <li className="px-2 py-3 font-sans text-subtle-foreground">Waiting for events…</li>
                    ) : (
                      events.map((e, i) => <EventLine key={`${e.timestamp}-${i}`} e={e} />)
                    )}
                  </ol>
                </div>

                <div>
                  <p className="eyebrow mb-2">Completed episodes</p>
                  {job.results.length === 0 ? (
                    <p className="text-[12.5px] text-subtle-foreground">None yet.</p>
                  ) : (
                    <div className="scrollbar-thin overflow-x-auto rounded-lg border border-border">
                      <Table className="w-full min-w-[560px] text-[12.5px]">
                        <TableHeader>
                          <TableRow className="bg-muted text-left text-subtle-foreground">
                            <TableHead scope="col" className="px-3 py-1.5 font-medium">Model</TableHead>
                            <TableHead scope="col" className="px-3 py-1.5 font-medium">Level</TableHead>
                            <TableHead scope="col" className="px-3 py-1.5 font-medium">Scenario</TableHead>
                            <TableHead scope="col" className="px-3 py-1.5 text-right font-medium">Score</TableHead>
                            <TableHead scope="col" className="px-3 py-1.5 text-right font-medium">Cost</TableHead>
                            <TableHead scope="col" className="px-3 py-1.5 text-right font-medium">Time</TableHead>
                            <TableHead scope="col" className="px-3 py-1.5"><span className="sr-only">Replay</span></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {job.results.map((r) => (
                            <TableRow key={r.runId} className="border-t border-border">
                              <TableCell className="num max-w-[180px] truncate px-3 py-1.5">{r.model}</TableCell>
                              <TableCell className="px-3 py-1.5">
                                <ThinkingPill level={r.thinkingLevel} />
                              </TableCell>
                              <TableCell className="px-3 py-1.5">{scenarioName(r.scenarioId)}</TableCell>
                              <TableCell className="num px-3 py-1.5 text-right font-medium">
                                {r.status === "failed" ? (
                                  <span className="text-loss" title={r.error}>Failed</span>
                                ) : (
                                  fmtScore(r.compositeScore)
                                )}
                              </TableCell>
                              <TableCell className="num px-3 py-1.5 text-right">{fmtCost(r.costUsd)}</TableCell>
                              <TableCell className="num px-3 py-1.5 text-right">{fmtSec(r.durationSec)}</TableCell>
                              <TableCell className="px-3 py-1.5 text-right">
                                {r.status === "completed" ? (
                                  <Link
                                    href={`/replay?left=${encodeURIComponent(r.runId)}`}
                                    className="inline-flex items-center gap-0.5 text-primary hover:underline"
                                  >
                                    Replay
                                    <ArrowUpRight aria-hidden className="size-3" />
                                  </Link>
                                ) : null}
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </Card>

          <Card>
            <SectionHeading
              title="Recent jobs"
              description={
                runsQ.data ? (
                  <span>
                    <span className="num">{fmtInt(runsQ.data.runs.length)}</span> runs indexed in SQLite
                  </span>
                ) : (
                  "Jobs launched since the server started."
                )
              }
              actions={
                <Button size="sm" variant="outline" onClick={reindex} disabled={reindexing}>
                  {reindexing ? <Loader2 aria-hidden className="animate-spin" /> : <DatabaseZap aria-hidden />}
                  Reindex SQLite
                </Button>
              }
            />
            {reindexMsg ? (
              <p role="status" className="border-b border-border px-4 py-2 text-[12.5px] text-muted-foreground sm:px-5">
                {reindexMsg}
              </p>
            ) : null}
            {recentJobs.length === 0 ? (
              <EmptyBlock
                title="No jobs yet"
                description="Jobs live in server memory, so the list starts empty after a restart. Seeded baseline runs are already indexed."
              />
            ) : (
              <ul className="divide-y divide-border">
                {recentJobs.map((j) => (
                  <li key={j.jobId}>
                    <button
                      type="button"
                      onClick={() => {
                        setJob(j);
                        if (j.status === "running" || j.status === "queued") attach(j.jobId);
                        else {
                          esRef.current?.close();
                          setStreamState("closed");
                          setEvents(j.events.slice(-60));
                          setLive({});
                        }
                      }}
                      className={cn(
                        "flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-muted sm:px-5",
                        job?.jobId === j.jobId && "bg-primary-soft/50"
                      )}
                    >
                      <Badge variant={STATUS_TONE[j.status]} className="capitalize">
                        {j.status}
                      </Badge>
                      <span className="num truncate text-[12.5px]">{j.jobId}</span>
                      <span className="num ml-auto text-[12px] text-muted-foreground">
                        {j.completedEpisodes}/{j.totalEpisodes} · {fmtCost(j.totalCostUsd)} · {fmtTime(j.startedAt)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <dt className="eyebrow">{label}</dt>
      <dd className="num mt-1 truncate text-[17px] font-semibold">{children}</dd>
    </div>
  );
}

const EVENT_TONE: Partial<Record<RunnerEvent["type"], string>> = {
  job_started: "text-primary",
  episode_started: "text-primary",
  episode_completed: "text-gain",
  episode_failed: "text-loss",
  job_completed: "text-gain",
};

function EventLine({ e }: { e: RunnerEvent }) {
  const time = new Date(e.timestamp);
  const t = Number.isNaN(time.getTime())
    ? ""
    : time.toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  let text: string;
  switch (e.type) {
    case "tool_called":
      text = `T${e.turn ?? "?"}  ${e.toolName ?? "tool"}${e.message ? `  ${e.message}` : ""}`;
      break;
    case "turn_started":
      text = `T${e.turn}/${e.totalTurns ?? "?"} started`;
      break;
    case "turn_completed":
      text = `T${e.turn} done  ${fmtPct(e.returnPct)}  ${fmtCost(e.costUsd)}  ${fmtMs(e.latencyMs)}`;
      break;
    case "episode_started":
      text = `▶ ${e.model} · ${e.thinkingLevel} · ${e.scenarioId}`;
      break;
    case "episode_completed":
      text = `✓ ${e.model} · ${e.thinkingLevel}  score ${fmtScore(e.compositeScore)}`;
      break;
    case "episode_failed":
      text = `✕ ${e.model} · ${e.thinkingLevel}  ${e.message ?? "failed"}`;
      break;
    default:
      text = e.message ?? e.type.replace("_", " ");
  }
  return (
    <li className="flex gap-2 rounded px-1.5 py-0.5 hover:bg-card">
      <span className="shrink-0 text-subtle-foreground">{t}</span>
      <span className={cn("min-w-0 break-words", EVENT_TONE[e.type] ?? "text-foreground")}>{text}</span>
    </li>
  );
}
