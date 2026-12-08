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
import { Badge, Skeleton } from "@/components/ui/primitives";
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
    <section
      aria-label={`${side === "left" ? "Left" : "Right"} contender turn details`}
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]"
    >
      <div className="h-[3px]" style={{ background: accent }} aria-hidden />
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3">
        {artifact ? (
          <>
            <div className="min-w-0">
              <p className="eyebrow" style={{ color: accent }}>
                {side === "left" ? "Left contender" : "Right contender"}
              </p>
              <p className="mt-0.5 truncate font-display text-[16px] font-semibold tracking-tight">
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
              <dd className="num font-display text-[20px] font-semibold">
                {fmtScore(artifact.scores.composite)}
              </dd>
              <dd className="font-display text-[20px] font-semibold">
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
      ) : loading || !artifact ? (
        <div className="flex flex-col gap-2 p-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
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
                <table className="w-full min-w-[360px] text-[12px]">
                  <thead>
                    <tr className="text-left text-subtle-foreground">
                      <th scope="col" className="pb-1 font-medium">Symbol</th>
                      <th scope="col" className="pb-1 text-right font-medium">Qty</th>
                      <th scope="col" className="pb-1 text-right font-medium">Avg</th>
                      <th scope="col" className="pb-1 text-right font-medium">Mark</th>
                      <th scope="col" className="pb-1 text-right font-medium">Unreal.</th>
                    </tr>
                  </thead>
                  <tbody className="num">
                    {turn.portfolio.positions.map((p) => (
                      <tr key={p.symbol} className="border-t border-border/60">
                        <td className="py-1 font-sans font-medium">{p.symbol}</td>
                        <td className="py-1 text-right">{fmtInt(p.quantity)}</td>
                        <td className="py-1 text-right">{fmtPrice(p.avgEntryPrice)}</td>
                        <td className="py-1 text-right">{fmtPrice(p.marketPrice)}</td>
                        <td className="py-1 text-right">
                          <SignedValue value={p.unrealizedPnlPct}>{fmtPct(p.unrealizedPnlPct)}</SignedValue>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
                    <Badge tone={f.side === "buy" ? "gain" : "loss"} className="uppercase">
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
                    <details className="group rounded-md border border-border bg-surface-2 open:bg-surface">
                      <summary className="flex cursor-pointer list-none items-center gap-2 px-2.5 py-1.5 text-[12.5px] [&::-webkit-details-marker]:hidden">
                        <ChevronRight
                          aria-hidden
                          className="size-3.5 shrink-0 text-subtle-foreground transition-transform group-open:rotate-90"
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
                      </summary>
                      <div className="flex flex-col gap-2 border-t border-border px-2.5 py-2">
                        {tc.error ? <p className="text-[12px] text-loss">{tc.error}</p> : null}
                        <JsonBlock label="Arguments" value={tc.args} />
                        <JsonBlock label="Result" value={tc.result} />
                      </div>
                    </details>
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
              <p className="mt-2 border-l-2 border-border-strong pl-3 text-[12.5px] leading-relaxed text-muted-foreground">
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
                  <li key={i} className="rounded-md bg-surface-2 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {t.symbol ? <span className="text-[12px] font-semibold">{t.symbol}</span> : null}
                      <Badge
                        tone={t.stance === "bullish" ? "gain" : t.stance === "bearish" ? "loss" : "neutral"}
                        className="capitalize"
                      >
                        {t.stance}
                      </Badge>
                      <Badge tone="outline" className="capitalize">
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
    </section>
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
