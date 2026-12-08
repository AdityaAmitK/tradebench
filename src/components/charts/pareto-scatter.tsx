"use client";

import { useMemo } from "react";
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
  type TooltipProps,
} from "recharts";
import type { ContenderSummary } from "@/engine/types";
import { familyColor, thinkingColor, thinkingRank, RUNNER_LABEL } from "@/lib/bench";
import { fmtCost, fmtScore, fmtSec } from "@/lib/format";
import { ThinkingLadder } from "@/components/bench/tokens";

export type ParetoAxis = "cost" | "time";

interface Point {
  x: number;
  y: number;
  c: ContenderSummary;
  onFrontier: boolean;
}

function xOf(c: ContenderSummary, axis: ParetoAxis) {
  return axis === "cost" ? c.avgCostUsd : c.avgDurationSec;
}

/** Non-dominated set: lower x and higher score are both better. */
export function computeFrontier(list: ContenderSummary[], axis: ParetoAxis): Set<string> {
  const sorted = [...list].sort(
    (a, b) => xOf(a, axis) - xOf(b, axis) || b.avgComposite - a.avgComposite
  );
  const keys = new Set<string>();
  let best = -Infinity;
  for (const c of sorted) {
    if (c.avgComposite > best) {
      keys.add(`${c.contenderKey}__${c.runner}`);
      best = c.avgComposite;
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
  const { trajectories, frontier, useLog } = useMemo(() => {
    const frontierKeys = computeFrontier(contenders, axis);
    const toPoint = (c: ContenderSummary): Point => ({
      x: xOf(c, axis),
      y: c.avgComposite,
      c,
      onFrontier: frontierKeys.has(`${c.contenderKey}__${c.runner}`),
    });
    const byModel = new Map<string, ContenderSummary[]>();
    for (const c of contenders) {
      const k = `${c.model}__${c.runner}`;
      byModel.set(k, [...(byModel.get(k) ?? []), c]);
    }
    const traj = Array.from(byModel.entries()).map(([key, list]) => ({
      key,
      family: list[0].modelFamily,
      name: list[0].modelDisplayName,
      points: [...list]
        .sort((a, b) => thinkingRank(a.thinkingLevel) - thinkingRank(b.thinkingLevel))
        .map(toPoint),
    }));
    const front = contenders
      .filter((c) => frontierKeys.has(`${c.contenderKey}__${c.runner}`))
      .map(toPoint)
      .sort((a, b) => a.x - b.x);
    return {
      trajectories: traj,
      frontier: front,
      useLog: contenders.length > 1 && contenders.every((c) => xOf(c, axis) > 0),
    };
  }, [contenders, axis]);

  const fmtX = axis === "cost" ? fmtCost : fmtSec;

  return (
    <div className="h-[340px] w-full sm:h-[380px]">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 12, right: 16, bottom: 28, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" />
          <XAxis
            type="number"
            dataKey="x"
            scale={useLog ? "log" : "linear"}
            domain={useLog ? ["auto", "auto"] : [0, "auto"]}
            tickFormatter={(v: number) => fmtX(v)}
            tick={{ fontSize: 11, fill: "var(--subtle-foreground)", fontFamily: "var(--font-mono)" }}
            stroke="var(--border-strong)"
            tickLine={false}
            allowDataOverflow={false}
            label={{
              value: `${axis === "cost" ? "Avg cost per episode" : "Avg wall-clock per episode"}${useLog ? " (log)" : ""}`,
              position: "insideBottom",
              offset: -18,
              fontSize: 11,
              fill: "var(--muted-foreground)",
            }}
          />
          <YAxis
            type="number"
            dataKey="y"
            domain={[(min: number) => Math.max(0, Math.floor(min - 4)), (max: number) => Math.min(100, Math.ceil(max + 4))]}
            tick={{ fontSize: 11, fill: "var(--subtle-foreground)", fontFamily: "var(--font-mono)" }}
            stroke="var(--border-strong)"
            tickLine={false}
            width={44}
          />
          <ZAxis range={[60, 60]} />
          <Tooltip
            cursor={{ stroke: "var(--border-strong)", strokeDasharray: "3 3" }}
            content={<PointTooltip axis={axis} />}
            isAnimationActive={false}
          />

          {/* Frontier: dashed amber staircase with halo rings behind leaders */}
          <Scatter
            name="Pareto frontier"
            data={frontier}
            line={{ stroke: "var(--frontier)", strokeWidth: 1.5, strokeDasharray: "5 4" }}
            lineType="joint"
            isAnimationActive={false}
            shape={(props: { cx?: number; cy?: number }) => (
              <circle
                cx={props.cx}
                cy={props.cy}
                r={10}
                fill="var(--frontier-soft)"
                stroke="var(--frontier)"
                strokeWidth={1.25}
              />
            )}
          />

          {/* One trajectory per model: low -> medium -> high */}
          {trajectories.map((t) => {
            const color = familyColor(t.family, families);
            return (
              <Scatter
                key={t.key}
                name={t.name}
                data={t.points}
                line={{ stroke: color, strokeWidth: 1.5, strokeOpacity: 0.7 }}
                lineType="joint"
                isAnimationActive={false}
                shape={(props: { cx?: number; cy?: number; payload?: Point }) => {
                  const lvl = props.payload?.c.thinkingLevel ?? "medium";
                  return (
                    <circle
                      cx={props.cx}
                      cy={props.cy}
                      r={4 + thinkingRank(lvl) * 0.9}
                      fill={thinkingColor(lvl)}
                      stroke={color}
                      strokeWidth={2}
                    />
                  );
                }}
              />
            );
          })}
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

function PointTooltip({
  active,
  payload,
  axis,
}: TooltipProps<number, string> & { axis: ParetoAxis }) {
  if (!active || !payload?.length) return null;
  const p = payload[0]?.payload as Point | undefined;
  if (!p) return null;
  const c = p.c;
  return (
    <div className="min-w-[220px] rounded-lg border border-border bg-surface px-3 py-2.5 text-[12px] shadow-lg">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold text-foreground">{c.modelDisplayName}</p>
        <span className="inline-flex items-center gap-1 capitalize text-muted-foreground">
          <ThinkingLadder level={c.thinkingLevel} />
          {c.thinkingLevel}
        </span>
      </div>
      <p className="mt-0.5 text-subtle-foreground">
        {c.modelFamily} · {RUNNER_LABEL[c.runner]}
      </p>
      <dl className="num mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5">
        <dt className="font-sans text-muted-foreground">Composite</dt>
        <dd className="text-right font-semibold">{fmtScore(c.avgComposite)}</dd>
        <dt className="font-sans text-muted-foreground">Avg cost</dt>
        <dd className="text-right">{fmtCost(c.avgCostUsd)}</dd>
        <dt className="font-sans text-muted-foreground">Avg time</dt>
        <dd className="text-right">{fmtSec(c.avgDurationSec)}</dd>
      </dl>
      {p.onFrontier ? (
        <p className="mt-2 rounded bg-frontier-soft px-1.5 py-0.5 text-[11px] font-medium text-frontier">
          On the {axis} Pareto frontier
        </p>
      ) : null}
    </div>
  );
}
