import { AlertCircle, Clock3, Coins, Inbox } from "lucide-react";
import type { RunnerKind, ThinkingLevel } from "@/engine/types";
import { RUNNER_LABEL, THINKING_LEVELS, thinkingColor, thinkingRank } from "@/lib/bench";
import { fmtScore, signTone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/**
 * The thinking ladder: four ascending rungs, lit up to the contender's effort
 * level. It is the one visual signature reused on every screen, so effort reads
 * as an ordinal quantity rather than a category.
 */
export function ThinkingLadder({ level, className }: { level: ThinkingLevel; className?: string }) {
  const rank = thinkingRank(level);
  return (
    <span aria-hidden className={cn("inline-flex h-3 w-4 shrink-0 items-end gap-px", className)}>
      {[1, 2, 3, 4].map((r) => (
        <span
          key={r}
          className="w-[3px] rounded-[1px]"
          style={{ height: r * 3, background: r <= rank ? thinkingColor(level) : "var(--input)" }}
        />
      ))}
    </span>
  );
}

export function ThinkingPill({ level, className }: { level: ThinkingLevel; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn("h-6 gap-1.5 rounded-md bg-card px-1.5 capitalize", className)}
      title={`Thinking effort: ${level}`}
    >
      <ThinkingLadder level={level} />
      {level}
    </Badge>
  );
}

export function ThinkingLegend({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground",
        className
      )}
    >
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
    <Badge variant={runner === "baseline" ? "muted" : "outline"} className="num rounded-md">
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
        <Badge variant="frontier" className="rounded-md" title="On the score-vs-cost Pareto frontier">
          <Coins data-icon="inline-start" />
          {compact ? "Cost" : "Cost Pareto"}
        </Badge>
      ) : null}
      {time ? (
        <Badge variant="frontier" className="rounded-md" title="On the score-vs-time Pareto frontier">
          <Clock3 data-icon="inline-start" />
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

/** Composite 0-100 score with a hairline meter. */
export function ScoreBar({ value, className }: { value: number; className?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="num w-10 text-right text-[15px] font-semibold">{fmtScore(value)}</span>
      <Progress value={pct} className="h-1.5 w-20" aria-hidden />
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

export function ErrorAlert({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Alert variant="destructive" className={className}>
      <AlertCircle />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

export function EmptyBlock({
  title,
  description,
  action,
  icon: Icon = Inbox,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  className?: string;
}) {
  return (
    <Empty className={cn("py-12", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
