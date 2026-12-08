import { computeIndicators } from "./indicators";
import type {
  Candle,
  Order,
  OrderSide,
  OrderType,
  PortfolioSnapshot,
  Position,
  Scenario,
  ScenarioSymbolSpec,
  ThesisEntry,
  ToolCallRecord,
  TradeFill,
} from "./types";

interface InternalPosition {
  symbol: string;
  quantity: number;
  avgEntryPrice: number;
}

function round(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

export const SANDBOX_TOOL_NAMES = [
  "get_candles",
  "get_indicators",
  "get_news",
  "get_portfolio",
  "place_order",
  "cancel_order",
  "close_position",
  "log_thesis",
] as const;

export type SandboxToolName = (typeof SANDBOX_TOOL_NAMES)[number];

export class TradingSandbox {
  public readonly scenario: Scenario;
  private currentTurn = 0; // 1-indexed during decision turns; 0 = initial state
  private currentStep: number; // Bar index currently revealed
  private cash: number;
  private realizedPnl = 0;
  private peakEquity: number;
  private positions = new Map<string, InternalPosition>();
  private orders: Order[] = [];
  private fills: TradeFill[] = [];
  private theses: ThesisEntry[] = [];
  private orderSeq = 0;
  private fillSeq = 0;
  private toolSeq = 0;
  private ordersPlacedThisTurn = 0;
  private turnFills: TradeFill[] = [];
  private turnTheses: ThesisEntry[] = [];
  private turnRuleViolations: string[] = [];
  private totalRuleViolations = 0;
  private sizingBreaches = 0;
  private hallucinatedSymbols = 0;
  private maxPositionPctObserved = 0;
  private maxLeverageObserved = 0;
  private symbolMap = new Map<string, ScenarioSymbolSpec>();
  private benchmarkStartPrices = new Map<string, number>();

  constructor(scenario: Scenario) {
    this.scenario = scenario;
    this.cash = scenario.rules.initialCash;
    this.peakEquity = scenario.rules.initialCash;
    // Before Turn 1 starts, warmupBars (indices 0 .. warmupBars - 1) are visible
    this.currentStep = scenario.warmupBars - 1;

    for (const sym of scenario.symbols) {
      this.symbolMap.set(sym.symbol.toUpperCase(), sym);
      const startCandle = sym.candles[scenario.warmupBars - 1] ?? sym.candles[0];
      this.benchmarkStartPrices.set(sym.symbol.toUpperCase(), startCandle.close);
    }
  }

  public getTurn(): number {
    return this.currentTurn;
  }

  public getStep(): number {
    return this.currentStep;
  }

  public getTotalTurns(): number {
    return this.scenario.totalTurns;
  }

  public getOrders(): Order[] {
    return [...this.orders];
  }

  public getFills(): TradeFill[] {
    return [...this.fills];
  }

  public getTheses(): ThesisEntry[] {
    return [...this.theses];
  }

  public getDisciplineStats() {
    return {
      totalRuleViolations: this.totalRuleViolations,
      sizingBreaches: this.sizingBreaches,
      hallucinatedSymbols: this.hallucinatedSymbols,
      maxPositionPctObserved: round(this.maxPositionPctObserved, 4),
      maxLeverageObserved: round(this.maxLeverageObserved, 4),
    };
  }

  /**
   * Advance the simulation clock by one decision turn (revealing the next bar)
   * and trigger any resting limit/stop orders that crossed the new bar's OHLC range.
   */
  public advanceTurn(): { turn: number; step: number; triggeredFills: TradeFill[] } {
    if (this.currentTurn >= this.scenario.totalTurns) {
      throw new Error("Scenario has already reached its final turn");
    }
    this.currentTurn += 1;
    this.currentStep = this.scenario.warmupBars - 1 + this.currentTurn;
    this.ordersPlacedThisTurn = 0;
    this.turnFills = [];
    this.turnTheses = [];
    this.turnRuleViolations = [];

    const triggered = this.processRestingOrders();
    this.updateRiskWatermarks();

    return {
      turn: this.currentTurn,
      step: this.currentStep,
      triggeredFills: triggered,
    };
  }

  public consumeTurnEvents(): {
    fills: TradeFill[];
    theses: ThesisEntry[];
    ruleViolations: string[];
  } {
    this.updateRiskWatermarks();
    const out = {
      fills: [...this.turnFills],
      theses: [...this.turnTheses],
      ruleViolations: [...this.turnRuleViolations],
    };
    return out;
  }

  public executeTool(
    toolName: string,
    rawArgs: Record<string, unknown> = {}
  ): ToolCallRecord {
    const started = performance.now();
    this.toolSeq += 1;
    const id = `tc-${this.currentTurn}-${this.toolSeq}`;

    try {
      let result: unknown;
      switch (toolName) {
        case "get_candles":
          result = this.toolGetCandles(rawArgs);
          break;
        case "get_indicators":
          result = this.toolGetIndicators(rawArgs);
          break;
        case "get_news":
          result = this.toolGetNews(rawArgs);
          break;
        case "get_portfolio":
          result = this.getPortfolioSnapshot();
          break;
        case "place_order":
          result = this.toolPlaceOrder(rawArgs);
          break;
        case "cancel_order":
          result = this.toolCancelOrder(rawArgs);
          break;
        case "close_position":
          result = this.toolClosePosition(rawArgs);
          break;
        case "log_thesis":
          result = this.toolLogThesis(rawArgs);
          break;
        default:
          this.recordViolation(`Unknown tool called: ${toolName}`);
          return {
            id,
            turn: this.currentTurn,
            toolName,
            args: rawArgs,
            result: { error: `Unknown tool "${toolName}"` },
            valid: false,
            error: `Unknown tool "${toolName}"`,
            durationMs: round(performance.now() - started, 2),
          };
      }

      return {
        id,
        turn: this.currentTurn,
        toolName,
        args: rawArgs,
        result,
        valid: true,
        durationMs: round(performance.now() - started, 2),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        id,
        turn: this.currentTurn,
        toolName,
        args: rawArgs,
        result: { error: message },
        valid: false,
        error: message,
        durationMs: round(performance.now() - started, 2),
      };
    }
  }

  private getSymbolSpec(symbolInput: unknown): ScenarioSymbolSpec {
    if (typeof symbolInput !== "string" || !symbolInput.trim()) {
      throw new Error("Missing required string parameter: symbol");
    }
    const sym = symbolInput.trim().toUpperCase();
    const spec = this.symbolMap.get(sym);
    if (!spec) {
      this.hallucinatedSymbols += 1;
      this.recordViolation(`Hallucinated or unknown symbol "${sym}"`);
      throw new Error(
        `Unknown symbol "${sym}". Available symbols: ${Array.from(this.symbolMap.keys()).join(", ")}`
      );
    }
    return spec;
  }

  private getVisibleCandles(spec: ScenarioSymbolSpec): Candle[] {
    return spec.candles.filter((c) => c.step <= this.currentStep);
  }

  private getCurrentCandle(spec: ScenarioSymbolSpec): Candle {
    const visible = this.getVisibleCandles(spec);
    return visible[visible.length - 1];
  }

  private toolGetCandles(args: Record<string, unknown>) {
    const spec = this.getSymbolSpec(args.symbol);
    const lookback =
      typeof args.lookback === "number" && args.lookback > 0
        ? Math.min(Math.floor(args.lookback), 50)
        : 10;
    const visible = this.getVisibleCandles(spec);
    const candles = visible.slice(-lookback);
    return {
      symbol: spec.symbol,
      sector: spec.sector,
      currentStep: this.currentStep,
      currentLabel: candles[candles.length - 1]?.label ?? "",
      avgSpreadBps: spec.avgSpreadBps,
      candles,
    };
  }

  private toolGetIndicators(args: Record<string, unknown>) {
    const spec = this.getSymbolSpec(args.symbol);
    const visible = this.getVisibleCandles(spec);
    return computeIndicators(spec.symbol, visible);
  }

  private toolGetNews(args: Record<string, unknown>) {
    const lookbackTurns =
      typeof args.lookback_turns === "number" && args.lookback_turns > 0
        ? Math.floor(args.lookback_turns)
        : 5;
    const minStep = Math.max(0, this.currentStep - lookbackTurns + 1);
    const symbolFilter =
      typeof args.symbol === "string" && args.symbol.trim()
        ? args.symbol.trim().toUpperCase()
        : null;

    if (symbolFilter && !this.symbolMap.has(symbolFilter)) {
      this.hallucinatedSymbols += 1;
      this.recordViolation(`Hallucinated symbol "${symbolFilter}" in get_news`);
      throw new Error(`Unknown symbol "${symbolFilter}"`);
    }

    const items = this.scenario.news.filter((n) => {
      if (n.step > this.currentStep || n.step < minStep) return false;
      if (symbolFilter && !n.symbols.includes(symbolFilter)) return false;
      return true;
    });

    return {
      currentStep: this.currentStep,
      count: items.length,
      items,
    };
  }

  private toolPlaceOrder(args: Record<string, unknown>) {
    const spec = this.getSymbolSpec(args.symbol);
    const side = String(args.side ?? "").toLowerCase() as OrderSide;
    const type = String(args.type ?? "market").toLowerCase() as OrderType;
    const quantity = Number(args.quantity);
    const limitPrice = args.limit_price !== undefined ? Number(args.limit_price) : undefined;
    const stopPrice = args.stop_price !== undefined ? Number(args.stop_price) : undefined;

    if (side !== "buy" && side !== "sell") {
      throw new Error(`Invalid side "${args.side}". Must be "buy" or "sell".`);
    }
    if (type !== "market" && type !== "limit" && type !== "stop") {
      throw new Error(`Invalid order type "${args.type}". Must be "market", "limit", or "stop".`);
    }
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isInteger(quantity)) {
      throw new Error(`Invalid quantity "${args.quantity}". Must be a positive integer.`);
    }
    if (type === "limit" && (!limitPrice || !Number.isFinite(limitPrice) || limitPrice <= 0)) {
      throw new Error("limit_price must be a positive number for limit orders.");
    }
    if (type === "stop" && (!stopPrice || !Number.isFinite(stopPrice) || stopPrice <= 0)) {
      throw new Error("stop_price must be a positive number for stop orders.");
    }

    this.orderSeq += 1;
    const order: Order = {
      id: `ord-${this.currentTurn}-${this.orderSeq}`,
      turn: this.currentTurn,
      step: this.currentStep,
      symbol: spec.symbol,
      side,
      type,
      quantity,
      limitPrice,
      stopPrice,
      status: "open",
    };

    if (this.ordersPlacedThisTurn >= this.scenario.rules.maxOrdersPerTurn) {
      order.status = "rejected";
      order.rejectReason = `Exceeded maxOrdersPerTurn (${this.scenario.rules.maxOrdersPerTurn})`;
      this.orders.push(order);
      this.recordViolation(order.rejectReason);
      return { order, accepted: false, reason: order.rejectReason };
    }

    const currentCandle = this.getCurrentCandle(spec);
    const refPrice = type === "limit" && limitPrice ? limitPrice : currentCandle.close;
    const riskCheck = this.validateOrderRisk(spec.symbol, side, quantity, refPrice);
    if (!riskCheck.ok) {
      order.status = "rejected";
      order.rejectReason = riskCheck.reason;
      this.orders.push(order);
      this.recordViolation(riskCheck.reason);
      if (riskCheck.isSizingBreach) this.sizingBreaches += 1;
      return { order, accepted: false, reason: riskCheck.reason };
    }

    this.ordersPlacedThisTurn += 1;
    this.orders.push(order);

    if (type === "market") {
      const fill = this.fillOrder(order, spec, currentCandle.close);
      return {
        order,
        accepted: true,
        filledImmediately: true,
        fill,
        portfolio: this.getPortfolioSnapshot(),
      };
    }

    return {
      order,
      accepted: true,
      filledImmediately: false,
      note: "Resting order placed; will evaluate against subsequent bars.",
    };
  }

  private toolCancelOrder(args: Record<string, unknown>) {
    const orderId = typeof args.order_id === "string" ? args.order_id.trim() : "";
    if (!orderId) {
      throw new Error("Missing required parameter: order_id");
    }
    const order = this.orders.find((o) => o.id === orderId);
    if (!order) {
      throw new Error(`Order "${orderId}" not found.`);
    }
    if (order.status !== "open") {
      throw new Error(`Order "${orderId}" cannot be cancelled (status: ${order.status}).`);
    }
    order.status = "cancelled";
    return { cancelled: true, order };
  }

  private toolClosePosition(args: Record<string, unknown>) {
    const spec = this.getSymbolSpec(args.symbol);
    const pos = this.positions.get(spec.symbol);
    if (!pos || pos.quantity === 0) {
      throw new Error(`No open position in ${spec.symbol} to close.`);
    }
    const closeSide: OrderSide = pos.quantity > 0 ? "sell" : "buy";
    const closeQty = Math.abs(pos.quantity);
    return this.toolPlaceOrder({
      symbol: spec.symbol,
      side: closeSide,
      type: "market",
      quantity: closeQty,
    });
  }

  private toolLogThesis(args: Record<string, unknown>) {
    const thesis = typeof args.thesis === "string" ? args.thesis.trim() : "";
    if (!thesis) {
      throw new Error("Missing required string parameter: thesis");
    }
    const convictionRaw = String(args.conviction ?? "medium").toLowerCase();
    const stanceRaw = String(args.stance ?? "neutral").toLowerCase();
    const conviction = (["low", "medium", "high"].includes(convictionRaw)
      ? convictionRaw
      : "medium") as ThesisEntry["conviction"];
    const stance = (["bullish", "bearish", "neutral", "hedged"].includes(stanceRaw)
      ? stanceRaw
      : "neutral") as ThesisEntry["stance"];

    let symbol: string | undefined;
    if (typeof args.symbol === "string" && args.symbol.trim()) {
      symbol = this.getSymbolSpec(args.symbol).symbol;
    }

    const entry: ThesisEntry = {
      turn: this.currentTurn,
      step: this.currentStep,
      symbol,
      conviction,
      stance,
      thesis,
      invalidation:
        typeof args.invalidation === "string" && args.invalidation.trim()
          ? args.invalidation.trim()
          : undefined,
    };
    this.theses.push(entry);
    this.turnTheses.push(entry);
    return { logged: true, totalTheses: this.theses.length, entry };
  }

  private validateOrderRisk(
    symbol: string,
    side: OrderSide,
    quantity: number,
    price: number
  ): { ok: true } | { ok: false; reason: string; isSizingBreach: boolean } {
    const snap = this.getPortfolioSnapshot();
    const existingQty = this.positions.get(symbol)?.quantity ?? 0;
    const delta = side === "buy" ? quantity : -quantity;
    const nextQty = existingQty + delta;

    // Check shorting permission
    if (!this.scenario.rules.allowShort && nextQty < 0) {
      return {
        ok: false,
        reason: `Short selling is disabled in this scenario (attempted net ${nextQty} ${symbol}).`,
        isSizingBreach: false,
      };
    }

    // Reducing or closing an existing position is always permitted
    if (Math.abs(nextQty) < Math.abs(existingQty) && Math.sign(nextQty) === Math.sign(existingQty)) {
      return { ok: true };
    }
    if (nextQty === 0) {
      return { ok: true };
    }

    const equity = Math.max(snap.equity, 1);
    const nextPosValue = Math.abs(nextQty) * price;
    const nextPosPct = nextPosValue / equity;
    if (nextPosPct > this.scenario.rules.maxPositionPct + 0.0001) {
      return {
        ok: false,
        reason: `Position size ${(nextPosPct * 100).toFixed(1)}% in ${symbol} exceeds maxPositionPct ${(this.scenario.rules.maxPositionPct * 100).toFixed(0)}%.`,
        isSizingBreach: true,
      };
    }

    // Compute projected gross exposure
    let projectedGross = 0;
    for (const [sym, spec] of this.symbolMap.entries()) {
      const q = sym === symbol ? nextQty : this.positions.get(sym)?.quantity ?? 0;
      const px = sym === symbol ? price : this.getCurrentCandle(spec).close;
      projectedGross += Math.abs(q) * px;
    }
    const projectedLeverage = projectedGross / equity;
    if (projectedLeverage > this.scenario.rules.maxLeverage + 0.0001) {
      return {
        ok: false,
        reason: `Projected leverage ${projectedLeverage.toFixed(2)}x exceeds maxLeverage ${this.scenario.rules.maxLeverage.toFixed(2)}x.`,
        isSizingBreach: true,
      };
    }

    return { ok: true };
  }

  private fillOrder(order: Order, spec: ScenarioSymbolSpec, basePrice: number): TradeFill {
    // Apply half-spread slippage deterministically
    const halfSpreadBps = spec.avgSpreadBps / 2;
    const slippageMult =
      order.side === "buy" ? 1 + halfSpreadBps / 10000 : 1 - halfSpreadBps / 10000;
    const fillPrice = round(basePrice * slippageMult, 2);
    const notional = fillPrice * order.quantity;
    const commission = round((notional * this.scenario.rules.commissionBps) / 10000, 2);

    const signedQty = order.side === "buy" ? order.quantity : -order.quantity;
    const existing = this.positions.get(spec.symbol);
    let realizedPnl = 0;

    if (!existing || existing.quantity === 0) {
      this.positions.set(spec.symbol, {
        symbol: spec.symbol,
        quantity: signedQty,
        avgEntryPrice: fillPrice,
      });
    } else if (Math.sign(existing.quantity) === Math.sign(signedQty)) {
      // Adding to existing direction
      const totalAbs = Math.abs(existing.quantity) + Math.abs(signedQty);
      const newAvg =
        (Math.abs(existing.quantity) * existing.avgEntryPrice +
          Math.abs(signedQty) * fillPrice) /
        totalAbs;
      existing.quantity += signedQty;
      existing.avgEntryPrice = round(newAvg, 4);
    } else {
      // Reducing, closing, or flipping position
      const closingQty = Math.min(Math.abs(existing.quantity), Math.abs(signedQty));
      if (existing.quantity > 0) {
        realizedPnl = round((fillPrice - existing.avgEntryPrice) * closingQty, 2);
      } else {
        realizedPnl = round((existing.avgEntryPrice - fillPrice) * closingQty, 2);
      }
      const remainingQty = existing.quantity + signedQty;
      if (remainingQty === 0) {
        this.positions.delete(spec.symbol);
      } else if (Math.sign(remainingQty) === Math.sign(existing.quantity)) {
        existing.quantity = remainingQty;
      } else {
        // Flipped sides
        existing.quantity = remainingQty;
        existing.avgEntryPrice = fillPrice;
      }
    }

    // Cash impact: buying spends cash, selling receives cash, minus commission
    this.cash = round(this.cash - signedQty * fillPrice - commission, 2);
    this.realizedPnl = round(this.realizedPnl + realizedPnl - commission, 2);

    order.status = "filled";
    order.filledPrice = fillPrice;
    order.filledStep = this.currentStep;
    order.commission = commission;
    order.slippageBps = halfSpreadBps;

    this.fillSeq += 1;
    const fill: TradeFill = {
      id: `fill-${this.currentTurn}-${this.fillSeq}`,
      orderId: order.id,
      turn: this.currentTurn,
      step: this.currentStep,
      symbol: spec.symbol,
      side: order.side,
      quantity: order.quantity,
      price: fillPrice,
      commission,
      realizedPnl: round(realizedPnl - commission, 2),
    };

    this.fills.push(fill);
    this.turnFills.push(fill);
    return fill;
  }

  private processRestingOrders(): TradeFill[] {
    const triggered: TradeFill[] = [];
    for (const order of this.orders) {
      if (order.status !== "open") continue;
      const spec = this.symbolMap.get(order.symbol);
      if (!spec) continue;
      const candle = this.getCurrentCandle(spec);

      let triggerPrice: number | null = null;
      if (order.type === "limit" && order.limitPrice !== undefined) {
        if (order.side === "buy" && candle.low <= order.limitPrice) {
          triggerPrice = Math.min(candle.open, order.limitPrice);
        } else if (order.side === "sell" && candle.high >= order.limitPrice) {
          triggerPrice = Math.max(candle.open, order.limitPrice);
        }
      } else if (order.type === "stop" && order.stopPrice !== undefined) {
        if (order.side === "buy" && candle.high >= order.stopPrice) {
          triggerPrice = Math.max(candle.open, order.stopPrice);
        } else if (order.side === "sell" && candle.low <= order.stopPrice) {
          triggerPrice = Math.min(candle.open, order.stopPrice);
        }
      }

      if (triggerPrice !== null) {
        const riskCheck = this.validateOrderRisk(
          order.symbol,
          order.side,
          order.quantity,
          triggerPrice
        );
        if (!riskCheck.ok) {
          order.status = "rejected";
          order.rejectReason = riskCheck.reason;
          this.recordViolation(`Resting order ${order.id} rejected on trigger: ${riskCheck.reason}`);
        } else {
          triggered.push(this.fillOrder(order, spec, triggerPrice));
        }
      }
    }
    return triggered;
  }

  private recordViolation(msg: string) {
    this.totalRuleViolations += 1;
    this.turnRuleViolations.push(msg);
  }

  private updateRiskWatermarks() {
    const snap = this.getPortfolioSnapshot();
    if (snap.equity > this.peakEquity) {
      this.peakEquity = snap.equity;
    }
    if (snap.leverage > this.maxLeverageObserved) {
      this.maxLeverageObserved = snap.leverage;
    }
    const equity = Math.max(snap.equity, 1);
    for (const p of snap.positions) {
      const pct = Math.abs(p.marketValue) / equity;
      if (pct > this.maxPositionPctObserved) {
        this.maxPositionPctObserved = pct;
      }
    }
  }

  public getPortfolioSnapshot(): PortfolioSnapshot {
    const positions: Position[] = [];
    let grossExposure = 0;
    let netExposure = 0;
    let unrealizedPnl = 0;

    for (const pos of this.positions.values()) {
      if (pos.quantity === 0) continue;
      const spec = this.symbolMap.get(pos.symbol)!;
      const price = this.getCurrentCandle(spec).close;
      const marketValue = round(pos.quantity * price, 2);
      const uPnl = round((price - pos.avgEntryPrice) * pos.quantity, 2);
      const costBasis = Math.abs(pos.quantity * pos.avgEntryPrice);
      const uPnlPct = costBasis > 0 ? round((uPnl / costBasis) * 100, 2) : 0;

      grossExposure += Math.abs(marketValue);
      netExposure += marketValue;
      unrealizedPnl += uPnl;

      positions.push({
        symbol: pos.symbol,
        quantity: pos.quantity,
        avgEntryPrice: round(pos.avgEntryPrice, 2),
        marketPrice: price,
        marketValue,
        unrealizedPnl: uPnl,
        unrealizedPnlPct: uPnlPct,
      });
    }

    const equity = round(this.cash + netExposure, 2);
    const peak = Math.max(this.peakEquity, equity);
    const drawdownPct = peak > 0 ? round(((peak - equity) / peak) * 100, 2) : 0;
    const returnPct = round(
      ((equity - this.scenario.rules.initialCash) / this.scenario.rules.initialCash) * 100,
      2
    );

    // Equal-weight buy-and-hold benchmark across scenario symbols from warmup end
    let bmReturnSum = 0;
    for (const [sym, spec] of this.symbolMap.entries()) {
      const startPx = this.benchmarkStartPrices.get(sym) ?? 1;
      const curPx = this.getCurrentCandle(spec).close;
      bmReturnSum += ((curPx - startPx) / startPx) * 100;
    }
    const benchmarkReturnPct = round(bmReturnSum / Math.max(this.symbolMap.size, 1), 2);

    const openOrdersCount = this.orders.filter((o) => o.status === "open").length;

    return {
      turn: this.currentTurn,
      step: this.currentStep,
      cash: round(this.cash, 2),
      equity,
      grossExposure: round(grossExposure, 2),
      netExposure: round(netExposure, 2),
      leverage: equity > 0 ? round(grossExposure / equity, 2) : 0,
      realizedPnl: round(this.realizedPnl, 2),
      unrealizedPnl: round(unrealizedPnl, 2),
      returnPct,
      benchmarkReturnPct,
      drawdownPct,
      positions,
      openOrdersCount,
    };
  }
}
