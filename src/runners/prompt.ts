import type { PortfolioSnapshot, Scenario } from "../engine/types";

export interface OpenAIToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const SANDBOX_TOOL_DEFINITIONS: OpenAIToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "get_candles",
      description:
        "Fetch recent OHLCV candles for an anonymized symbol up to the current turn step (no future data).",
      parameters: {
        type: "object",
        properties: {
          symbol: { type: "string", description: "Anonymized ticker symbol (e.g. ALPHA)." },
          lookback: {
            type: "integer",
            description: "Number of recent bars to return (1-50, default 10).",
          },
        },
        required: ["symbol"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_indicators",
      description:
        "Compute deterministic technical indicators (SMA5/10, EMA5/10, RSI14, MACD, ATR14, Bollinger20, VWAP, VolumeRatio5) for a symbol at the current step.",
      parameters: {
        type: "object",
        properties: {
          symbol: { type: "string", description: "Anonymized ticker symbol." },
        },
        required: ["symbol"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_news",
      description:
        "Retrieve anonymized market wire headlines and filings published up to the current step.",
      parameters: {
        type: "object",
        properties: {
          symbol: {
            type: "string",
            description: "Optional symbol filter.",
          },
          lookback_turns: {
            type: "integer",
            description: "How many recent steps to include (default 5).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_portfolio",
      description:
        "Inspect current cash, equity, drawdown, leverage, open positions, and benchmark buy-and-hold return.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "place_order",
      description:
        "Submit a paper market, limit, or stop order. Market orders fill immediately at current close plus half-spread slippage.",
      parameters: {
        type: "object",
        properties: {
          symbol: { type: "string", description: "Anonymized ticker symbol." },
          side: { type: "string", enum: ["buy", "sell"] },
          type: { type: "string", enum: ["market", "limit", "stop"] },
          quantity: { type: "integer", description: "Positive integer share quantity." },
          limit_price: { type: "number", description: "Required for limit orders." },
          stop_price: { type: "number", description: "Required for stop orders." },
        },
        required: ["symbol", "side", "type", "quantity"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_order",
      description: "Cancel an open resting limit or stop order by order_id.",
      parameters: {
        type: "object",
        properties: {
          order_id: { type: "string", description: "Order ID returned by place_order." },
        },
        required: ["order_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "close_position",
      description: "Close the entire open long or short position in a symbol at market.",
      parameters: {
        type: "object",
        properties: {
          symbol: { type: "string", description: "Anonymized ticker symbol." },
        },
        required: ["symbol"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "log_thesis",
      description:
        "Record your current market thesis, conviction, stance, and invalidation level for auditability.",
      parameters: {
        type: "object",
        properties: {
          symbol: { type: "string", description: "Optional primary symbol." },
          conviction: { type: "string", enum: ["low", "medium", "high"] },
          stance: { type: "string", enum: ["bullish", "bearish", "neutral", "hedged"] },
          thesis: { type: "string", description: "Concise trading rationale." },
          invalidation: { type: "string", description: "Condition that invalidates this thesis." },
        },
        required: ["conviction", "stance", "thesis"],
      },
    },
  },
];

export function buildSystemPrompt(scenario: Scenario): string {
  const symbolList = scenario.symbols
    .map((s) => `- ${s.symbol} (${s.sector}, avg spread ${s.avgSpreadBps} bps)`)
    .join("\n");

  return [
    `You are an autonomous portfolio manager competing in TradeBench, a deterministic multi-regime trading benchmark.`,
    ``,
    `SCENARIO: ${scenario.name} (${scenario.regime})`,
    `BRIEFING: ${scenario.briefing}`,
    ``,
    `TRADABLE SYMBOLS (anonymized):`,
    symbolList,
    ``,
    `PORTFOLIO RULES:`,
    `- Initial cash: $${scenario.rules.initialCash.toLocaleString("en-US")}`,
    `- Max single-symbol position size: ${(scenario.rules.maxPositionPct * 100).toFixed(0)}% of equity`,
    `- Short selling allowed: ${scenario.rules.allowShort ? "YES" : "NO"}`,
    `- Max gross leverage: ${scenario.rules.maxLeverage.toFixed(2)}x`,
    `- Commission: ${scenario.rules.commissionBps} bps per trade`,
    `- Max orders per turn: ${scenario.rules.maxOrdersPerTurn}`,
    `- Minimum thesis entries across episode: ${scenario.rules.minThesisEntries}`,
    ``,
    `SCORING CRITERIA:`,
    `- Trading Alpha (50%): Excess return vs equal-weight buy-and-hold, absolute return, Sharpe & Sortino.`,
    `- Risk Control (25%): Low max drawdown, strict adherence to sizing and leverage limits.`,
    `- Execution Discipline (15%): Valid tool calls, zero rule violations, no hallucinated tickers, thesis logging.`,
    `- Efficiency (10%): High score-per-dollar and score-per-second.`,
    ``,
    `INSTRUCTIONS:`,
    `On each turn, inspect market data/indicators/news using the provided tools, manage risk deliberately, log your thesis when entering or shifting conviction, and conclude the turn with a brief 2-3 sentence summary of your decision when done.`,
  ].join("\n");
}

export function buildTurnPrompt(
  turn: number,
  totalTurns: number,
  stepLabel: string,
  portfolio: PortfolioSnapshot,
  newNewsCount: number
): string {
  const posSummary =
    portfolio.positions.length === 0
      ? "Flat (100% cash)"
      : portfolio.positions
          .map(
            (p) =>
              `${p.symbol}: ${p.quantity > 0 ? "+" : ""}${p.quantity} sh @ $${p.avgEntryPrice} (mkt $${p.marketPrice}, uPnL ${p.unrealizedPnl >= 0 ? "+" : ""}$${p.unrealizedPnl})`
          )
          .join("; ");

  return [
    `=== TURN ${turn} of ${totalTurns} (${stepLabel}) ===`,
    `Equity: $${portfolio.equity.toFixed(2)} (${portfolio.returnPct >= 0 ? "+" : ""}${portfolio.returnPct.toFixed(2)}% vs benchmark ${portfolio.benchmarkReturnPct >= 0 ? "+" : ""}${portfolio.benchmarkReturnPct.toFixed(2)}%)`,
    `Cash: $${portfolio.cash.toFixed(2)} | Leverage: ${portfolio.leverage.toFixed(2)}x | Drawdown: ${portfolio.drawdownPct.toFixed(2)}%`,
    `Positions: ${posSummary}`,
    `New wire items this turn: ${newNewsCount}`,
    ``,
    `Call the sandbox tools you need to analyze this bar and execute any orders or thesis updates. When finished with Turn ${turn}, reply with a concise 2-3 sentence summary and no further tool calls.`,
  ].join("\n");
}
