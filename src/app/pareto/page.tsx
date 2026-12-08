"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { ThinkingLiftPoint } from "@/engine/types";
import {
  familyColor,
  type LeaderboardResponse,
  type ScenariosResponse,
} from "@/lib/bench";
import {
  fmtSigned,
  fmtSignedCost,
  fmtSignedSec,
  fmtScore,
} from "@/lib/format";
import { useJson } from "@/lib/use-json";
import { cn } from "@/lib/utils";
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  PageHeader,
  SelectField,
  Skeleton,
} from "@/components/ui/primitives";
import { FamilyDot, SignedValue, ThinkingLegend, ThinkingPill } from "@/components/bench/tokens";
import { ParetoScatter } from "@/components/charts/pareto-scatter";

type Verdict = "positive" | "diminishing" | "regression";

const VERDICT: Record<Verdict, { label: string; tone: "gain" | "frontier" | "loss" }> = {
  positive: { label: "Pays off", tone: "gain" },
  diminishing: { label: "Diminishing", tone: "frontier" },
  regression: { label: "Regresses", tone: "loss" },
};

export default function ParetoPage() {
  const [scenarioId, setScenarioId] = useState("");
  const [hiddenFamilies, setHiddenFamilies] = useState<Set<string>>(new Set());

  const board = useJson<LeaderboardResponse>(
    `/api/leaderboard${scenarioId ? `?scenarioId=${encodeURIComponent(scenarioId)}` : ""}`
  );
  const scen = useJson<ScenariosResponse>("/api/scenarios");

  const data = board.data;
  const families = data?.facets.modelFamilies ?? [];

  const visible = useMemo(
    () => (data?.contenders ?? []).filter((c) => !hiddenFamilies.has(c.modelFamily)),
    [data, hiddenFamilies]
  );

  const liftGroups = useMemo(() => {
    const lifts = (data?.thinkingLift ?? []).filter((l) => !hiddenFamilies.has(l.modelFamily));
    const groups = new Map<string, (ThinkingLiftPoint & { verdict: Verdict })[]>();
    for (const l of lifts) {
      const key = `${l.model}__${l.runner}`;
      const list = groups.get(key) ?? [];
      const prev = list[list.length - 1];
      let verdict: Verdict = "positive";
      if (l.deltaScore <= 0) verdict = "regression";
      else if (prev && prev.deltaScore > 0 && l.deltaScore < prev.deltaScore) verdict = "diminishing";
      else if (l.liftPerDollar != null && l.liftPerDollar < 1 && l.deltaCostUsd > 0) verdict = "diminishing";
      list.push({ ...l, verdict });
      groups.set(key, list);
    }
    return Array.from(groups.values()).sort(
      (a, b) => Math.max(...b.map((x) => x.toScore)) - Math.max(...a.map((x) => x.toScore))
    );
  }, [data, hiddenFamilies]);

  const maxAbsDelta = useMemo(
    () => Math.max(1, ...liftGroups.flat().map((l) => Math.abs(l.deltaScore))),
    [liftGroups]
  );

  const toggleFamily = (f: string) =>
    setHiddenFamilies((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });

  return (
    <>
      <PageHeader
        eyebrow="Pareto & thinking lift"
        title="Does more thinking buy more alpha?"
        description="Each line walks one model up its effort ladder. Points on the amber staircase are not beaten on both score and spend by anything else in view."
      />

      <section aria-label="Filters" className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="eyebrow">Model families</span>
          <div className="flex flex-wrap gap-1.5">
            {families.length === 0 ? <Skeleton className="h-8 w-60" /> : null}
            {families.map((f) => (
              <Chip key={f} active={!hiddenFamilies.has(f)} onClick={() => toggleFamily(f)}>
                <FamilyDot color={familyColor(f, families)} />
                {f}
              </Chip>
            ))}
          </div>
        </div>
        <SelectField
          label="Scenario"
          value={scenarioId}
          onChange={(e) => setScenarioId(e.target.value)}
          className="w-full sm:w-64"
        >
          <option value="">All scenarios (average)</option>
          {(scen.data?.scenarios ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <div className="sm:ml-auto">
          <ThinkingLegend />
        </div>
      </section>

      {board.error ? (
        <Alert className="mt-4" title="Couldn't load contenders">
          {board.error}
        </Alert>
      ) : null}

      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        {(["cost", "time"] as const).map((axis) => (
          <Card key={axis}>
            <CardHeader
              title={axis === "cost" ? "Score vs cost" : "Score vs time"}
              description={
                axis === "cost"
                  ? "Composite score against average USD spend per episode."
                  : "Composite score against average wall-clock seconds per episode."
              }
              actions={
                <Badge tone="frontier">
                  <span aria-hidden className="inline-block h-0 w-3 border-t-[1.5px] border-dashed border-frontier" />
                  Frontier
                </Badge>
              }
            />
            <div className="px-2 pb-2 pt-3 sm:px-3">
              {!data ? (
                <Skeleton className="h-[340px] w-full sm:h-[380px]" />
              ) : visible.length === 0 ? (
                <EmptyState title="Nothing to plot" description="Turn on at least one model family." />
              ) : (
                <ParetoScatter contenders={visible} axis={axis} families={families} />
              )}
            </div>
          </Card>
        ))}
      </div>

      {/* Thinking lift matrix */}
      <Card className="mt-4 overflow-hidden">
        <CardHeader
          title="Thinking lift matrix"
          description="What each step up the effort ladder adds in score, and what it costs in dollars and seconds."
          actions={
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(VERDICT) as Verdict[]).map((v) => (
                <Badge key={v} tone={VERDICT[v].tone}>
                  {VERDICT[v].label}
                </Badge>
              ))}
            </div>
          }
        />
        {!data ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : liftGroups.length === 0 ? (
          <EmptyState
            title="No effort steps to compare"
            description="A model needs runs at two or more thinking levels in the current view."
          />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-left">
                  {[
                    ["Model", "left"],
                    ["Step", "left"],
                    ["Δ Score", "left"],
                    ["Δ Cost", "right"],
                    ["Δ Time", "right"],
                    ["Lift per $", "right"],
                    ["Lift per sec", "right"],
                    ["Verdict", "right"],
                  ].map(([h, align]) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn(
                        "whitespace-nowrap px-3 py-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-subtle-foreground first:pl-5 last:pr-5",
                        align === "right" && "text-right"
                      )}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {liftGroups.map((group) =>
                  group.map((l, i) => (
                    <tr
                      key={`${l.model}__${l.runner}__${l.fromLevel}`}
                      className={cn(
                        "hover:bg-surface-2",
                        i === group.length - 1 ? "border-b border-border" : "border-b border-border/50"
                      )}
                    >
                      <td className="py-2.5 pl-5 pr-3 align-top">
                        {i === 0 ? (
                          <div className="flex items-center gap-2">
                            <FamilyDot color={familyColor(l.modelFamily, families)} />
                            <div>
                              <p className="font-medium">{l.modelDisplayName}</p>
                              <p className="text-[11.5px] text-subtle-foreground">{l.modelFamily}</p>
                            </div>
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1.5">
                          <ThinkingPill level={l.fromLevel} />
                          <ArrowRight aria-hidden className="size-3.5 text-subtle-foreground" />
                          <ThinkingPill level={l.toLevel} />
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <DeltaBar value={l.deltaScore} max={maxAbsDelta} from={l.fromScore} to={l.toScore} />
                      </td>
                      <td className="num px-3 py-2.5 text-right">{fmtSignedCost(l.deltaCostUsd)}</td>
                      <td className="num px-3 py-2.5 text-right">{fmtSignedSec(l.deltaDurationSec)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <SignedValue value={l.liftPerDollar}>
                          {l.liftPerDollar == null ? "—" : `${fmtSigned(l.liftPerDollar, 1)} pts`}
                        </SignedValue>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <SignedValue value={l.liftPerSecond}>
                          {l.liftPerSecond == null ? "—" : `${fmtSigned(l.liftPerSecond, 3)} pts`}
                        </SignedValue>
                      </td>
                      <td className="py-2.5 pl-3 pr-5 text-right">
                        <Badge tone={VERDICT[l.verdict].tone}>{VERDICT[l.verdict].label}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-[12px] text-subtle-foreground">
        Diminishing marks a step whose score gain is smaller than the previous step&apos;s, or that buys
        less than one point per extra dollar. Costs and times are averages per episode.
      </p>
    </>
  );
}

function DeltaBar({
  value,
  max,
  from,
  to,
}: {
  value: number;
  max: number;
  from: number;
  to: number;
}) {
  const width = Math.min(50, (Math.abs(value) / max) * 50);
  return (
    <div className="flex items-center gap-3">
      <div className="relative h-2 w-28 rounded-full bg-surface-sunken" aria-hidden>
        <span className="absolute inset-y-0 left-1/2 w-px bg-border-strong" />
        <span
          className={cn("absolute inset-y-0 rounded-full", value >= 0 ? "bg-gain" : "bg-loss")}
          style={value >= 0 ? { left: "50%", width: `${width}%` } : { right: "50%", width: `${width}%` }}
        />
      </div>
      <SignedValue value={value} className="w-12 font-semibold">
        {fmtSigned(value, 1)}
      </SignedValue>
      <span className="num hidden text-[11.5px] text-subtle-foreground lg:inline">
        {fmtScore(from)} → {fmtScore(to)}
      </span>
    </div>
  );
}
