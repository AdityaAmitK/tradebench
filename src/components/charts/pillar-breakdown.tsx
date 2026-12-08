"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import type { ContenderSummary } from "@/engine/types";
import { PILLARS } from "@/lib/bench";
import { fmtScore } from "@/lib/format";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";

const config = {
  alpha: { label: "Alpha · 50%", color: "var(--chart-1)" },
  risk: { label: "Risk · 25%", color: "var(--chart-3)" },
  discipline: { label: "Discipline · 15%", color: "var(--chart-4)" },
  efficiency: { label: "Efficiency · 10%", color: "var(--frontier)" },
} satisfies ChartConfig;

const KEY_MAP = {
  avgAlpha: "alpha",
  avgRisk: "risk",
  avgDiscipline: "discipline",
  avgEfficiency: "efficiency",
} as const;

/**
 * Weighted contribution of each pillar to the composite, so the stacked bar
 * length equals the composite score.
 */
export function PillarBreakdownChart({
  contenders,
  limit = 10,
}: {
  contenders: ContenderSummary[];
  limit?: number;
}) {
  const data = useMemo(
    () =>
      [...contenders]
        .sort((a, b) => b.avgComposite - a.avgComposite)
        .slice(0, limit)
        .map((c) => {
          const row: Record<string, number | string> = {
            name: `${c.modelDisplayName} · ${c.thinkingLevel}`,
            composite: c.avgComposite,
          };
          for (const p of PILLARS) row[KEY_MAP[p.key]] = Number((c[p.key] * p.weight).toFixed(2));
          return row;
        }),
    [contenders, limit]
  );

  return (
    <ChartContainer
      config={config}
      className="aspect-auto w-full"
      style={{ height: Math.max(220, data.length * 34 + 64) }}
    >
      <BarChart data={data} layout="vertical" margin={{ left: 4, right: 16, top: 4, bottom: 4 }} barSize={16}>
        <CartesianGrid horizontal={false} strokeDasharray="2 4" />
        <XAxis
          type="number"
          domain={[0, 100]}
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          className="num"
        />
        <YAxis
          type="category"
          dataKey="name"
          width={135}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tick={{ fontSize: 11 }}
          tickFormatter={(name: string) => name.length > 20 ? `${name.slice(0, 19)}…` : name}
        />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.6 }}
          content={
            <ChartTooltipContent
              indicator="dot"
              formatter={(value, name, item) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="size-2 rounded-[2px]" style={{ background: item.color }} />
                    {config[name as keyof typeof config]?.label ?? name}
                  </span>
                  <span className="num font-medium text-foreground">{fmtScore(Number(value), 2)}</span>
                </div>
              )}
              labelFormatter={(label, payload) => {
                const composite = payload?.[0]?.payload?.composite as number | undefined;
                return (
                  <span className="flex items-center justify-between gap-4">
                    <span>{String(label)}</span>
                    <span className="num">{fmtScore(composite)}</span>
                  </span>
                );
              }}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="alpha" stackId="s" fill="var(--color-alpha)" radius={[3, 0, 0, 3]} />
        <Bar dataKey="risk" stackId="s" fill="var(--color-risk)" />
        <Bar dataKey="discipline" stackId="s" fill="var(--color-discipline)" />
        <Bar dataKey="efficiency" stackId="s" fill="var(--color-efficiency)" radius={[0, 3, 3, 0]} />
      </BarChart>
    </ChartContainer>
  );
}
