"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { fmtPct } from "@/lib/format";

export interface EquityRow {
  turn: number;
  label: string;
  left?: number;
  right?: number;
  bench?: number;
}

const SERIES = [
  { key: "left", label: "Left", color: "var(--left)" },
  { key: "right", label: "Right", color: "var(--right)" },
  { key: "bench", label: "Buy & hold", color: "var(--bench)" },
] as const;

export function EquityChart({
  data,
  currentTurn,
  leftName,
  rightName,
  onSelectTurn,
}: {
  data: EquityRow[];
  currentTurn: number;
  leftName: string;
  rightName: string;
  onSelectTurn?: (turn: number) => void;
}) {
  const names: Record<string, string> = { left: leftName, right: rightName, bench: "Equal-weight buy & hold" };
  return (
    <div className="h-[220px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={data}
          margin={{ top: 10, right: 16, bottom: 4, left: 0 }}
          onClick={(s) => {
            const t = Number(s?.activeLabel);
            if (Number.isFinite(t) && t > 0) onSelectTurn?.(t);
          }}
        >
          <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
          <XAxis
            dataKey="turn"
            type="number"
            domain={["dataMin", "dataMax"]}
            allowDecimals={false}
            tickFormatter={(v: number) => (v === 0 ? "Start" : `T${v}`)}
            tick={{ fontSize: 10.5, fill: "var(--subtle-foreground)", fontFamily: "var(--font-mono)" }}
            stroke="var(--border-strong)"
            tickLine={false}
          />
          <YAxis
            tickFormatter={(v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`}
            tick={{ fontSize: 10.5, fill: "var(--subtle-foreground)", fontFamily: "var(--font-mono)" }}
            stroke="var(--border-strong)"
            tickLine={false}
            width={52}
          />
          <ReferenceLine y={0} stroke="var(--border-strong)" />
          <ReferenceLine x={currentTurn} stroke="var(--primary)" strokeWidth={1.5} strokeOpacity={0.6} />
          <Tooltip
            content={<EquityTooltip names={names} />}
            cursor={{ stroke: "var(--border-strong)", strokeDasharray: "3 3" }}
            isAnimationActive={false}
          />
          {SERIES.map((s) => (
            <Line
              key={s.key}
              dataKey={s.key}
              name={s.key}
              type="monotone"
              stroke={s.color}
              strokeWidth={s.key === "bench" ? 1.5 : 2.25}
              strokeDasharray={s.key === "bench" ? "4 4" : undefined}
              dot={false}
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function EquityTooltip({
  active,
  payload,
  label,
  names,
}: TooltipProps<number, string> & { names: Record<string, string> }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload as EquityRow | undefined;
  return (
    <div className="min-w-[200px] rounded-lg border border-border bg-surface px-3 py-2 text-[12px] shadow-lg">
      <p className="num font-semibold">
        {Number(label) === 0 ? "Start" : `Turn ${label}`}
        {row?.label ? <span className="ml-1.5 font-normal text-subtle-foreground">{row.label}</span> : null}
      </p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {payload.map((p) => {
          const s = SERIES.find((x) => x.key === p.dataKey);
          if (!s || p.value == null) return null;
          return (
            <li key={s.key} className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="truncate">{names[s.key]}</span>
              </span>
              <span className="num">{fmtPct(Number(p.value))}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
