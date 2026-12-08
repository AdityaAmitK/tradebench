"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpRight, RotateCcw, Search } from "lucide-react";
import type { ContenderSummary, RunnerKind, ThinkingLevel } from "@/engine/types";
import {
  PILLARS,
  RUNNERS,
  RUNNER_LABEL,
  THINKING_LEVELS,
  familyColor,
  type LeaderboardResponse,
  type ScenariosResponse,
} from "@/lib/bench";
import { fmtCost, fmtPct, fmtPctPlain, fmtScore, fmtSec } from "@/lib/format";
import { useJson } from "@/lib/use-json";
import { cn } from "@/lib/utils";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SelectField,
  Skeleton,
} from "@/components/ui/primitives";
import {
  FamilyDot,
  ParetoBadges,
  RunnerBadge,
  ScoreBar,
  SignedValue,
  ThinkingLegend,
  ThinkingPill,
} from "@/components/bench/tokens";

type SortKey =
  | "composite"
  | "excess"
  | "drawdown"
  | "cost"
  | "time"
  | "alpha"
  | "risk";

const SORTS: { key: SortKey; label: string; fn: (c: ContenderSummary) => number }[] = [
  { key: "composite", label: "Composite score", fn: (c) => -c.avgComposite },
  { key: "excess", label: "Excess return", fn: (c) => -c.avgExcessReturnPct },
  { key: "drawdown", label: "Smallest drawdown", fn: (c) => c.avgMaxDrawdownPct },
  { key: "cost", label: "Lowest cost", fn: (c) => c.avgCostUsd },
  { key: "time", label: "Fastest", fn: (c) => c.avgDurationSec },
  { key: "alpha", label: "Alpha pillar", fn: (c) => -c.avgAlpha },
  { key: "risk", label: "Risk pillar", fn: (c) => -c.avgRisk },
];

export default function LeaderboardPage() {
  const [family, setFamily] = useState("");
  const [thinking, setThinking] = useState<"" | ThinkingLevel>("");
  const [scope, setScope] = useState("");
  const [runner, setRunner] = useState<"" | RunnerKind>("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("composite");

  const url = useMemo(() => {
    const sp = new URLSearchParams();
    if (family) sp.set("modelFamily", family);
    if (thinking) sp.set("thinkingLevel", thinking);
    if (runner) sp.set("runner", runner);
    if (scope.startsWith("pack:")) sp.set("packId", scope.slice(5));
    if (scope.startsWith("scenario:")) sp.set("scenarioId", scope.slice(9));
    const qs = sp.toString();
    return `/api/leaderboard${qs ? `?${qs}` : ""}`;
  }, [family, thinking, runner, scope]);

  const board = useJson<LeaderboardResponse>(url);
  const scen = useJson<ScenariosResponse>("/api/scenarios");

  // Keep the last good payload on screen while a new filter loads.
  const data = board.data;
  const families = data?.facets.modelFamilies ?? [];

  const compositeRank = useMemo(() => {
    const m = new Map<string, number>();
    (data?.contenders ?? []).forEach((c, i) => m.set(`${c.contenderKey}__${c.runner}`, i + 1));
    return m;
  }, [data]);

  const rows = useMemo(() => {
    const list = data?.contenders ?? [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (c) =>
            c.modelDisplayName.toLowerCase().includes(q) ||
            c.model.toLowerCase().includes(q) ||
            c.modelFamily.toLowerCase().includes(q)
        )
      : list;
    const fn = SORTS.find((s) => s.key === sort)?.fn ?? SORTS[0].fn;
    return [...filtered].sort((a, b) => fn(a) - fn(b));
  }, [data, query, sort]);

  const kpis = useMemo(() => {
    const list = data?.contenders ?? [];
    const best = list[0];
    const leaders = list.filter((c) => c.paretoCostOptimal || c.paretoTimeOptimal).length;
    const indexedScenarios = new Set((data?.runs ?? []).map((r) => r.scenarioId)).size;
    return { total: list.length, best, leaders, indexedScenarios, runs: data?.runs.length ?? 0 };
  }, [data]);

  const filtersActive = Boolean(family || thinking || scope || runner || query);

  const resetFilters = () => {
    setFamily("");
    setThinking("");
    setScope("");
    setRunner("");
    setQuery("");
  };

  return (
    <>
      <PageHeader
        eyebrow="Leaderboard"
        title="Every model at every thinking effort, ranked"
        description="Each (model, thinking level) pair is scored as its own contender across deterministic, anonymized market regimes. Composite = 50% alpha, 25% risk, 15% discipline, 10% efficiency."
      />

      {/* KPI strip */}
      <section
        aria-label="Summary"
        className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-card)] lg:grid-cols-4"
      >
        <Kpi label="Contenders" loading={!data}>
          <span className="num">{kpis.total}</span>
          <KpiNote>{kpis.runs} episodes scored</KpiNote>
        </Kpi>
        <Kpi label="Pareto leaders" loading={!data}>
          <span className="num text-frontier">{kpis.leaders}</span>
          <KpiNote>on a cost or time frontier</KpiNote>
        </Kpi>
        <Kpi label="Best composite" loading={!data}>
          <span className="num">{kpis.best ? fmtScore(kpis.best.avgComposite) : "—"}</span>
          <KpiNote>
            {kpis.best ? `${kpis.best.modelDisplayName} · ${kpis.best.thinkingLevel}` : "No runs"}
          </KpiNote>
        </Kpi>
        <Kpi label="Scenarios indexed" loading={!data || !scen.data}>
          <span className="num">
            {kpis.indexedScenarios}
            <span className="text-subtle-foreground">/{scen.data?.scenarios.length ?? 0}</span>
          </span>
          <KpiNote>{scen.data?.packs.length ?? 0} scenario pack</KpiNote>
        </Kpi>
      </section>

      {/* Filter bar */}
      <section
        aria-label="Filters"
        className="mt-5 grid grid-cols-2 items-end gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)_minmax(0,1fr)_auto]"
      >
        <SelectField label="Model family" value={family} onChange={(e) => setFamily(e.target.value)}>
          <option value="">All families</option>
          {families.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Thinking level"
          value={thinking}
          onChange={(e) => setThinking(e.target.value as ThinkingLevel | "")}
        >
          <option value="">All levels</option>
          {THINKING_LEVELS.map((l) => (
            <option key={l} value={l}>
              {l[0].toUpperCase() + l.slice(1)}
            </option>
          ))}
        </SelectField>
        <SelectField label="Scenarios" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">All scenarios</option>
          {(scen.data?.packs ?? []).length > 0 ? (
            <optgroup label="Scenario packs">
              {scen.data!.packs.map((p) => (
                <option key={p.packId} value={`pack:${p.packId}`}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {(scen.data?.scenarios ?? []).length > 0 ? (
            <optgroup label="Individual scenarios">
              {scen.data!.scenarios.map((s) => (
                <option key={s.id} value={`scenario:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </SelectField>
        <SelectField
          label="Runner"
          value={runner}
          onChange={(e) => setRunner(e.target.value as RunnerKind | "")}
        >
          <option value="">All runners</option>
          {RUNNERS.map((r) => (
            <option key={r} value={r}>
              {RUNNER_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:col-span-1">
          <label htmlFor="lb-search" className="eyebrow">
            Search
          </label>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle-foreground"
            />
            <input
              id="lb-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Model or family"
              className="h-9 w-full rounded-md border border-border-strong bg-surface pl-8 pr-2.5 text-[13px] placeholder:text-subtle-foreground"
            />
          </div>
        </div>
        <SelectField label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
          {SORTS.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </SelectField>
        <Button
          variant="ghost"
          size="md"
          onClick={resetFilters}
          disabled={!filtersActive}
          className="justify-self-start"
        >
          <RotateCcw aria-hidden />
          Reset
        </Button>
      </section>

      {board.error ? (
        <Alert className="mt-4" title="Couldn't load the leaderboard">
          {board.error}
        </Alert>
      ) : null}

      {/* Contender table */}
      <Card className="mt-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5 sm:px-5">
          <p className="text-[13px] text-muted-foreground">
            <span className="num text-foreground">{rows.length}</span> contenders
            {board.loading && data ? <span className="ml-2 text-subtle-foreground">Updating…</span> : null}
          </p>
          <ThinkingLegend />
        </div>

        {!data && board.loading ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title="No contenders match these filters"
            description="Widen the scenario or runner filter, or launch new runs from the Run console."
            action={
              <Button onClick={resetFilters} variant="outline" size="sm">
                Reset filters
              </Button>
            }
          />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[1320px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-left">
                  <Th className="w-12 pl-4 sm:pl-5">#</Th>
                  <Th className="sticky left-0 z-10 bg-surface-2">Contender</Th>
                  <Th>Thinking</Th>
                  <Th>Runner</Th>
                  <Th>Pareto</Th>
                  <Th>
                    <span className="inline-flex items-center gap-1">
                      Composite
                      {sort === "composite" ? <ArrowDownWideNarrow aria-hidden className="size-3" /> : null}
                    </span>
                  </Th>
                  {PILLARS.map((p) => (
                    <Th key={p.key} align="right" title={`${p.label} pillar, ${p.weight * 100}% weight`}>
                      {p.label}
                      <span className="ml-1 text-subtle-foreground/80">{p.weight * 100}</span>
                    </Th>
                  ))}
                  <Th align="right">Avg return</Th>
                  <Th align="right" title="Excess return versus equal-weight buy-and-hold">
                    vs B&amp;H
                  </Th>
                  <Th align="right">Max DD</Th>
                  <Th align="right">Avg cost</Th>
                  <Th align="right">Avg time</Th>
                  <Th className="pr-4 sm:pr-5" align="right">
                    <span className="sr-only">Replay</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const key = `${c.contenderKey}__${c.runner}`;
                  const rank = compositeRank.get(key) ?? 0;
                  return (
                    <tr
                      key={key}
                      className="group border-b border-border last:border-b-0 hover:bg-surface-2"
                    >
                      <td className="py-2.5 pl-4 pr-2 sm:pl-5">
                        <span
                          className={cn(
                            "num inline-flex size-6 items-center justify-center rounded-md text-[12px]",
                            rank === 1
                              ? "bg-primary text-primary-foreground"
                              : rank <= 3
                                ? "bg-primary-soft text-primary"
                                : "text-muted-foreground"
                          )}
                        >
                          {rank}
                        </span>
                      </td>
                      <td className="sticky left-0 z-10 bg-surface px-3 py-2.5 group-hover:bg-surface-2">
                        <div className="flex items-center gap-2">
                          <FamilyDot color={familyColor(c.modelFamily, families)} />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{c.modelDisplayName}</p>
                            <p className="truncate text-[11.5px] text-subtle-foreground">
                              {c.modelFamily} · <span className="num">{c.model}</span>
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <ThinkingPill level={c.thinkingLevel} />
                      </td>
                      <td className="px-3 py-2.5">
                        <RunnerBadge runner={c.runner} />
                      </td>
                      <td className="px-3 py-2.5">
                        <ParetoBadges cost={c.paretoCostOptimal} time={c.paretoTimeOptimal} compact />
                      </td>
                      <td className="px-3 py-2.5">
                        <ScoreBar value={c.avgComposite} />
                      </td>
                      {PILLARS.map((p) => (
                        <td key={p.key} className="num px-3 py-2.5 text-right text-muted-foreground">
                          {fmtScore(c[p.key])}
                        </td>
                      ))}
                      <td className="px-3 py-2.5 text-right">
                        <SignedValue value={c.avgReturnPct}>{fmtPct(c.avgReturnPct)}</SignedValue>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <SignedValue value={c.avgExcessReturnPct} className="font-medium">
                          {fmtPct(c.avgExcessReturnPct)}
                        </SignedValue>
                      </td>
                      <td className="num px-3 py-2.5 text-right text-loss">
                        {c.avgMaxDrawdownPct > 0 ? "-" : ""}
                        {fmtPctPlain(Math.abs(c.avgMaxDrawdownPct), 2)}
                      </td>
                      <td className="num px-3 py-2.5 text-right">{fmtCost(c.avgCostUsd)}</td>
                      <td className="num px-3 py-2.5 text-right">{fmtSec(c.avgDurationSec)}</td>
                      <td className="px-3 py-2.5 pr-4 text-right sm:pr-5">
                        <Link
                          href={`/replay?left=${encodeURIComponent(c.runIds[0] ?? "")}`}
                          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-primary hover:bg-primary-soft"
                          aria-label={`Replay ${c.modelDisplayName} ${c.thinkingLevel}`}
                        >
                          Replay
                          <ArrowUpRight aria-hidden className="size-3.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-[12px] text-subtle-foreground">
        Rank follows composite score within the active filters. Max DD and returns are averaged across
        the contender&apos;s completed scenarios.
      </p>
    </>
  );
}

function Th({
  children,
  className,
  align = "left",
  title,
}: {
  children?: React.ReactNode;
  className?: string;
  align?: "left" | "right";
  title?: string;
}) {
  return (
    <th
      scope="col"
      title={title}
      className={cn(
        "whitespace-nowrap px-3 py-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-subtle-foreground",
        align === "right" && "text-right",
        className
      )}
    >
      {children}
    </th>
  );
}

function Kpi({
  label,
  loading,
  children,
}: {
  label: string;
  loading?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 border-border px-4 py-4 sm:px-5 [&:nth-child(odd)]:border-r lg:border-r lg:last:border-r-0 [&:nth-child(-n+2)]:border-b lg:[&:nth-child(-n+2)]:border-b-0">
      <p className="eyebrow">{label}</p>
      {loading ? (
        <Skeleton className="mt-1 h-8 w-20" />
      ) : (
        <div className="flex flex-col gap-0.5 font-display text-[28px] font-semibold leading-none tracking-tight">
          {children}
        </div>
      )}
    </div>
  );
}

function KpiNote({ children }: { children: React.ReactNode }) {
  return (
    <span className="mt-1.5 truncate font-sans text-[12px] font-normal tracking-normal text-muted-foreground">
      {children}
    </span>
  );
}
