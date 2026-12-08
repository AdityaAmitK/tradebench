"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import type { ThinkingLiftPoint } from "@/engine/types";
import { fmtScore, fmtSigned, fmtSignedCost, fmtSignedSec } from "@/lib/format";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

const config = {
  delta: { label: "Δ score" },
} satisfies ChartConfig;

const SHORT: Record<string, string> = { none: "none", low: "low", medium: "med", high: "high", max: "max" };

interface Row {
  id: string;
  model: string;
  step: string;
  delta: number;
  lift: ThinkingLiftPoint;
}

/** Score gained (or lost) by each step up a model's effort ladder. */
export function LiftBarsChart({ groups }: { groups: ThinkingLiftPoint[][] }) {
  const data = useMemo<Row[]>(
    () =>
      groups.flatMap((g) =>
        g.map((l) => ({
          id: `${l.model}__${l.runner}__${l.fromLevel}`,
          model: l.modelDisplayName,
          step: `${SHORT[l.fromLevel]}→${SHORT[l.toLevel]}`,
          delta: l.deltaScore,
          lift: l,
        }))
      ),
    [groups]
  );

  return (
    <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
      <BarChart data={data} margin={{ top: 12, right: 8, bottom: 6, left: 0 }} barCategoryGap="22%">
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis
          dataKey="step"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          className="num"
        />
        <YAxis tickLine={false} axisLine={false} width={36} tickMargin={4} className="num" />
        <ReferenceLine y={0} stroke="var(--input)" />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.6 }}
          content={
            <ChartTooltipContent
              hideIndicator
              className="min-w-[210px]"
              labelFormatter={(_, payload) => {
                const r = payload?.[0]?.payload as Row | undefined;
                return r ? (
                  <span>
                    {r.model} <span className="num font-normal text-muted-foreground">{r.step}</span>
                  </span>
                ) : null;
              }}
              formatter={(_v, _n, item) => {
                const l = (item.payload as Row).lift;
                return (
                  <dl className="num grid w-full grid-cols-[1fr_auto] gap-x-4 gap-y-0.5">
                    <dt className="font-sans text-muted-foreground">Score</dt>
                    <dd className="text-right">
                      {fmtScore(l.fromScore)} → {fmtScore(l.toScore)}
                    </dd>
                    <dt className="font-sans text-muted-foreground">Δ score</dt>
                    <dd className={l.deltaScore >= 0 ? "text-right text-gain" : "text-right text-loss"}>
                      {fmtSigned(l.deltaScore, 1)}
                    </dd>
                    <dt className="font-sans text-muted-foreground">Δ cost</dt>
                    <dd className="text-right">{fmtSignedCost(l.deltaCostUsd)}</dd>
                    <dt className="font-sans text-muted-foreground">Δ time</dt>
                    <dd className="text-right">{fmtSignedSec(l.deltaDurationSec)}</dd>
                  </dl>
                );
              }}
            />
          }
        />
        <Bar dataKey="delta" radius={3} isAnimationActive={false}>
          {data.map((r) => (
            <Cell key={r.id} fill={r.delta >= 0 ? "var(--gain)" : "var(--loss)"} />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
