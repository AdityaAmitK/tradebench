"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Pause, Play, Newspaper, ArrowUpRight } from "lucide-react";
import type { RunArtifact, Scenario } from "@/engine/types";
import {
  REGIME_LABEL,
  thinkingRank,
  type RunIndexRow,
  type RunsResponse,
  type ScenariosResponse,
} from "@/lib/bench";
import { fmtScore } from "@/lib/format";
import { useJson } from "@/lib/use-json";
import Link from "next/link";
import { EmptyBlock } from "@/components/bench/tokens";
import { PageHeader } from "@/components/bench/page-header";
import { BenchAlert, BenchSelect, SectionHeading } from "@/components/bench/section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { ReplayCharts, type EquityRow, type TradeMarker } from "@/components/charts/replay-charts";
import { TurnInspector } from "@/components/replay/turn-inspector";

interface RunDetail {
  artifact: RunArtifact;
  scenario: Scenario | null;
}

export default function ReplayPage() {
  return (
    <Suspense fallback={<ReplaySkeleton />}>
      <Replay />
    </Suspense>
  );
}

/* ---------------------------------------------------------- pair resolution */

function sortRuns(a: RunIndexRow, b: RunIndexRow) {
  return (
    a.modelDisplayName.localeCompare(b.modelDisplayName) ||
    thinkingRank(a.thinkingLevel) - thinkingRank(b.thinkingLevel)
  );
}

/** Same model, opposite end of its effort ladder; otherwise the best other run. */
function counterpart(left: RunIndexRow, pool: RunIndexRow[]): RunIndexRow | undefined {
  const same = pool
    .filter((r) => r.model === left.model && r.runner === left.runner && r.runId !== left.runId)
    .sort((a, b) => thinkingRank(a.thinkingLevel) - thinkingRank(b.thinkingLevel));
  if (same.length > 0) {
    const leftRank = thinkingRank(left.thinkingLevel);
    const higher = same.filter((r) => thinkingRank(r.thinkingLevel) > leftRank);
    return higher.length > 0 ? higher[higher.length - 1] : same[0];
  }
  return [...pool]
    .filter((r) => r.runId !== left.runId)
    .sort((a, b) => b.compositeScore - a.compositeScore)[0];
}

/** Default pair for a scenario: the strongest model's lowest vs highest effort. */
function defaultPair(pool: RunIndexRow[]): [RunIndexRow | undefined, RunIndexRow | undefined] {
  const byModel = new Map<string, RunIndexRow[]>();
  for (const r of pool) {
    const k = `${r.model}__${r.runner}`;
    byModel.set(k, [...(byModel.get(k) ?? []), r]);
  }
  const ladders = Array.from(byModel.values())
    .filter((l) => l.length >= 2)
    .sort(
      (a, b) =>
        Math.max(...b.map((r) => r.compositeScore)) - Math.max(...a.map((r) => r.compositeScore))
    );
  if (ladders.length > 0) {
    const l = [...ladders[0]].sort((a, b) => thinkingRank(a.thinkingLevel) - thinkingRank(b.thinkingLevel));
    return [l[0], l[l.length - 1]];
  }
  const sorted = [...pool].sort((a, b) => b.compositeScore - a.compositeScore);
  return [sorted[0], sorted[1]];
}

/* ------------------------------------------------------------------- page */

function Replay() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const runsQ = useJson<RunsResponse>("/api/runs");
  const scenQ = useJson<ScenariosResponse>("/api/scenarios");

  const runs = useMemo(
    () => (runsQ.data?.runs ?? []).filter((r) => r.status === "completed"),
    [runsQ.data]
  );
  const byId = useMemo(() => new Map(runs.map((r) => [r.runId, r])), [runs]);

  const paramLeft = sp.get("left");
  const paramRight = sp.get("right");

  const pair = useMemo(() => {
    if (runs.length === 0) return null;
    let left = paramLeft ? byId.get(paramLeft) : undefined;
    let right = paramRight ? byId.get(paramRight) : undefined;

    if (!left && right) {
      left = counterpart(right, runs.filter((r) => r.scenarioId === right!.scenarioId));
    }
    if (!left) {
      const order = scenQ.data?.scenarios.map((s) => s.id) ?? [];
      const firstScenario =
        order.find((id) => runs.some((r) => r.scenarioId === id)) ?? runs[0].scenarioId;
      const [l, r] = defaultPair(runs.filter((x) => x.scenarioId === firstScenario));
      left = l;
      right = right ?? r;
    }
    if (left && (!right || right.runId === left.runId || right.scenarioId !== left.scenarioId)) {
      right = counterpart(left, runs.filter((r) => r.scenarioId === left!.scenarioId));
    }
    return left ? { left, right, scenarioId: left.scenarioId } : null;
  }, [runs, byId, paramLeft, paramRight, scenQ.data]);

  const setPair = useCallback(
    (leftId: string | undefined, rightId: string | undefined) => {
      const q = new URLSearchParams();
      if (leftId) q.set("left", leftId);
      if (rightId) q.set("right", rightId);
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [router, pathname]
  );

  const scenarioRuns = useMemo(
    () => (pair ? runs.filter((r) => r.scenarioId === pair.scenarioId).sort(sortRuns) : []),
    [runs, pair]
  );

  const leftQ = useJson<RunDetail>(pair?.left ? `/api/runs/${encodeURIComponent(pair.left.runId)}` : null);
  const rightQ = useJson<RunDetail>(pair?.right ? `/api/runs/${encodeURIComponent(pair.right.runId)}` : null);

  const leftArt =
    leftQ.data && pair?.left && leftQ.data.artifact.runId === pair.left.runId ? leftQ.data.artifact : null;
  const rightArt =
    rightQ.data && pair?.right && rightQ.data.artifact.runId === pair.right.runId ? rightQ.data.artifact : null;
  const scenario = (leftArt ? leftQ.data?.scenario : null) ?? (rightArt ? rightQ.data?.scenario : null);
  const scenarioReady = scenario?.id === pair?.scenarioId ? scenario : null;

  /* symbol */
  const [symbolPick, setSymbolPick] = useState<string>("");
  const symbols = scenarioReady?.symbols ?? [];
  const symbolSpec = symbols.find((s) => s.symbol === symbolPick) ?? symbols[0];

  /* turns */
  const turnCount = Math.max(leftArt?.turns.length ?? 0, rightArt?.turns.length ?? 0);
  const [turnPick, setTurnPick] = useState(1);
  const turn = Math.min(Math.max(1, turnPick), Math.max(1, turnCount));
  const [playing, setPlaying] = useState(false);

  const refTurns = (leftArt?.turns.length ?? 0) >= (rightArt?.turns.length ?? 0) ? leftArt?.turns : rightArt?.turns;
  const leftTurn = leftArt?.turns.find((t) => t.turn === turn) ?? null;
  const rightTurn = rightArt?.turns.find((t) => t.turn === turn) ?? null;
  const currentStep = (leftTurn ?? rightTurn)?.step ?? 0;

  const stepToTurn = useMemo(() => new Map((refTurns ?? []).map((t) => [t.step, t.turn])), [refTurns]);
  const selectTurn = (value: number) => {
    setPlaying(false);
    setTurnPick(Math.min(turnCount, Math.max(1, value)));
  };

  useEffect(() => {
    if (!playing) return;
    if (turn >= turnCount) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => setTurnPick(turn + 1), 1100);
    return () => window.clearTimeout(id);
  }, [playing, turn, turnCount]);

  // Arrow keys scrub turns when focus is not in a form control.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || el?.closest("input, select, textarea, button, a, [role=slider], [role=listbox], [contenteditable=true]")) return;
      if (e.key === "ArrowRight") setTurnPick((t) => Math.min(turnCount, Math.max(1, t) + 1));
      if (e.key === "ArrowLeft") setTurnPick((t) => Math.max(1, Math.min(turnCount, t) - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turnCount]);

  const markers = useMemo<TradeMarker[]>(() => {
    if (!symbolSpec) return [];
    const out: TradeMarker[] = [];
    for (const f of leftArt?.fills ?? []) if (f.symbol === symbolSpec.symbol) out.push({ fill: f, side: "left" });
    for (const f of rightArt?.fills ?? []) if (f.symbol === symbolSpec.symbol) out.push({ fill: f, side: "right" });
    return out;
  }, [leftArt, rightArt, symbolSpec]);

  const equity = useMemo<EquityRow[]>(() => {
    const rows = new Map<number, EquityRow>();
    for (const p of leftArt?.equityCurve ?? []) {
      rows.set(p.turn, { turn: p.turn, step: p.step, left: p.returnPct, bench: p.benchmarkReturnPct });
    }
    for (const p of rightArt?.equityCurve ?? []) {
      const r = rows.get(p.turn) ?? { turn: p.turn, step: p.step, bench: p.benchmarkReturnPct };
      r.right = p.returnPct;
      rows.set(p.turn, r);
    }
    return Array.from(rows.values()).sort((a, b) => a.turn - b.turn);
  }, [leftArt, rightArt]);

  const tradedTurns = useMemo(() => {
    const l = new Set((leftArt?.turns ?? []).filter((t) => t.fills.length > 0).map((t) => t.turn));
    const r = new Set((rightArt?.turns ?? []).filter((t) => t.fills.length > 0).map((t) => t.turn));
    return { l, r };
  }, [leftArt, rightArt]);

  const news = useMemo(
    () => (scenarioReady?.news ?? []).filter((n) => n.step === currentStep),
    [scenarioReady, currentStep]
  );

  const scenarioMeta = scenQ.data?.scenarios.find((s) => s.id === pair?.scenarioId);

  const onScenarioChange = (id: string) => {
    const pool = runs.filter((r) => r.scenarioId === id);
    const match = (ref?: RunIndexRow) =>
      ref
        ? pool.find((r) => r.model === ref.model && r.thinkingLevel === ref.thinkingLevel && r.runner === ref.runner)
        : undefined;
    let l = match(pair?.left);
    let r = match(pair?.right);
    if (!l || !r) [l, r] = defaultPair(pool);
    setSymbolPick("");
    setPlaying(false);
    setTurnPick(1);
    setPair(l?.runId, r?.runId);
  };

  const label = (r: RunIndexRow) => `${r.modelDisplayName} · ${r.thinkingLevel} · ${fmtScore(r.compositeScore)}`;

  if (runsQ.error) {
    return (
      <>
        <PageHeader eyebrow="Episode replay" title="Replay unavailable" />
        <BenchAlert title="Couldn't load runs">{runsQ.error}</BenchAlert>
      </>
    );
  }
  if (!runsQ.data) return <ReplaySkeleton />;
  if (!pair) {
    return (
      <>
        <PageHeader eyebrow="Episode replay" title="No runs to replay yet" />
        <Card>
          <EmptyBlock
            title="Nothing indexed"
            description="Completed episodes are available from the leaderboard."
            action={<Button asChild variant="outline"><Link href="/">Back to leaderboard <ArrowUpRight data-icon="inline-end" /></Link></Button>}
          />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={`Episode replay${scenarioMeta ? ` · ${REGIME_LABEL[scenarioMeta.regime]}` : ""}`}
        title={scenarioMeta?.name ?? pair.left.scenarioName}
        description={scenarioMeta?.briefing ?? scenarioMeta?.description}
        actions={
          scenarioMeta ? (
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="outline" className="capitalize">
                {scenarioMeta.difficulty}
              </Badge>
              <Badge variant="muted">
                <span className="num">{scenarioMeta.totalTurns}</span> turns
              </Badge>
              <Badge variant="muted">
                <span className="num">{scenarioMeta.symbols.length}</span> symbols
              </Badge>
            </div>
          ) : null
        }
      />

      <section aria-label="Replay selection" className="grid grid-cols-2 gap-3 lg:grid-cols-[1.1fr_0.6fr_1.4fr_1.4fr]">
        <BenchSelect label="Scenario" value={pair.scenarioId} onChange={onScenarioChange}
          options={(scenQ.data?.scenarios ?? []).map((s) => ({
            value: s.id, label: s.name, disabled: !runs.some((r) => r.scenarioId === s.id),
          }))}
        />
        <BenchSelect label="Symbol" value={symbolSpec?.symbol ?? ""} onChange={setSymbolPick}
          options={symbols.map((s) => ({ value: s.symbol, label: s.symbol }))} disabled={!symbols.length}
        />
        <BenchSelect label="Left contender" value={pair.left.runId} onChange={(id) => setPair(id, pair.right?.runId)}
          options={scenarioRuns.map((r) => ({ value: r.runId, label: label(r), disabled: r.runId === pair.right?.runId }))}
        />
        <BenchSelect label="Right contender" value={pair.right?.runId ?? ""} onChange={(id) => setPair(pair.left.runId, id)}
          options={scenarioRuns.map((r) => ({ value: r.runId, label: label(r), disabled: r.runId === pair.left.runId }))}
        />
      </section>

      <div className="sticky top-14 z-30 mt-4 flex flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2 shadow-[var(--shadow-card)] sm:flex-row sm:items-center sm:gap-4">
        <div className="flex shrink-0 items-center gap-1">
          <Button size="icon" variant="outline" className="size-11 sm:size-8" aria-label="Previous turn"
            onClick={() => selectTurn(turn - 1)} disabled={turn <= 1}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button size="icon" className="size-11 sm:size-8" aria-label={playing ? "Pause replay" : "Play replay"}
            onClick={() => {
              if (!playing && turn >= turnCount) setTurnPick(1);
              setPlaying((p) => !p);
            }}
            disabled={turnCount === 0}>
            {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          </Button>
          <Button size="icon" variant="outline" className="size-11 sm:size-8" aria-label="Next turn"
            onClick={() => selectTurn(turn + 1)} disabled={turn >= turnCount}>
            <ChevronRight aria-hidden />
          </Button>
          <p className="num ml-2 shrink-0 text-sm">
            <span className="font-semibold">Turn {turnCount ? turn : "—"}</span>
            <span className="text-muted-foreground"> / {turnCount || "—"}</span>
          </p>
        </div>
        <div className="relative flex min-w-0 flex-1 flex-col gap-1 px-2 sm:pt-1">
          <Slider
            aria-label="Episode turn"
            aria-valuetext={`Turn ${turn} of ${turnCount}`}
            min={1}
            max={Math.max(2, turnCount)}
            value={[turn]}
            disabled={turnCount <= 1}
            onValueChange={([value]) => selectTurn(value)}
            className="min-h-6"
          />
          {turnCount > 1 && (
            <div className="relative mx-1 h-1" aria-hidden>
              {Array.from(new Set([...tradedTurns.l, ...tradedTurns.r])).map((t) => (
                <span key={t} className="absolute flex -translate-x-1/2 gap-0.5"
                  style={{ left: `${100 * (t - 1) / (turnCount - 1)}%` }}>
                  {tradedTurns.l.has(t) && <span className="size-1 rounded-full bg-[var(--left)]" />}
                  {tradedTurns.r.has(t) && <span className="size-1 rounded-full bg-[var(--right)]" />}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 grid min-w-0 gap-4">
        {symbolSpec ? (
          <ReplayCharts
            title={<span className="flex items-baseline gap-2">{symbolSpec.symbol}<span className="text-xs font-normal text-muted-foreground">{symbolSpec.sector}</span></span>}
            candles={symbolSpec.candles}
            currentStep={currentStep}
            equity={equity}
            markers={markers}
            names={{
              left: `${pair.left.modelDisplayName} · ${pair.left.thinkingLevel}`,
              right: pair.right ? `${pair.right.modelDisplayName} · ${pair.right.thinkingLevel}` : undefined,
            }}
            onSelectStep={(step) => {
              const nextTurn = stepToTurn.get(step);
              if (nextTurn !== undefined) selectTurn(nextTurn);
            }}
          />
        ) : leftQ.error || rightQ.error ? (
          <BenchAlert title="Couldn’t load the market series">{leftQ.error ?? rightQ.error}</BenchAlert>
        ) : (
          <Skeleton className="h-[360px] w-full" />
        )}

        <Card>
          <SectionHeading title={<span className="flex items-center gap-2"><Newspaper className="size-4 text-muted-foreground" aria-hidden /> Market wire</span>} />
          <div className="px-4 pb-1">
            {news.length ? (
              <ul className="grid gap-4 md:grid-cols-2">
                {news.map((n) => (
                  <li key={n.id} className="flex flex-col gap-1">
                    <p className="eyebrow">{n.source} · {n.symbols.join(", ")}</p>
                    <p className="font-medium">{n.headline}</p>
                    <p className="text-sm text-muted-foreground">{n.body}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No news at this turn.</p>}
          </div>
        </Card>
      </div>

      {/* Inspectors */}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <TurnInspector
          side="left"
          artifact={leftArt}
          turn={leftTurn}
          loading={leftQ.loading}
          error={leftQ.error}
        />
        <TurnInspector
          side="right"
          artifact={rightArt}
          turn={rightTurn}
          loading={rightQ.loading}
          error={rightQ.error}
        />
      </div>
    </>
  );
}

function ReplaySkeleton() {
  return (
    <div className="flex flex-col gap-4 pt-8">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-80" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
      <Skeleton className="h-[380px] w-full" />
      <Skeleton className="h-[240px] w-full" />
    </div>
  );
}
