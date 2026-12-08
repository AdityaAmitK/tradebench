import { Clock3, Coins } from "lucide-react";
import type { RunnerKind, ThinkingLevel } from "@/engine/types";
import { RUNNER_LABEL, THINKING_LEVELS, thinkingColor, thinkingRank } from "@/lib/bench";
import { fmtScore, signTone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";

/**
 * The thinking ladder: four ascending rungs, lit up to the contender's effort
 * level. It is the one visual signature reused on every screen, so effort reads
 * as an ordinal quantity rather than a category.
 */
export function ThinkingLadder({
  level,
  className,
}: {
  level: ThinkingLevel;
  className?: string;
}) {
  const rank = thinkingRank(level);
  return (
    <svg
      viewBox="0 0 17 12"
      aria-hidden
      className={cn("h-3 w-[17px] shrink-0", className)}
    >
      {[1, 2, 3, 4].map((r) => (
        <rect
          key={r}
          x={(r - 1) * 4.5}
          y={12 - r * 3}
          width={3}
          height={r * 3}
          rx={0.75}
          fill={r <= rank ? thinkingColor(level) : "var(--border-strong)"}
        />
      ))}
    </svg>
  );
}

export function ThinkingPill({
  level,
  className,
}: {
  level: ThinkingLevel;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-md border border-border bg-surface-2 px-1.5 text-[12px] font-medium capitalize text-foreground",
        className
      )}
      title={`Thinking effort: ${level}`}
    >
      <ThinkingLadder level={level} />
      {level}
    </span>
  );
}

export function ThinkingLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
      {THINKING_LEVELS.map((l) => (
        <span key={l} className="inline-flex items-center gap-1.5 capitalize">
          <ThinkingLadder level={l} />
          {l}
        </span>
      ))}
    </div>
  );
}

export function RunnerBadge({ runner }: { runner: RunnerKind }) {
  return (
    <Badge tone={runner === "baseline" ? "neutral" : "outline"} className="num tracking-normal">
      {RUNNER_LABEL[runner] ?? runner}
    </Badge>
  );
}

export function ParetoBadges({
  cost,
  time,
  compact,
}: {
  cost: boolean;
  time: boolean;
  compact?: boolean;
}) {
  if (!cost && !time) return <span className="text-[12px] text-subtle-foreground">—</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {cost ? (
        <Badge tone="frontier" title="On the score-vs-cost Pareto frontier">
          <Coins aria-hidden />
          {compact ? "Cost" : "Cost Pareto"}
        </Badge>
      ) : null}
      {time ? (
        <Badge tone="frontier" title="On the score-vs-time Pareto frontier">
          <Clock3 aria-hidden />
          {compact ? "Time" : "Time Pareto"}
        </Badge>
      ) : null}
    </span>
  );
}

export function FamilyDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      style={{ background: color }}
    />
  );
}

/** Composite 0-100 score with a hairline bar. */
export function ScoreBar({ value, className }: { value: number; className?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="num w-10 text-right text-[15px] font-semibold">{fmtScore(value)}</span>
      <div className="relative h-1.5 w-20 overflow-hidden rounded-full bg-surface-sunken">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-primary"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function SignedValue({
  value,
  children,
  className,
}: {
  value: number | null | undefined;
  children: React.ReactNode;
  className?: string;
}) {
  const tone = signTone(value);
  return (
    <span
      className={cn(
        "num",
        tone === "gain" && "text-gain",
        tone === "loss" && "text-loss",
        tone === "flat" && "text-muted-foreground",
        className
      )}
    >
      {children}
    </span>
  );
}
