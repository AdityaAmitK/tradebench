"use client";

import { useMemo } from "react";
import { CartesianGrid, Cell, Scatter, ScatterChart, XAxis, YAxis, ZAxis } from "recharts";
import type { ContenderSummary } from "@/engine/types";
import { RUNNER_LABEL, familyColor, thinkingColor, thinkingRank } from "@/lib/bench";
import { fmtCost, fmtScore, fmtSec } from "@/lib/format";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ThinkingLadder } from "@/components/bench/tokens";

export type ParetoAxis = "cost" | "time";

interface Point {
  x: number;
  y: number;
  c: ContenderSummary;
  onFrontier: boolean;
  effort: number;
}

function xOf(c: ContenderSummary, axis: ParetoAxis) {
  return axis === "cost" ? c.avgCostUsd : c.avgDurationSec;
}

const keyOf = (c: ContenderSummary) => `${c.contenderKey}__${c.runner}`;

/** Non-dominated set: lower x and higher score are both better. */
export function computeFrontier(list: ContenderSummary[], axis: ParetoAxis): Set<string> {
  const sorted = [...list].sort((a, b) => xOf(a, axis) - xOf(b, axis) || b.avgComposite - a.avgComposite);
  const keys = new Set<string>();
  let best = -Infinity;
  let bestX = -Infinity;
  for (const c of sorted) {
    const x = xOf(c, axis);
    if (c.avgComposite > best || (c.avgComposite === best && x === bestX)) {
      keys.add(keyOf(c));
      best = c.avgComposite;
      bestX = x;
    }
  }
  return keys;
}

export function ParetoScatter({
  contenders,
  axis,
  families,
}: {
  contenders: ContenderSummary[];
  axis: ParetoAxis;
  families: string[];
}) {
  const { trajectories, frontier, useLog, config } = useMemo(() => {
    const frontierKeys = computeFrontier(contenders, axis);
    const toPoint = (c: ContenderSummary): Point => ({
      x: xOf(c, axis),
      y: c.avgComposite,
      c,
      onFrontier: frontierKeys.has(keyOf(c)),
      effort: thinkingRank(c.thinkingLevel),
    });
    const byModel = new Map<string, ContenderSummary[]>();
    for (const c of contenders) {
      const k = `${c.model}__${c.runner}`;
      byModel.set(k, [...(byModel.get(k) ?? []), c]);
    }
    const traj = Array.from(byModel.entries()).map(([key, list], i) => ({
      key,
      id: `m${i}`,
      family: list[0].modelFamily,
      name: list[0].modelDisplayName,
      points: [...list]
        .sort((a, b) => thinkingRank(a.thinkingLevel) - thinkingRank(b.thinkingLevel))
        .map(toPoint),
    }));
    const front = contenders
      .filter((c) => frontierKeys.has(keyOf(c)))
      .map(toPoint)
      .sort((a, b) => a.x - b.x);
    const cfg: ChartConfig = {
      frontier: { label: "Pareto frontier", color: "var(--frontier)" },
      x: { label: axis === "cost" ? "Avg cost" : "Avg time" },
      y: { label: "Composite" },
    };
    for (const t of traj) cfg[t.id] = { label: t.name, color: familyColor(t.family, families) };
    const xValues = contenders.map((c) => xOf(c, axis));
    return {
      trajectories: traj,
      frontier: front,
      useLog: xValues.every((x) => x > 0) && new Set(xValues).size > 1,
      config: cfg,
    };
  }, [contenders, axis, families]);

  const fmtX = axis === "cost" ? fmtCost : fmtSec;

  return (
    <ChartContainer config={config} className="aspect-auto h-[340px] w-full sm:h-[400px]">
      <ScatterChart margin={{ top: 16, right: 20, bottom: 28, left: 4 }}>
        <CartesianGrid strokeDasharray="2 4" />
        <XAxis
          type="number"
          dataKey="x"
          name={axis === "cost" ? "Avg cost" : "Avg time"}
          scale={useLog ? "log" : "linear"}
          domain={useLog ? ["auto", "auto"] : [0, "auto"]}
          tickFormatter={(v: number) => fmtX(v)}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          className="num"
          label={{
            value: `${axis === "cost" ? "Avg cost per episode" : "Avg wall-clock per episode"}${useLog ? " · log scale" : ""}`,
            position: "insideBottom",
            offset: -18,
            fontSize: 11,
            fill: "var(--muted-foreground)",
          }}
        />
        <YAxis
          type="number"
          dataKey="y"
          name="Composite"
          domain={[
            (min: number) => Math.max(0, Math.floor(min - 4)),
            (max: number) => Math.min(100, Math.ceil(max + 4)),
          ]}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          width={40}
          className="num"
        />
        <ZAxis dataKey="effort" domain={[0, 4]} range={[44, 112]} />
        <ChartTooltip
          cursor={{ stroke: "var(--input)", strokeDasharray: "3 3" }}
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              className="min-w-[230px]"
              hideIndicator
              labelFormatter={(_, payload) => {
                const p = payload?.[0]?.payload as Point | undefined;
                if (!p) return null;
                return (
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold text-foreground">{p.c.modelDisplayName}</span>
                      <span className="inline-flex items-center gap-1 font-normal capitalize text-muted-foreground">
                        <ThinkingLadder level={p.c.thinkingLevel} />
                        {p.c.thinkingLevel}
                      </span>
                    </div>
                    <span className="font-normal text-subtle-foreground">
                      {p.c.modelFamily} · {RUNNER_LABEL[p.c.runner]}
                    </span>
                    {p.onFrontier ? (
                      <span className="mt-1 w-fit rounded-sm bg-frontier-soft px-1.5 py-0.5 text-[11px] font-medium text-frontier">
                        On the {axis} Pareto frontier
                      </span>
                    ) : null}
                  </div>
                );
              }}
              formatter={(_value, _name, item, index) => {
                if (index !== 0) return null;
                const { c } = item.payload as Point;
                return (
                  <dl className="grid w-full grid-cols-[1fr_auto] gap-x-5 gap-y-1">
                    <dt className="text-muted-foreground">Composite</dt><dd className="num text-right">{fmtScore(c.avgComposite)}</dd>
                    <dt className="text-muted-foreground">Avg cost</dt><dd className="num text-right">{fmtCost(c.avgCostUsd)}</dd>
                    <dt className="text-muted-foreground">Avg time</dt><dd className="num text-right">{fmtSec(c.avgDurationSec)}</dd>
                  </dl>
                );
              }}
            />
          }
        />

        <Scatter
          name="frontier"
          data={frontier}
          fill="var(--frontier-soft)"
          stroke="var(--color-frontier)"
          strokeWidth={2}
          line={{ stroke: "var(--color-frontier)", strokeWidth: 2, strokeDasharray: "5 4" }}
          lineType="joint"
          isAnimationActive={false}
        />

        {trajectories.map((t) => (
          <Scatter
            key={t.key}
            name={t.id}
            data={t.points}
            line={{ stroke: `var(--color-${t.id})`, strokeWidth: 1.75, strokeOpacity: 0.8 }}
            lineType="joint"
            isAnimationActive={false}
          >
            {t.points.map((point) => (
              <Cell
                key={keyOf(point.c)}
                fill={thinkingColor(point.c.thinkingLevel)}
                stroke={point.onFrontier ? "var(--color-frontier)" : `var(--color-${t.id})`}
                strokeWidth={point.onFrontier ? 2.5 : 1.5}
              />
            ))}
          </Scatter>
        ))}
      </ScatterChart>
    </ChartContainer>
  );
}
