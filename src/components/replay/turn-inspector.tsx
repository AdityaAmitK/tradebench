"use client";

import { AlertTriangle, CheckCircle2, ChevronRight, XCircle } from "lucide-react";
import type { RunArtifact, TurnRecord } from "@/engine/types";
import {
  fmtCost,
  fmtEquity,
  fmtInt,
  fmtMs,
  fmtPct,
  fmtPctPlain,
  fmtPrice,
  fmtScore,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RunnerBadge, SignedValue, ThinkingPill } from "@/components/bench/tokens";

export function TurnInspector({
  side,
  artifact,
  turn,
  loading,
  error,
}: {
  side: "left" | "right";
  artifact: RunArtifact | null;
  turn: TurnRecord | null;
  loading: boolean;
  error: string | null;
}) {
  const accent = side === "left" ? "var(--left)" : "var(--right)";

  return (
    <Card role="region"
      aria-label={`${side === "left" ? "Left" : "Right"} contender turn details`}
      className="min-w-0 gap-0 py-0"
    >
      <div className="h-[3px]" style={{ background: accent }} aria-hidden />
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        {artifact ? (
          <>
            <div className="min-w-0">
              <p className="eyebrow" style={{ color: accent }}>
                {side === "left" ? "Left contender" : "Right contender"}
              </p>
              <p className="mt-0.5 truncate font-heading text-[16px] font-semibold tracking-tight">
                {artifact.modelDisplayName}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <ThinkingPill level={artifact.thinkingLevel} />
                <RunnerBadge runner={artifact.runner} />
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-5 gap-y-0.5 text-right">
              <dt className="eyebrow">Composite</dt>
              <dt className="eyebrow">Final return</dt>
              <dd className="num font-heading text-[20px] font-semibold">
                {fmtScore(artifact.scores.composite)}
              </dd>
              <dd className="font-heading text-[20px] font-semibold">
                <SignedValue value={artifact.scores.tradingAlpha.totalReturnPct}>
                  {fmtPct(artifact.scores.tradingAlpha.totalReturnPct)}
                </SignedValue>
              </dd>
            </dl>
          </>
        ) : (
          <div className="flex w-full flex-col gap-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-5 w-48" />
          </div>
        )}
      </header>

      {error ? (
        <p className="px-4 py-6 text-[13px] text-loss">{error}</p>
      ) : loading ? (
        <div className="flex flex-col gap-2 p-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : !artifact ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">No contender selected.</p>
      ) : !turn ? (
        <p className="px-4 py-6 text-[13px] text-muted-foreground">This run has no record for the selected turn.</p>
      ) : (
        <div className="flex flex-col divide-y divide-border">
          <Section title="Portfolio">
            <dl className="grid grid-cols-3 gap-x-3 gap-y-3">
              <Stat label="Equity" value={fmtEquity(turn.portfolio.equity)} />
              <Stat label="Cash" value={fmtEquity(turn.portfolio.cash)} />
              <Stat label="Return">
                <SignedValue value={turn.portfolio.returnPct}>{fmtPct(turn.portfolio.returnPct)}</SignedValue>
              </Stat>
              <Stat label="vs B&H">
                <SignedValue value={turn.portfolio.returnPct - turn.portfolio.benchmarkReturnPct}>
                  {fmtPct(turn.portfolio.returnPct - turn.portfolio.benchmarkReturnPct)}
                </SignedValue>
              </Stat>
              <Stat label="Drawdown">
                <span className={cn("num", turn.portfolio.drawdownPct > 0 && "text-loss")}>
                  {turn.portfolio.drawdownPct > 0 ? "-" : ""}
                  {fmtPctPlain(turn.portfolio.drawdownPct, 2)}
                </span>
              </Stat>
              <Stat label="Leverage" value={`${turn.portfolio.leverage.toFixed(2)}×`} />
            </dl>
            {turn.portfolio.positions.length > 0 ? (
              <div className="scrollbar-thin mt-3 overflow-x-auto">
                <Table className="w-full min-w-[360px] text-[12px]">
                  <TableHeader>
                    <TableRow className="text-left text-subtle-foreground">
                      <TableHead scope="col" className="pb-1 font-medium">Symbol</TableHead>
                      <TableHead scope="col" className="pb-1 text-right font-medium">Qty</TableHead>
                      <TableHead scope="col" className="pb-1 text-right font-medium">Avg</TableHead>
                      <TableHead scope="col" className="pb-1 text-right font-medium">Mark</TableHead>
                      <TableHead scope="col" className="pb-1 text-right font-medium">Unreal.</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="num">
                    {turn.portfolio.positions.map((p) => (
                      <TableRow key={p.symbol} className="border-t border-border/60">
                        <TableCell className="py-1 font-sans font-medium">{p.symbol}</TableCell>
                        <TableCell className="py-1 text-right">{fmtInt(p.quantity)}</TableCell>
                        <TableCell className="py-1 text-right">{fmtPrice(p.avgEntryPrice)}</TableCell>
                        <TableCell className="py-1 text-right">{fmtPrice(p.marketPrice)}</TableCell>
                        <TableCell className="py-1 text-right">
                          <SignedValue value={p.unrealizedPnlPct}>{fmtPct(p.unrealizedPnlPct)}</SignedValue>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="mt-3 text-[12px] text-subtle-foreground">Flat — no open positions.</p>
            )}
          </Section>

          <Section title="Fills" count={turn.fills.length}>
            {turn.fills.length === 0 ? (
              <p className="text-[12px] text-subtle-foreground">No fills this turn.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {turn.fills.map((f) => (
                  <li key={f.id} className="num flex flex-wrap items-center gap-x-2 text-[12.5px]">
                    <Badge variant={f.side === "buy" ? "gain" : "loss"} className="uppercase">
                      {f.side}
                    </Badge>
                    <span className="font-sans font-medium">{f.symbol}</span>
                    <span>
                      {fmtInt(f.quantity)} @ {fmtPrice(f.price)}
                    </span>
                    <span className="text-subtle-foreground">fee {fmtCost(f.commission)}</span>
                    {f.realizedPnl !== 0 ? (
                      <SignedValue value={f.realizedPnl} className="ml-auto">
                        {f.realizedPnl > 0 ? "+" : ""}
                        {fmtEquity(f.realizedPnl)}
                      </SignedValue>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Tool calls" count={turn.toolCalls.length}>
            {turn.toolCalls.length === 0 ? (
              <p className="text-[12px] text-subtle-foreground">No tool calls this turn.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {turn.toolCalls.map((tc) => (
                  <li key={tc.id}>
                    <Collapsible className="group rounded-md border border-border bg-muted data-[state=open]:bg-card">
                      <CollapsibleTrigger className="flex min-h-10 w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px]">
                        <ChevronRight
                          aria-hidden
                          className="size-3.5 shrink-0 text-subtle-foreground transition-transform group-data-[state=open]:rotate-90"
                        />
                        {tc.valid ? (
                          <CheckCircle2 aria-label="Valid" className="size-3.5 shrink-0 text-gain" />
                        ) : (
                          <XCircle aria-label="Invalid" className="size-3.5 shrink-0 text-loss" />
                        )}
                        <span className="num truncate font-medium">{tc.toolName}</span>
                        <span className="num ml-auto shrink-0 text-[11px] text-subtle-foreground">
                          {fmtMs(tc.durationMs)}
                        </span>
                      </CollapsibleTrigger>
                      <CollapsibleContent className="flex flex-col gap-2 border-t border-border px-2.5 py-2">
                        {tc.error ? <p className="text-[12px] text-loss">{tc.error}</p> : null}
                        <JsonBlock label="Arguments" value={tc.args} />
                        <JsonBlock label="Result" value={tc.result} />
                      </CollapsibleContent>
                    </Collapsible>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Reasoning summary">
            <p className="text-[13px] leading-relaxed text-foreground">
              {turn.reasoningSummary || <span className="text-subtle-foreground">No summary recorded.</span>}
            </p>
            {turn.assistantMessage ? (
              <p className="mt-2 border-l-2 border-input pl-3 text-[12.5px] leading-relaxed text-muted-foreground">
                {turn.assistantMessage}
              </p>
            ) : null}
          </Section>

          <Section title="Thesis log" count={turn.thesisLogged.length}>
            {turn.thesisLogged.length === 0 ? (
              <p className="text-[12px] text-subtle-foreground">No thesis logged this turn.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {turn.thesisLogged.map((t, i) => (
                  <li key={i} className="rounded-md bg-muted px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {t.symbol ? <span className="text-[12px] font-semibold">{t.symbol}</span> : null}
                      <Badge
                        variant={t.stance === "bullish" ? "gain" : t.stance === "bearish" ? "loss" : "muted"}
                        className="capitalize"
                      >
                        {t.stance}
                      </Badge>
                      <Badge variant="outline" className="capitalize">
                        {t.conviction} conviction
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed">{t.thesis}</p>
                    {t.invalidation ? (
                      <p className="mt-1 text-[12px] text-muted-foreground">
                        <span className="font-medium">Invalidation:</span> {t.invalidation}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {turn.ruleViolations.length > 0 ? (
            <Section title="Rule violations" count={turn.ruleViolations.length}>
              <ul className="flex flex-col gap-1">
                {turn.ruleViolations.map((v, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[12.5px] text-loss">
                    <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    {v}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          <Section title="Turn usage">
            <dl className="grid grid-cols-3 gap-3">
              <Stat label="Cost" value={fmtCost(turn.usage.costUsd)} />
              <Stat label="Latency" value={fmtMs(turn.latencyMs)} />
              <Stat label="Tokens" value={fmtInt(turn.usage.totalTokens)} />
            </dl>
            <p className="num mt-2 text-[11px] text-subtle-foreground">
              in {fmtInt(turn.usage.inputTokens)} · out {fmtInt(turn.usage.outputTokens)} · reasoning{" "}
              {fmtInt(turn.usage.reasoningTokens)} · {turn.usage.costSource}
            </p>
          </Section>
        </div>
      )}
    </Card>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <div className="px-4 py-3">
      <h3 className="eyebrow mb-2 flex items-center gap-1.5">
        {title}
        {count != null ? (
          <span className="rounded bg-surface-sunken px-1 text-muted-foreground">{count}</span>
        ) : null}
      </h3>
      {children}
    </div>
  );
}

function Stat({
  label,
  value,
  children,
}: {
  label: string;
  value?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-subtle-foreground">{label}</dt>
      <dd className="num mt-0.5 truncate text-[13.5px] font-medium">{children ?? value}</dd>
    </div>
  );
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  let text = "";
  try {
    text = JSON.stringify(value, null, 2) ?? "null";
  } catch {
    text = String(value);
  }
  const clipped = text.length > 4000 ? `${text.slice(0, 4000)}\n… (${fmtInt(text.length - 4000)} more chars)` : text;
  return (
    <div>
      <p className="mb-1 text-[11px] text-subtle-foreground">{label}</p>
      <pre className="scrollbar-thin num max-h-64 overflow-auto rounded bg-surface-sunken px-2 py-1.5 text-[11px] leading-relaxed">
        {clipped}
      </pre>
    </div>
  );
}
