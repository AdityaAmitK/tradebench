import type { Candle } from "./types";

export interface IndicatorSnapshot {
  symbol: string;
  step: number;
  lastClose: number;
  sma5: number | null;
  sma10: number | null;
  ema5: number | null;
  ema10: number | null;
  rsi14: number | null;
  macd: {
    line: number | null;
    signal: number | null;
    histogram: number | null;
  };
  atr14: number | null;
  bollinger20: {
    middle: number | null;
    upper: number | null;
    lower: number | null;
  };
  vwap: number | null;
  volumeRatio5: number | null;
  return1BarPct: number | null;
  return5BarPct: number | null;
}

function round(val: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function computeSMA(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  const slice = values.slice(values.length - period);
  const sum = slice.reduce((acc, v) => acc + v, 0);
  return round(sum / period, 4);
}

export function computeEMASeries(values: number[], period: number): number[] {
  if (values.length === 0 || period <= 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function computeEMA(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const series = computeEMASeries(values, period);
  return round(series[series.length - 1], 4);
}

export function computeRSI(closes: number[], period = 14): number | null {
  if (closes.length < 2) return null;
  const effectivePeriod = Math.min(period, closes.length - 1);
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - effectivePeriod; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / effectivePeriod;
  const avgLoss = losses / effectivePeriod;
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return round(100 - 100 / (1 + rs), 2);
}

export function computeATR(candles: Candle[], period = 14): number | null {
  if (candles.length < 2) return null;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trs.push(tr);
  }
  const effectivePeriod = Math.min(period, trs.length);
  const slice = trs.slice(trs.length - effectivePeriod);
  return round(slice.reduce((a, b) => a + b, 0) / effectivePeriod, 4);
}

export function computeIndicators(
  symbol: string,
  visibleCandles: Candle[]
): IndicatorSnapshot {
  if (visibleCandles.length === 0) {
    throw new Error(`No candles available for symbol ${symbol}`);
  }
  const closes = visibleCandles.map((c) => c.close);
  const last = visibleCandles[visibleCandles.length - 1];

  const ema12Series = computeEMASeries(closes, 12);
  const ema26Series = computeEMASeries(closes, 26);
  const macdLineSeries = ema12Series.map((v, idx) => v - ema26Series[idx]);
  const signalSeries = computeEMASeries(macdLineSeries, 9);
  const macdLine =
    closes.length >= 12 ? round(macdLineSeries[macdLineSeries.length - 1], 4) : null;
  const macdSignal =
    closes.length >= 12 ? round(signalSeries[signalSeries.length - 1], 4) : null;
  const macdHist =
    macdLine !== null && macdSignal !== null ? round(macdLine - macdSignal, 4) : null;

  const bbPeriod = Math.min(20, closes.length);
  const bbSlice = closes.slice(closes.length - bbPeriod);
  const bbMean = bbSlice.reduce((a, b) => a + b, 0) / bbPeriod;
  const bbVariance =
    bbSlice.reduce((acc, v) => acc + (v - bbMean) ** 2, 0) / bbPeriod;
  const bbStd = Math.sqrt(bbVariance);

  let pvSum = 0;
  let volSum = 0;
  const vwapSlice = visibleCandles.slice(-10);
  for (const c of vwapSlice) {
    const typical = (c.high + c.low + c.close) / 3;
    pvSum += typical * c.volume;
    volSum += c.volume;
  }

  const prev5Vols = visibleCandles.slice(-6, -1).map((c) => c.volume);
  const avgPrevVol =
    prev5Vols.length > 0
      ? prev5Vols.reduce((a, b) => a + b, 0) / prev5Vols.length
      : null;

  const prev1 = visibleCandles.length >= 2 ? visibleCandles[visibleCandles.length - 2].close : null;
  const prev5 = visibleCandles.length >= 6 ? visibleCandles[visibleCandles.length - 6].close : null;

  return {
    symbol,
    step: last.step,
    lastClose: last.close,
    sma5: computeSMA(closes, 5),
    sma10: computeSMA(closes, 10),
    ema5: computeEMA(closes, 5),
    ema10: computeEMA(closes, 10),
    rsi14: computeRSI(closes, 14),
    macd: {
      line: macdLine,
      signal: macdSignal,
      histogram: macdHist,
    },
    atr14: computeATR(visibleCandles, 14),
    bollinger20: {
      middle: round(bbMean, 4),
      upper: round(bbMean + 2 * bbStd, 4),
      lower: round(bbMean - 2 * bbStd, 4),
    },
    vwap: volSum > 0 ? round(pvSum / volSum, 4) : null,
    volumeRatio5: avgPrevVol && avgPrevVol > 0 ? round(last.volume / avgPrevVol, 2) : null,
    return1BarPct: prev1 ? round(((last.close - prev1) / prev1) * 100, 2) : null,
    return5BarPct: prev5 ? round(((last.close - prev5) / prev5) * 100, 2) : null,
  };
}
