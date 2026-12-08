"use client";

import { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { ThinkingLiftPoint } from "@/engine/types";
import {
  familyColor,
  RUNNER_LABEL,
  thinkingRank,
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
import { BenchAlert, BenchSelect, SectionHeading } from "@/components/bench/section";
import { PageHeader } from "@/components/bench/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { LiftBarsChart } from "@/components/charts/lift-bars";
import { EmptyBlock, FamilyDot, SignedValue, ThinkingLegend, ThinkingPill } from "@/components/bench/tokens";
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
  const [liftModel, setLiftModel] = useState("");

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
    const lifts = (data?.thinkingLift ?? [])
      .filter((l) => !hiddenFamilies.has(l.modelFamily))
      .sort((a, b) => thinkingRank(a.fromLevel) - thinkingRank(b.fromLevel));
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

  const liftModels = liftGroups.map(([l]) => ({
    value: `${l.model}__${l.runner}`,
    label: `${l.modelDisplayName} · ${RUNNER_LABEL[l.runner]}`,
  }));
  const liftIndex = Math.max(0, liftModels.findIndex((m) => m.value === liftModel));

  return (
    <>
      <PageHeader
        eyebrow="Efficiency analysis"
        title="Pareto & thinking lift"
        description="Compare score, cost and runtime across thinking levels. The dashed amber line connects Pareto-optimal configurations for each metric."
      />

      <section aria-label="Filters" className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="eyebrow">Model families</span>
          {board.loading && families.length === 0 ? <Skeleton className="h-8 w-60" /> : (
            <ToggleGroup
              type="multiple"
              variant="outline"
              aria-label="Model families"
              value={families.filter((f) => !hiddenFamilies.has(f))}
              onValueChange={(shown) => setHiddenFamilies(new Set(families.filter((f) => !shown.includes(f))))}
              className="flex-wrap"
            >
              {families.map((f) => (
                <ToggleGroupItem key={f} value={f}>
                  <FamilyDot color={familyColor(f, families)} />
                  {f}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
        </div>
        <BenchSelect
          label="Scenario"
          value={scenarioId || "all"}
          onChange={(id) => setScenarioId(id === "all" ? "" : id)}
          className="w-full sm:w-64"
          options={[
            { value: "all", label: "All scenarios (average)" },
            ...(scen.data?.scenarios ?? []).map((s) => ({ value: s.id, label: s.name })),
          ]}
        />
        <div className="sm:ml-auto">
          <ThinkingLegend />
        </div>
      </section>

      {board.error ? (
        <BenchAlert className="mt-4" title="Couldn't load contenders">
          {board.error}
        </BenchAlert>
      ) : null}

      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        {(["cost", "time"] as const).map((axis) => (
          <Card key={axis}>
            <SectionHeading
              title={axis === "cost" ? "Score vs cost" : "Score vs time"}
              description={
                axis === "cost"
                  ? "Composite score against average USD spend per episode."
                  : "Composite score against average wall-clock seconds per episode."
              }
              actions={
                <Badge variant="frontier">
                  <span aria-hidden className="inline-block h-0 w-3 border-t-[1.5px] border-dashed border-frontier" />
                  Frontier
                </Badge>
              }
            />
            <div className="px-2 pb-2 pt-3 sm:px-3">
              {!data ? (
                <Skeleton className="h-[340px] w-full sm:h-[380px]" />
              ) : visible.length === 0 ? (
                <EmptyBlock title="Nothing to plot" description="Turn on at least one model family." />
              ) : (
                <ParetoScatter contenders={visible} axis={axis} families={families} />
              )}
            </div>
          </Card>
        ))}
      </div>

      {liftGroups.length > 0 && (
        <Card className="mt-4">
          <SectionHeading
            title="Score gain by effort step"
            description="Each bar compares two recorded thinking levels for the selected model."
            actions={<BenchSelect label="Model" value={liftModels[liftIndex].value} onChange={setLiftModel} options={liftModels} className="w-64 max-w-full" />}
          />
          <CardContent><LiftBarsChart groups={[liftGroups[liftIndex]]} /></CardContent>
        </Card>
      )}

      {/* Thinking lift matrix */}
      <Card className="mt-4 overflow-hidden">
        <SectionHeading
          title="Thinking lift matrix"
          description="What each step up the effort ladder adds in score, and what it costs in dollars and seconds."
          actions={
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(VERDICT) as Verdict[]).map((v) => (
                <Badge key={v} variant={VERDICT[v].tone}>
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
          <EmptyBlock
            title="No effort steps to compare"
            description="A model needs runs at two or more thinking levels in the current view."
          />
        ) : (
          <Table className="w-full min-w-[960px] border-collapse text-[13px]">
              <TableHeader>
                <TableRow className="border-b border-border bg-muted text-left">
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
                    <TableHead
                      key={h}
                      scope="col"
                      className={cn(
                        "whitespace-nowrap px-3 py-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.07em] text-subtle-foreground first:pl-5 last:pr-5",
                        align === "right" && "text-right"
                      )}
                    >
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {liftGroups.map((group) =>
                  group.map((l, i) => (
                    <TableRow
                      key={`${l.model}__${l.runner}__${l.fromLevel}`}
                      className={cn(
                        "hover:bg-muted",
                        i === group.length - 1 ? "border-b border-border" : "border-b border-border/50"
                      )}
                    >
                      <TableCell className="py-2.5 pl-5 pr-3 align-top">
                        {i === 0 ? (
                          <div className="flex items-center gap-2">
                            <FamilyDot color={familyColor(l.modelFamily, families)} />
                            <div>
                              <p className="font-medium">{l.modelDisplayName}</p>
                              <p className="text-[11.5px] text-subtle-foreground">{l.modelFamily}</p>
                            </div>
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-3 py-2.5">
                        <span className="inline-flex items-center gap-1.5">
                          <ThinkingPill level={l.fromLevel} />
                          <ArrowRight aria-hidden className="size-3.5 text-subtle-foreground" />
                          <ThinkingPill level={l.toLevel} />
                        </span>
                      </TableCell>
                      <TableCell className="px-3 py-2.5">
                        <div className="flex items-center gap-3">
                          <SignedValue value={l.deltaScore} className="w-12 font-semibold">{fmtSigned(l.deltaScore, 1)}</SignedValue>
                          <span className="num text-xs text-muted-foreground">{fmtScore(l.fromScore)} → {fmtScore(l.toScore)}</span>
                        </div>
                      </TableCell>
                      <TableCell className="num px-3 py-2.5 text-right">{fmtSignedCost(l.deltaCostUsd)}</TableCell>
                      <TableCell className="num px-3 py-2.5 text-right">{fmtSignedSec(l.deltaDurationSec)}</TableCell>
                      <TableCell className="px-3 py-2.5 text-right">
                        <SignedValue value={l.liftPerDollar}>
                          {l.liftPerDollar == null ? "—" : `${fmtSigned(l.liftPerDollar, 1)} pts`}
                        </SignedValue>
                      </TableCell>
                      <TableCell className="px-3 py-2.5 text-right">
                        <SignedValue value={l.liftPerSecond}>
                          {l.liftPerSecond == null ? "—" : `${fmtSigned(l.liftPerSecond, 3)} pts`}
                        </SignedValue>
                      </TableCell>
                      <TableCell className="py-2.5 pl-3 pr-5 text-right">
                        <Badge variant={VERDICT[l.verdict].tone}>{VERDICT[l.verdict].label}</Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-[12px] text-subtle-foreground">
        Diminishing marks a step whose score gain is smaller than the previous step&apos;s, or that buys
        less than one point per extra dollar. Costs and times are averages per episode.
      </p>
    </>
  );
}
