"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, RotateCcw, Search } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FilterField, PageHeader } from "@/components/bench/page-header";
import {
  EmptyBlock,
  ErrorAlert,
  FamilyDot,
  ParetoBadges,
  RunnerBadge,
  ScoreBar,
  SignedValue,
  ThinkingLadder,
  ThinkingLegend,
  ThinkingPill,
} from "@/components/bench/tokens";
import { PillarBreakdownChart } from "@/components/charts/pillar-breakdown";

type SortKey =
  | "composite"
  | "avgAlpha"
  | "avgRisk"
  | "avgDiscipline"
  | "avgEfficiency"
  | "return"
  | "excess"
  | "drawdown"
  | "cost"
  | "time";

/** Accessor plus the direction that means "best first" for each column. */
const SORT_FIELDS: Record<SortKey, { get: (c: ContenderSummary) => number; bestDesc: boolean }> = {
  composite: { get: (c) => c.avgComposite, bestDesc: true },
  avgAlpha: { get: (c) => c.avgAlpha, bestDesc: true },
  avgRisk: { get: (c) => c.avgRisk, bestDesc: true },
  avgDiscipline: { get: (c) => c.avgDiscipline, bestDesc: true },
  avgEfficiency: { get: (c) => c.avgEfficiency, bestDesc: true },
  return: { get: (c) => c.avgReturnPct, bestDesc: true },
  excess: { get: (c) => c.avgExcessReturnPct, bestDesc: true },
  drawdown: { get: (c) => Math.abs(c.avgMaxDrawdownPct), bestDesc: false },
  cost: { get: (c) => c.avgCostUsd, bestDesc: false },
  time: { get: (c) => c.avgDurationSec, bestDesc: false },
};

const ALL = "all";

export default function LeaderboardPage() {
  const [family, setFamily] = useState(ALL);
  const [thinking, setThinking] = useState<ThinkingLevel | typeof ALL>(ALL);
  const [scope, setScope] = useState(ALL);
  const [runner, setRunner] = useState<RunnerKind | typeof ALL>(ALL);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "composite", desc: true });

  const url = useMemo(() => {
    const sp = new URLSearchParams();
    if (family !== ALL) sp.set("modelFamily", family);
    if (thinking !== ALL) sp.set("thinkingLevel", thinking);
    if (runner !== ALL) sp.set("runner", runner);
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
    const { get } = SORT_FIELDS[sort.key];
    const dir = sort.desc ? -1 : 1;
    return [...filtered].sort((a, b) => (get(a) - get(b)) * dir);
  }, [data, query, sort]);

  const kpis = useMemo(() => {
    const list = data?.contenders ?? [];
    const best = list[0];
    const leaders = list.filter((c) => c.paretoCostOptimal || c.paretoTimeOptimal).length;
    const indexedScenarios = new Set((data?.runs ?? []).map((r) => r.scenarioId)).size;
    return { total: list.length, best, leaders, indexedScenarios, runs: data?.runs.length ?? 0 };
  }, [data]);

  const filtersActive = family !== ALL || thinking !== ALL || scope !== ALL || runner !== ALL || query !== "";

  const resetFilters = () => {
    setFamily(ALL);
    setThinking(ALL);
    setScope(ALL);
    setRunner(ALL);
    setQuery("");
  };

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: SORT_FIELDS[key].bestDesc }));

  const sortHead = (key: SortKey, label: React.ReactNode, opts?: { right?: boolean; hint?: string }) => (
    <SortableHead
      label={label}
      active={sort.key === key}
      desc={sort.desc}
      onClick={() => onSort(key)}
      right={opts?.right}
      hint={opts?.hint}
    />
  );

  return (
    <>
      <PageHeader
        eyebrow="Leaderboard"
        title="Every model at every thinking effort, ranked"
        description="Each model and thinking level is scored as its own contender across deterministic, anonymized market regimes. Composite = 50% alpha, 25% risk, 15% discipline, 10% efficiency."
      />

      {/* KPI strip */}
      <Card className="gap-0 py-0 shadow-[var(--shadow-card)]">
        <dl className="grid grid-cols-2 divide-border lg:grid-cols-4 lg:divide-x [&>div:nth-child(-n+2)]:border-b lg:[&>div:nth-child(-n+2)]:border-b-0 [&>div:nth-child(odd)]:border-r lg:[&>div:nth-child(odd)]:border-r-0">
          <Kpi label="Contenders" loading={!data} note={`${kpis.runs} episodes scored`}>
            {kpis.total}
          </Kpi>
          <Kpi
            label="Best composite"
            loading={!data}
            note={kpis.best ? `${kpis.best.modelDisplayName} · ${kpis.best.thinkingLevel}` : "No runs yet"}
          >
            {kpis.best ? fmtScore(kpis.best.avgComposite) : "—"}
          </Kpi>
          <Kpi label="Pareto leaders" loading={!data} note="on a cost or time frontier" tone="frontier">
            {kpis.leaders}
          </Kpi>
          <Kpi
            label="Scenarios indexed"
            loading={!data || !scen.data}
            note={`${scen.data?.packs.length ?? 0} scenario pack${scen.data?.packs.length === 1 ? "" : "s"}`}
          >
            {kpis.indexedScenarios}
            <span className="text-subtle-foreground">/{scen.data?.scenarios.length ?? 0}</span>
          </Kpi>
        </dl>
      </Card>

      {/* Filters */}
      <section
        aria-label="Filters"
        className="mt-6 flex flex-col gap-4 rounded-xl border bg-card/60 p-4 sm:p-5"
      >
        <div className="flex flex-col gap-1.5">
          <span className="eyebrow">Thinking level</span>
          <ToggleGroup
            type="single"
            variant="outline"
            value={thinking}
            onValueChange={(v) => v && setThinking(v as ThinkingLevel | typeof ALL)}
            aria-label="Thinking level"
            className="flex-wrap"
          >
            <ToggleGroupItem value={ALL}>All levels</ToggleGroupItem>
            {THINKING_LEVELS.map((l) => (
              <ToggleGroupItem key={l} value={l} className="capitalize">
                <ThinkingLadder level={l} />
                {l}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.3fr)_auto] lg:items-end">
          <FilterField label="Model family" htmlFor="f-family">
            <Select value={family} onValueChange={setFamily}>
              <SelectTrigger id="f-family" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={ALL}>All families</SelectItem>
                  {families.map((f) => (
                    <SelectItem key={f} value={f}>
                      <FamilyDot color={familyColor(f, families)} />
                      {f}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </FilterField>

          <FilterField label="Scenario pack or scenario" htmlFor="f-scope">
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger id="f-scope" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={ALL}>All scenarios</SelectItem>
                </SelectGroup>
                {(scen.data?.packs ?? []).length > 0 ? (
                  <>
                    <SelectSeparator />
                    <SelectGroup>
                      <SelectLabel>Scenario packs</SelectLabel>
                      {scen.data!.packs.map((p) => (
                        <SelectItem key={p.packId} value={`pack:${p.packId}`}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </>
                ) : null}
                {(scen.data?.scenarios ?? []).length > 0 ? (
                  <>
                    <SelectSeparator />
                    <SelectGroup>
                      <SelectLabel>Individual scenarios</SelectLabel>
                      {scen.data!.scenarios.map((s) => (
                        <SelectItem key={s.id} value={`scenario:${s.id}`}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </>
                ) : null}
              </SelectContent>
            </Select>
          </FilterField>

          <FilterField label="Runner" htmlFor="f-runner">
            <Select value={runner} onValueChange={(v) => setRunner(v as RunnerKind | typeof ALL)}>
              <SelectTrigger id="f-runner" className="min-h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value={ALL}>All runners</SelectItem>
                  {RUNNERS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {RUNNER_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </FilterField>

          <FilterField label="Search" htmlFor="lb-search">
            <div className="relative">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-subtle-foreground"
              />
              <Input
                id="lb-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Model or family"
                className="min-h-11 pl-8"
              />
            </div>
          </FilterField>

          <Button variant="ghost" onClick={resetFilters} disabled={!filtersActive} className="justify-self-start">
            <RotateCcw data-icon="inline-start" />
            Reset
          </Button>
        </div>
      </section>

      {board.error ? (
        <ErrorAlert className="mt-4" title="Couldn't load the leaderboard">
          {board.error}
        </ErrorAlert>
      ) : null}

      {/* Contender table */}
      <Card className="mt-4 gap-0 py-0 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
          <p className="text-[13px] text-muted-foreground">
            <span className="num font-medium text-foreground">{rows.length}</span> contenders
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
          <EmptyBlock
            title="No contenders match these filters"
            description="Widen the scenario or runner filter, or reset to see every contender."
            action={
              <Button onClick={resetFilters} variant="outline" size="sm">
                Reset filters
              </Button>
            }
          />
        ) : (
          <Table className="min-w-[1320px] text-[13px]">
            <TableHeader className="bg-muted/40">
              <TableRow className="hover:bg-transparent">
                <TableHead className="eyebrow w-12 pl-4 sm:pl-5">#</TableHead>
                <TableHead className="eyebrow sticky left-0 z-10 bg-card">Contender</TableHead>
                <TableHead className="eyebrow">Thinking</TableHead>
                <TableHead className="eyebrow">Runner</TableHead>
                <TableHead className="eyebrow">Pareto</TableHead>
                {sortHead("composite", "Composite")}
                {PILLARS.map((p) => (
                  <SortableHead
                    key={p.key}
                    label={
                      <>
                        {p.label}
                        <span className="ml-1 text-subtle-foreground/70">{p.weight * 100}</span>
                      </>
                    }
                    active={sort.key === p.key}
                    desc={sort.desc}
                    onClick={() => onSort(p.key)}
                    right
                    hint={`${p.label} pillar, ${p.weight * 100}% weight`}
                  />
                ))}
                {sortHead("return", "Avg return", { right: true })}
                {sortHead("excess", "vs B&H", { right: true, hint: "Excess return versus equal-weight buy-and-hold" })}
                {sortHead("drawdown", "Max DD", { right: true })}
                {sortHead("cost", "Avg cost", { right: true })}
                {sortHead("time", "Avg time", { right: true })}
                <TableHead className="pr-4 sm:pr-5">
                  <span className="sr-only">Replay</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => {
                const key = `${c.contenderKey}__${c.runner}`;
                const rank = compositeRank.get(key) ?? 0;
                return (
                  <TableRow key={key} className="group">
                    <TableCell className="py-3 pl-4 sm:pl-5">
                      <span
                        className={cn(
                          "num inline-flex size-6 items-center justify-center rounded-md text-[12px] font-medium",
                          rank === 1
                            ? "bg-primary text-primary-foreground"
                            : rank <= 3
                              ? "bg-primary-soft text-primary"
                              : "text-muted-foreground"
                        )}
                      >
                        {rank}
                      </span>
                    </TableCell>
                    <TableCell className="sticky left-0 z-10 max-w-[175px] bg-card py-3 group-hover:bg-muted sm:max-w-[240px]">
                      <div className="flex items-center gap-2.5">
                        <FamilyDot color={familyColor(c.modelFamily, families)} />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{c.modelDisplayName}</p>
                          <p className="truncate text-[11.5px] text-subtle-foreground">
                            {c.modelFamily} · <span className="num">{c.model}</span>
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <ThinkingPill level={c.thinkingLevel} />
                    </TableCell>
                    <TableCell>
                      <RunnerBadge runner={c.runner} />
                    </TableCell>
                    <TableCell>
                      <ParetoBadges cost={c.paretoCostOptimal} time={c.paretoTimeOptimal} compact />
                    </TableCell>
                    <TableCell>
                      <ScoreBar value={c.avgComposite} />
                    </TableCell>
                    {PILLARS.map((p) => (
                      <TableCell key={p.key} className="num text-right text-muted-foreground">
                        {fmtScore(c[p.key])}
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      <SignedValue value={c.avgReturnPct}>{fmtPct(c.avgReturnPct)}</SignedValue>
                    </TableCell>
                    <TableCell className="text-right">
                      <SignedValue value={c.avgExcessReturnPct} className="font-medium">
                        {fmtPct(c.avgExcessReturnPct)}
                      </SignedValue>
                    </TableCell>
                    <TableCell className="num text-right text-loss">
                      {c.avgMaxDrawdownPct !== 0 ? "-" : ""}
                      {fmtPctPlain(Math.abs(c.avgMaxDrawdownPct), 2)}
                    </TableCell>
                    <TableCell className="num text-right">{fmtCost(c.avgCostUsd)}</TableCell>
                    <TableCell className="num text-right">{fmtSec(c.avgDurationSec)}</TableCell>
                    <TableCell className="pr-4 text-right sm:pr-5">
                      <Button asChild variant="ghost" size="sm" className="text-primary">
                        <Link
                          href={`/replay?left=${encodeURIComponent(c.runIds[0] ?? "")}`}
                          aria-label={`Replay ${c.modelDisplayName} ${c.thinkingLevel}`}
                        >
                          Replay
                          <ArrowUpRight data-icon="inline-end" />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-[12px] text-subtle-foreground">
        Rank follows composite score within the active filters. Click a column to sort. Max DD and returns
        are averaged across the contender&apos;s completed scenarios.
      </p>

      {/* Pillar breakdown */}
      {data && rows.length > 0 ? (
        <Card className="mt-6 shadow-[var(--shadow-card)]">
          <CardHeader>
            <CardTitle>Where the composite comes from</CardTitle>
            <CardDescription>
              Weighted pillar contributions for the top {Math.min(10, rows.length)} contenders in view. Bar
              length equals the composite score.
            </CardDescription>
            <CardAction>
              <span className="eyebrow">Points of 100</span>
            </CardAction>
          </CardHeader>
          <CardContent>
            <PillarBreakdownChart contenders={rows} />
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}

function SortableHead({
  label,
  active,
  desc,
  onClick,
  right,
  hint,
}: {
  label: React.ReactNode;
  active: boolean;
  desc: boolean;
  onClick: () => void;
  right?: boolean;
  hint?: string;
}) {
  const Icon = active ? (desc ? ArrowDown : ArrowUp) : ArrowUpDown;
  const button = (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "eyebrow inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "text-foreground",
        right && "flex-row-reverse"
      )}
    >
      {label}
      <Icon aria-hidden className={cn("size-3", !active && "opacity-40")} />
    </button>
  );
  return (
    <TableHead
      aria-sort={active ? (desc ? "descending" : "ascending") : "none"}
      className={cn(right && "text-right")}
    >
      {hint ? (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
      ) : (
        button
      )}
    </TableHead>
  );
}

function Kpi({
  label,
  loading,
  note,
  tone,
  children,
}: {
  label: string;
  loading?: boolean;
  note: string;
  tone?: "frontier";
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-4 py-5 sm:px-6">
      <dt className="eyebrow">{label}</dt>
      {loading ? (
        <dd>
          <Skeleton className="mt-1 h-8 w-20" />
        </dd>
      ) : (
        <dd className="flex flex-col gap-1">
          <span
            className={cn(
              "num text-[30px] font-semibold leading-none tracking-[-0.03em]",
              tone === "frontier" && "text-frontier"
            )}
          >
            {children}
          </span>
          <span className="truncate text-[12.5px] text-muted-foreground">{note}</span>
        </dd>
      )}
    </div>
  );
}
