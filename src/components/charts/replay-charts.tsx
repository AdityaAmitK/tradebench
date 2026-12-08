"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTheme } from "next-themes";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type ChartOptions,
  type DeepPartial,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, TradeFill } from "@/engine/types";
import { fmtCompact, fmtPct, fmtPrice } from "@/lib/format";
import { SectionHeading } from "@/components/bench/section";
import { Card, CardContent } from "@/components/ui/card";

export interface TradeMarker {
  fill: TradeFill;
  side: "left" | "right";
}

export interface EquityRow {
  turn: number;
  step: number;
  left?: number;
  right?: number;
  bench?: number;
}

const SERIES = ["left", "right", "bench"] as const;
const DAY = 86400;

// The benchmark has anonymized sessions. Dates are internal chart coordinates.
const timeOf = (step: number) => ((step + 1) * DAY) as UTCTimestamp;
const stepOf = (time: Time | undefined) => typeof time === "number" ? time / DAY - 1 : undefined;

export function ReplayCharts({
  title,
  candles,
  currentStep,
  equity,
  markers,
  names,
  onSelectStep,
}: {
  title: ReactNode;
  candles: Candle[];
  currentStep: number;
  equity: EquityRow[];
  markers: TradeMarker[];
  names: { left: string; right?: string };
  onSelectStep: (step: number) => void;
}) {
  const priceRef = useRef<HTMLDivElement>(null);
  const equityRef = useRef<HTMLDivElement>(null);
  const updateChart = useRef<(step: number) => void>(() => {});
  const selectStep = useRef(onSelectStep);
  const [hoverStep, setHoverStep] = useState<number>();
  const { resolvedTheme } = useTheme();
  const ordered = useMemo(() => [...candles].sort((a, b) => a.step - b.step), [candles]);
  const candleByStep = useMemo(() => new Map(ordered.map((c) => [c.step, c])), [ordered]);
  const equityByStep = useMemo(() => new Map(equity.map((e) => [e.step, e])), [equity]);

  useEffect(() => {
    selectStep.current = onSelectStep;
  }, [onSelectStep]);

  useEffect(() => {
    const priceEl = priceRef.current;
    const equityEl = equityRef.current;
    if (!priceEl || !equityEl || ordered.length === 0) return;
    const css = getComputedStyle(priceEl);
    const color = (token: string) => css.getPropertyValue(token).trim();
    const border = color("--border");
    const up = color("--gain");
    const down = color("--loss");
    const formatTime = (time: Time) => candleByStep.get(stepOf(time) ?? -1)?.label ?? "";
    const options: DeepPartial<ChartOptions> = {
      layout: {
        background: { type: ColorType.Solid, color: color("--card") },
        textColor: color("--muted-foreground"),
        fontFamily: css.getPropertyValue("--font-mono").trim() || "monospace",
        fontSize: 11,
        attributionLogo: true,
      },
      localization: { timeFormatter: formatTime },
      grid: { vertLines: { color: color("--grid") }, horzLines: { color: color("--grid") } },
      rightPriceScale: { borderColor: border, minimumWidth: 64 },
      timeScale: { borderColor: border, tickMarkFormatter: formatTime, minBarSpacing: 1 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: color("--primary"), labelBackgroundColor: color("--muted-foreground") },
        horzLine: { visible: false, labelVisible: false },
      },
      handleScroll: { mouseWheel: false, vertTouchDrag: false },
      handleScale: { mouseWheel: false },
    };

    const price = createChart(priceEl, options);
    const returns = createChart(equityEl, options);
    const resize = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        if (contentRect.width && contentRect.height) {
          (target === priceEl ? price : returns).resize(contentRect.width, contentRect.height);
        }
      }
    });
    resize.observe(priceEl);
    resize.observe(equityEl);

    const priceSeries = price.addSeries(CandlestickSeries, {
      upColor: up, downColor: down, wickUpColor: up, wickDownColor: down,
      borderVisible: false, priceLineVisible: false, lastValueVisible: false,
    });
    price.priceScale("right").applyOptions({ scaleMargins: { top: 0.12, bottom: 0.24 } });
    const volume = price.addSeries(HistogramSeries, {
      priceScaleId: "", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false,
    });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.81, bottom: 0 } });
    const trades = createSeriesMarkers(priceSeries, [], { autoScale: false });
    trades.setMarkers(markers
      .filter(({ fill }) => candleByStep.has(fill.step))
      .map(({ fill, side }): SeriesMarker<Time> => ({
        time: timeOf(fill.step),
        position: fill.side === "buy" ? "belowBar" : "aboveBar",
        shape: fill.side === "buy" ? "arrowUp" : "arrowDown",
        color: color(side === "left" ? "--left" : "--right"),
        size: 0.8,
      }))
      .sort((a, b) => Number(a.time) - Number(b.time)));

    // Whitespace reserves the same session columns on both charts through warm-up.
    const guide = returns.addSeries(LineSeries, { visible: false });
    guide.setData(ordered.map((c) => ({ time: timeOf(c.step) })));
    const lines = SERIES.map((key) => {
      const line = returns.addSeries(LineSeries, {
        color: color(`--${key}`),
        lineWidth: 2,
        lineStyle: key === "bench" ? LineStyle.Dashed : LineStyle.Solid,
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: "custom", minMove: 0.01, formatter: fmtPct },
      });
      line.setData(ordered.flatMap((c) => {
        const value = equityByStep.get(c.step)?.[key];
        return value == null ? [] : [{ time: timeOf(c.step), value }];
      }));
      return line;
    });

    let activeStep: number | undefined;
    function showCrosshairs(step: number | undefined) {
      const candle = step == null ? undefined : candleByStep.get(step);
      if (!candle) {
        price.clearCrosshairPosition();
        returns.clearCrosshairPosition();
        return;
      }
      const time = timeOf(candle.step);
      const benchmark = equityByStep.get(candle.step)?.bench ?? 0;
      if (priceSeries.priceToCoordinate(candle.close) != null) {
        price.setCrosshairPosition(candle.close, time, priceSeries);
      }
      if (lines[2].priceToCoordinate(benchmark) != null) {
        returns.setCrosshairPosition(benchmark, time, lines[2]);
      }
    }

    for (const chart of [price, returns]) {
      chart.subscribeCrosshairMove(({ time }) => {
        const step = stepOf(time);
        setHoverStep(step);
        showCrosshairs(step ?? activeStep);
      });
      chart.subscribeClick(({ time }) => {
        const step = stepOf(time);
        if (step != null) selectStep.current(step);
      });
    }

    let syncingRange = false;
    const syncRange = (target: ReturnType<typeof createChart>) => (range: LogicalRange | null) => {
      if (!range || syncingRange) return;
      syncingRange = true;
      target.timeScale().setVisibleLogicalRange(range);
      syncingRange = false;
    };
    price.timeScale().subscribeVisibleLogicalRangeChange(syncRange(returns));
    returns.timeScale().subscribeVisibleLogicalRangeChange(syncRange(price));

    updateChart.current = (step) => {
      const firstDraw = activeStep === undefined;
      activeStep = step;
      priceSeries.setData(ordered.map((c) => {
        const shade = c.step > step ? `${c.close >= c.open ? up : down}55` : undefined;
        return { ...c, time: timeOf(c.step), color: shade, wickColor: shade };
      }));
      volume.setData(ordered.map((c) => ({
        time: timeOf(c.step), value: c.volume,
        color: `${c.close >= c.open ? up : down}${c.step > step ? "18" : "44"}`,
      })));
      if (firstDraw) price.timeScale().fitContent();
      showCrosshairs(step);
    };

    return () => {
      updateChart.current = () => {};
      resize.disconnect();
      price.remove();
      returns.remove();
    };
  }, [ordered, candleByStep, equityByStep, markers, resolvedTheme]);

  useEffect(() => {
    updateChart.current(currentStep);
  }, [currentStep, ordered, candleByStep, equityByStep, markers, resolvedTheme]);

  const readout = candleByStep.get(hoverStep ?? currentStep);
  const row = equityByStep.get(hoverStep ?? currentStep);

  return (
    <div className="grid min-w-0 gap-4">
      <Card className="min-w-0">
        <SectionHeading
          title={title}
          description="Hover to compare sessions. Click a decision bar to jump to its turn."
          actions={
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <li className="flex items-center gap-1.5"><i aria-hidden className="size-2 rounded-full bg-[var(--left)]" /> Left contender</li>
              {names.right && <li className="flex items-center gap-1.5"><i aria-hidden className="size-2 rounded-full bg-[var(--right)]" /> Right contender</li>}
              <li>▲ Buy · ▼ Sell</li>
            </ul>
          }
        />
        <CardContent className="flex flex-col gap-2">
          {readout && (
            <dl className="num flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <div className="font-semibold">{readout.label}</div>
              {([
                ["Open", fmtPrice(readout.open)], ["High", fmtPrice(readout.high)],
                ["Low", fmtPrice(readout.low)], ["Close", fmtPrice(readout.close)],
                ["Volume", fmtCompact(readout.volume)],
              ]).map(([label, value]) => (
                <div key={label} className="flex gap-1.5"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
          )}
          <div ref={priceRef} role="img" aria-label="Market price candlesticks, trading volume and contenders’ fills by session" className="h-[290px] min-w-0 sm:h-[360px]" />
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <SectionHeading title="Equity curves" description="Cumulative return against the equal-weight buy-and-hold benchmark." />
        <CardContent className="flex flex-col gap-2">
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {SERIES.map((key) => {
              const label = key === "bench" ? "Buy & hold" : names[key];
              if (!label) return null;
              return (
                <li key={key} className="flex items-center gap-2">
                  <span aria-hidden className="size-2 rounded-full" style={{ background: `var(--${key})` }} />
                  <span>{label}</span>
                  <strong className="num">{row?.[key] == null ? "—" : fmtPct(row[key])}</strong>
                </li>
              );
            })}
          </ul>
          <div ref={equityRef} role="img" aria-label="Cumulative return lines for both contenders and buy and hold" className="h-56 min-w-0" />
        </CardContent>
      </Card>
    </div>
  );
}
