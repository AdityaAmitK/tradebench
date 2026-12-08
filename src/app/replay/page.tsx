"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Pause, Play, Newspaper } from "lucide-react";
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
import { cn } from "@/lib/utils";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  SelectField,
  Skeleton,
} from "@/components/ui/primitives";
import { CandlestickChart, type TradeMarker } from "@/components/charts/candlestick-chart";
import { EquityChart, type EquityRow } from "@/components/charts/equity-chart";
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
    if (left && (!right || right.scenarioId !== left.scenarioId)) {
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
  const scenario = leftQ.data?.scenario ?? rightQ.data?.scenario ?? null;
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

  const refTurns = leftArt?.turns ?? rightArt?.turns ?? [];
  const leftTurn = leftArt?.turns.find((t) => t.turn === turn) ?? null;
  const rightTurn = rightArt?.turns.find((t) => t.turn === turn) ?? null;
  const currentStep = (leftTurn ?? rightTurn)?.step ?? 0;
  const firstTurnStep = refTurns[0]?.step ?? 0;

  const stepToTurn = useMemo(() => new Map(refTurns.map((t) => [t.step, t.turn])), [refTurns]);
  const selectableSteps = useMemo(() => new Set(stepToTurn.keys()), [stepToTurn]);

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
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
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
      rows.set(p.turn, { turn: p.turn, label: p.label, left: p.returnPct, bench: p.benchmarkReturnPct });
    }
    for (const p of rightArt?.equityCurve ?? []) {
      const r = rows.get(p.turn) ?? { turn: p.turn, label: p.label, bench: p.benchmarkReturnPct };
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
    setPair(l?.runId, r?.runId);
  };

  const label = (r: RunIndexRow) => `${r.modelDisplayName} · ${r.thinkingLevel} · ${fmtScore(r.compositeScore)}`;

  if (runsQ.error) {
    return (
      <>
        <PageHeader eyebrow="Episode replay" title="Replay unavailable" />
        <Alert title="Couldn't load runs">{runsQ.error}</Alert>
      </>
    );
  }
  if (!runsQ.data) return <ReplaySkeleton />;
  if (!pair) {
    return (
      <>
        <PageHeader eyebrow="Episode replay" title="No runs to replay yet" />
        <Card>
          <EmptyState
            title="Nothing indexed"
            description="Launch a matrix from the Run console, or reindex existing artifacts in runs/."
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
              <Badge tone="outline" className="capitalize">
                {scenarioMeta.difficulty}
              </Badge>
              <Badge>
                <span className="num">{scenarioMeta.totalTurns}</span> turns
              </Badge>
              <Badge>
                <span className="num">{scenarioMeta.symbols.length}</span> symbols
              </Badge>
            </div>
          ) : null
        }
      />

      {/* Selectors */}
      <section aria-label="Replay selection" className="grid grid-cols-2 gap-3 lg:grid-cols-[1.1fr_0.6fr_1.4fr_1.4fr]">
        <SelectField label="Scenario" value={pair.scenarioId} onChange={(e) => onScenarioChange(e.target.value)}>
          {(scenQ.data?.scenarios ?? []).map((s) => (
            <option key={s.id} value={s.id} disabled={!runs.some((r) => r.scenarioId === s.id)}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Symbol"
          value={symbolSpec?.symbol ?? ""}
          onChange={(e) => setSymbolPick(e.target.value)}
          disabled={symbols.length === 0}
        >
          {symbols.map((s) => (
            <option key={s.symbol} value={s.symbol}>
              {s.symbol}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Left contender"
          value={pair.left.runId}
          onChange={(e) => setPair(e.target.value, pair.right?.runId)}
        >
          {scenarioRuns.map((r) => (
            <option key={r.runId} value={r.runId}>
              {label(r)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Right contender"
          value={pair.right?.runId ?? ""}
          onChange={(e) => setPair(pair.left.runId, e.target.value)}
        >
          {scenarioRuns.map((r) => (
            <option key={r.runId} value={r.runId}>
              {label(r)}
            </option>
          ))}
        </SelectField>
      </section>

      {/* Scrubber */}
      <div className="sticky top-14 z-30 -mx-4 mt-4 border-y border-border bg-background/90 px-4 py-2.5 backdrop-blur-md sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Previous turn"
              onClick={() => {
                setPlaying(false);
                setTurnPick(Math.max(1, turn - 1));
              }}
              disabled={turn <= 1}
            >
              <ChevronLeft aria-hidden />
            </Button>
            <Button
              size="icon-sm"
              variant="primary"
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => {
                if (!playing && turn >= turnCount) setTurnPick(1);
                setPlaying((p) => !p);
              }}
              disabled={turnCount === 0}
            >
              {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label="Next turn"
              onClick={() => {
                setPlaying(false);
                setTurnPick(Math.min(turnCount, turn + 1));
              }}
              disabled={turn >= turnCount}
            >
              <ChevronRight aria-hidden />
            </Button>
          </div>
          <p className="num shrink-0 text-[13px]" aria-live="polite">
            <span className="font-semibold">Turn {turn}</span>
            <span className="text-subtle-foreground">/{turnCount || "—"}</span>
          </p>
          <div
            role="tablist"
            aria-label="Turns"
            className="scrollbar-thin flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5"
          >
            {Array.from({ length: turnCount }, (_, i) => i + 1).map((t) => {
              const active = t === turn;
              const past = t < turn;
              return (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Turn ${t}`}
                  onClick={() => {
                    setPlaying(false);
                    setTurnPick(t);
                  }}
                  className={cn(
                    "num relative flex h-8 min-w-9 shrink-0 flex-col items-center justify-center rounded-md border text-[12px] transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : past
                        ? "border-border bg-surface text-foreground hover:border-border-strong"
                        : "border-dashed border-border-strong bg-transparent text-subtle-foreground hover:text-foreground"
                  )}
                >
                  {t}
                  <span className="absolute bottom-[3px] flex gap-0.5" aria-hidden>
                    {tradedTurns.l.has(t) ? (
                      <span className="size-1 rounded-full" style={{ background: active ? "currentColor" : "var(--left)" }} />
                    ) : null}
                    {tradedTurns.r.has(t) ? (
                      <span className="size-1 rounded-full" style={{ background: active ? "currentColor" : "var(--right)" }} />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="hidden shrink-0 text-[11.5px] text-subtle-foreground xl:block">← → to scrub</p>
        </div>
      </div>

      {/* Charts */}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
        <Card>
          <CardHeader
            title={
              symbolSpec ? (
                <span className="flex items-baseline gap-2">
                  {symbolSpec.symbol}
                  <span className="text-[12.5px] font-normal text-muted-foreground">{symbolSpec.sector}</span>
                </span>
              ) : (
                "Price"
              )
            }
            description="Bars after the selected turn are dimmed; click a decision bar to jump to it."
            actions={<MarkerLegend leftName={pair.left.modelDisplayName} rightName={pair.right?.modelDisplayName} leftLevel={pair.left.thinkingLevel} rightLevel={pair.right?.thinkingLevel} />}
          />
          <div className="px-2 pb-2 pt-2 sm:px-3">
            {symbolSpec ? (
              <CandlestickChart
                candles={symbolSpec.candles}
                currentStep={currentStep}
                firstTurnStep={firstTurnStep}
                markers={markers}
                selectableSteps={selectableSteps}
                onSelectStep={(st) => {
                  const t = stepToTurn.get(st);
                  if (t) {
                    setPlaying(false);
                    setTurnPick(t);
                  }
                }}
              />
            ) : (
              <Skeleton className="h-[340px] w-full" />
            )}
          </div>
          {news.length > 0 ? (
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <p className="eyebrow mb-1.5 flex items-center gap-1.5">
                <Newspaper aria-hidden className="size-3.5" />
                Wire at this turn
              </p>
              <ul className="flex flex-col gap-1.5">
                {news.map((n) => (
                  <li key={n.id} className="text-[13px]">
                    <span className="font-medium">{n.headline}</span>
                    <span className="ml-2 text-[12px] text-subtle-foreground">
                      {n.source} · {n.symbols.join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            title="Equity curves"
            description="Return since start for each contender against the equal-weight buy-and-hold benchmark."
          />
          <div className="px-2 pb-2 pt-3 sm:px-3">
            {leftArt || rightArt ? (
              <EquityChart
                data={equity}
                currentTurn={turn}
                leftName={`${pair.left.modelDisplayName} · ${pair.left.thinkingLevel}`}
                rightName={pair.right ? `${pair.right.modelDisplayName} · ${pair.right.thinkingLevel}` : "Right"}
                onSelectTurn={(t) => {
                  setPlaying(false);
                  setTurnPick(t);
                }}
              />
            ) : (
              <Skeleton className="h-[220px] w-full" />
            )}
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
          loading={rightQ.loading || !pair.right}
          error={rightQ.error}
        />
      </div>
    </>
  );
}

function MarkerLegend({
  leftName,
  rightName,
  leftLevel,
  rightLevel,
}: {
  leftName: string;
  rightName?: string;
  leftLevel: string;
  rightLevel?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        <Tri color="var(--left)" />
        {leftName} <span className="text-subtle-foreground">{leftLevel}</span>
      </span>
      {rightName ? (
        <span className="inline-flex items-center gap-1.5">
          <Tri color="var(--right)" />
          {rightName} <span className="text-subtle-foreground">{rightLevel}</span>
        </span>
      ) : null}
      <span className="text-subtle-foreground">▲ buy · ▼ sell</span>
    </div>
  );
}

function Tri({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden>
      <polygon points="5,1 9,9 1,9" fill={color} />
    </svg>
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
