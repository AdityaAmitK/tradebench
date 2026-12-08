"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Candle, TradeFill } from "@/engine/types";
import { fmtCompact, fmtPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface TradeMarker {
  fill: TradeFill;
  side: "left" | "right";
}

interface Props {
  candles: Candle[];
  /** Step of the selected turn; candles after it render as "not yet seen". */
  currentStep: number;
  /** First decision step; earlier bars are the warm-up window. */
  firstTurnStep: number;
  markers: TradeMarker[];
  onSelectStep?: (step: number) => void;
  selectableSteps?: Set<number>;
  height?: number;
}

const PAD = { top: 14, right: 58, bottom: 24, left: 8 };
const VOL_RATIO = 0.2;
const GAP = 10;

function niceStep(raw: number) {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return nice * pow;
}

export function CandlestickChart({
  candles,
  currentStep,
  firstTurnStep,
  markers,
  onSelectStep,
  selectableSteps,
  height = 340,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.max(280, Math.round(w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    const plotW = width - PAD.left - PAD.right;
    const innerH = height - PAD.top - PAD.bottom;
    const volH = Math.round(innerH * VOL_RATIO);
    const priceH = innerH - volH - GAP;
    const n = Math.max(1, candles.length);
    const band = plotW / n;
    const bodyW = Math.max(2, Math.min(14, band * 0.62));

    let lo = Infinity;
    let hi = -Infinity;
    let vMax = 0;
    for (const c of candles) {
      lo = Math.min(lo, c.low);
      hi = Math.max(hi, c.high);
      vMax = Math.max(vMax, c.volume);
    }
    if (!Number.isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    const pad = (hi - lo) * 0.1 || 1;
    const yMin = lo - pad;
    const yMax = hi + pad;
    const y = (p: number) => PAD.top + ((yMax - p) / (yMax - yMin)) * priceH;
    const x = (i: number) => PAD.left + band * i + band / 2;
    const volTop = PAD.top + priceH + GAP;
    const vy = (v: number) => volTop + volH - (vMax ? (v / vMax) * volH : 0);

    const step = niceStep((yMax - yMin) / 5);
    const ticks: number[] = [];
    for (let t = Math.ceil(yMin / step) * step; t <= yMax; t += step) ticks.push(t);

    const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, plotW / 58)));
    return { plotW, priceH, volH, volTop, band, bodyW, y, x, vy, ticks, labelEvery };
  }, [candles, width, height]);

  const stepIndex = useMemo(() => {
    const m = new Map<number, number>();
    candles.forEach((c, i) => m.set(c.step, i));
    return m;
  }, [candles]);

  const currentIdx = stepIndex.get(currentStep);
  const warmupEndIdx = stepIndex.get(firstTurnStep) ?? 0;

  const indexFromEvent = (e: React.PointerEvent<SVGRectElement> | React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = Math.floor(px / geo.band);
    return i >= 0 && i < candles.length ? i : null;
  };

  const hovered = hover != null ? candles[hover] : null;
  const hoverMarkers = hovered ? markers.filter((m) => m.fill.step === hovered.step) : [];

  // Marker stacking: offset left/right and repeated fills on the same bar.
  const placed = useMemo(() => {
    const counts = new Map<string, number>();
    return markers
      .map((m) => {
        const idx = stepIndex.get(m.fill.step);
        if (idx == null) return null;
        const key = `${idx}-${m.fill.side}`;
        const k = counts.get(key) ?? 0;
        counts.set(key, k + 1);
        const c = candles[idx];
        const cx = geo.x(idx) + (m.side === "left" ? -geo.bodyW * 0.35 : geo.bodyW * 0.35);
        const off = 9 + k * 11;
        const cy = m.fill.side === "buy" ? geo.y(c.low) + off : geo.y(c.high) - off;
        return { m, cx, cy, idx };
      })
      .filter((v): v is NonNullable<typeof v> => v != null);
  }, [markers, stepIndex, candles, geo]);

  return (
    <div ref={wrapRef} className="relative w-full min-w-0 select-none overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        preserveAspectRatio="none"
        role="img"
        aria-label="Candlestick price chart with volume and trade markers"
        className="block"
      >
        {/* Warm-up window */}
        {warmupEndIdx > 0 ? (
          <g>
            <rect
              x={PAD.left}
              y={PAD.top}
              width={geo.band * warmupEndIdx}
              height={geo.priceH + GAP + geo.volH}
              fill="var(--surface-sunken)"
              opacity={0.6}
            />
            <text
              x={PAD.left + 6}
              y={PAD.top + 12}
              fontSize={10}
              fill="var(--subtle-foreground)"
              fontFamily="var(--font-mono)"
              letterSpacing="0.06em"
            >
              WARM-UP
            </text>
          </g>
        ) : null}

        {/* Grid + price axis */}
        {geo.ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={PAD.left + geo.plotW}
              y1={geo.y(t)}
              y2={geo.y(t)}
              stroke="var(--border)"
              strokeDasharray="2 4"
            />
            <text
              x={PAD.left + geo.plotW + 8}
              y={geo.y(t) + 3.5}
              fontSize={10.5}
              fill="var(--subtle-foreground)"
              fontFamily="var(--font-mono)"
            >
              {fmtPrice(t)}
            </text>
          </g>
        ))}

        {/* Current turn column */}
        {currentIdx != null ? (
          <rect
            x={PAD.left + geo.band * currentIdx}
            y={PAD.top}
            width={geo.band}
            height={geo.priceH + GAP + geo.volH}
            fill="var(--primary)"
            opacity={0.09}
            rx={2}
          />
        ) : null}

        {/* Candles + volume */}
        {candles.map((c, i) => {
          const up = c.close >= c.open;
          const color = up ? "var(--gain)" : "var(--loss)";
          const future = currentIdx != null && i > currentIdx;
          const cx = geo.x(i);
          const top = geo.y(Math.max(c.open, c.close));
          const bot = geo.y(Math.min(c.open, c.close));
          return (
            <g key={c.step} opacity={future ? 0.22 : 1}>
              <line x1={cx} x2={cx} y1={geo.y(c.high)} y2={geo.y(c.low)} stroke={color} strokeWidth={1} />
              <rect
                x={cx - geo.bodyW / 2}
                y={top}
                width={geo.bodyW}
                height={Math.max(1, bot - top)}
                fill={up ? "var(--surface)" : color}
                stroke={color}
                strokeWidth={1}
                rx={0.5}
              />
              <rect
                x={cx - geo.bodyW / 2}
                y={geo.vy(c.volume)}
                width={geo.bodyW}
                height={geo.volTop + geo.volH - geo.vy(c.volume)}
                fill={color}
                opacity={0.35}
              />
            </g>
          );
        })}

        {/* X labels */}
        {candles.map((c, i) =>
          i % geo.labelEvery === 0 || i === currentIdx ? (
            <text
              key={`l-${c.step}`}
              x={geo.x(i)}
              y={height - 7}
              textAnchor="middle"
              fontSize={10}
              fill={i === currentIdx ? "var(--primary)" : "var(--subtle-foreground)"}
              fontWeight={i === currentIdx ? 600 : 400}
              fontFamily="var(--font-mono)"
            >
              {c.label}
            </text>
          ) : null
        )}

        {/* Trade markers */}
        {placed.map(({ m, cx, cy, idx }) => {
          const isBuy = m.fill.side === "buy";
          const s = 5;
          const pts = isBuy
            ? `${cx},${cy - s} ${cx - s},${cy + s * 0.8} ${cx + s},${cy + s * 0.8}`
            : `${cx},${cy + s} ${cx - s},${cy - s * 0.8} ${cx + s},${cy - s * 0.8}`;
          const future = currentIdx != null && idx > currentIdx;
          return (
            <polygon
              key={`${m.side}-${m.fill.id}`}
              points={pts}
              fill={m.side === "left" ? "var(--left)" : "var(--right)"}
              stroke="var(--surface)"
              strokeWidth={1}
              opacity={future ? 0.3 : 1}
            >
              <title>
                {`${m.side === "left" ? "Left" : "Right"} ${m.fill.side} ${m.fill.quantity} @ ${fmtPrice(m.fill.price)}`}
              </title>
            </polygon>
          );
        })}

        {/* Crosshair */}
        {hover != null && hovered ? (
          <g pointerEvents="none">
            <line
              x1={geo.x(hover)}
              x2={geo.x(hover)}
              y1={PAD.top}
              y2={geo.volTop + geo.volH}
              stroke="var(--foreground)"
              strokeOpacity={0.35}
              strokeDasharray="3 3"
            />
            <line
              x1={PAD.left}
              x2={PAD.left + geo.plotW}
              y1={geo.y(hovered.close)}
              y2={geo.y(hovered.close)}
              stroke="var(--foreground)"
              strokeOpacity={0.25}
              strokeDasharray="3 3"
            />
            <rect
              x={PAD.left + geo.plotW + 2}
              y={geo.y(hovered.close) - 9}
              width={PAD.right - 4}
              height={18}
              rx={3}
              fill="var(--foreground)"
            />
            <text
              x={PAD.left + geo.plotW + 8}
              y={geo.y(hovered.close) + 3.5}
              fontSize={10.5}
              fill="var(--background)"
              fontFamily="var(--font-mono)"
            >
              {fmtPrice(hovered.close)}
            </text>
          </g>
        ) : null}

        {/* Interaction layer */}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={geo.plotW}
          height={geo.priceH + GAP + geo.volH}
          fill="transparent"
          className={cn(onSelectStep && "cursor-crosshair")}
          onPointerMove={(e) => setHover(indexFromEvent(e))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const i = indexFromEvent(e);
            if (i == null || !onSelectStep) return;
            const st = candles[i].step;
            if (!selectableSteps || selectableSteps.has(st)) onSelectStep(st);
          }}
        />
      </svg>

      {hovered ? (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-md border border-border bg-surface/95 px-2.5 py-2 text-[11.5px] shadow-md backdrop-blur"
          style={
            geo.x(hover!) > width / 2
              ? { left: PAD.left + 8 }
              : { right: PAD.right + 8 }
          }
        >
          <p className="num font-semibold text-foreground">
            {hovered.label}
            {selectableSteps?.has(hovered.step) ? (
              <span className="ml-1.5 font-sans font-normal text-subtle-foreground">decision bar</span>
            ) : null}
          </p>
          <dl className="num mt-1 grid grid-cols-[auto_auto] gap-x-3 gap-y-px">
            <dt className="text-subtle-foreground">O</dt>
            <dd className="text-right">{fmtPrice(hovered.open)}</dd>
            <dt className="text-subtle-foreground">H</dt>
            <dd className="text-right">{fmtPrice(hovered.high)}</dd>
            <dt className="text-subtle-foreground">L</dt>
            <dd className="text-right">{fmtPrice(hovered.low)}</dd>
            <dt className="text-subtle-foreground">C</dt>
            <dd className={cn("text-right", hovered.close >= hovered.open ? "text-gain" : "text-loss")}>
              {fmtPrice(hovered.close)}
            </dd>
            <dt className="text-subtle-foreground">Vol</dt>
            <dd className="text-right">{fmtCompact(hovered.volume)}</dd>
          </dl>
          {hoverMarkers.length > 0 ? (
            <ul className="mt-1.5 flex flex-col gap-0.5 border-t border-border pt-1.5">
              {hoverMarkers.map((m) => (
                <li key={`${m.side}-${m.fill.id}`} className="num flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="size-2 rounded-full"
                    style={{ background: m.side === "left" ? "var(--left)" : "var(--right)" }}
                  />
                  <span className={m.fill.side === "buy" ? "text-gain" : "text-loss"}>
                    {m.fill.side.toUpperCase()}
                  </span>
                  {m.fill.quantity} @ {fmtPrice(m.fill.price)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
