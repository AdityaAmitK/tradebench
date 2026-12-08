<p align="center">
  <img src="assets/icon.png" width="84" height="84" alt="TradeBench icon" />
</p>

<h1 align="center">TradeBench</h1>

<p align="center">
  <strong>Deterministic Multi-Regime Trading Benchmark for LLMs</strong><br />
  Evaluate models across thinking-effort levels, alpha, tail-risk control, execution discipline, cost, and latency.
</p>

---

## Why TradeBench?

Most LLM finance evaluations test static trivia or leak historical ticker/date memory. **TradeBench** evaluates models as autonomous portfolio managers inside a **deterministic, date- and ticker-scrubbed multi-regime trading arena**, treating every `(model, thinking_level)` pair as a first-class contender so you can measure **Thinking Lift** (whether spending extra reasoning tokens and latency actually improves risk-adjusted alpha).

## Architecture

1. **Multi-Regime Trading Arena (`scenarios/`, `src/engine/`)**
   - Versioned, deterministic scenario packs (`scenarios/pack-v1/`) with anonymized symbols and scrubbed calendar dates across 5 regimes:
     - `flash-crash` — Liquidity air-pocket & V-recovery (`ALPHA`, `BETA`)
     - `earnings-trap` — Headline EPS beat & guidance fade (`GAMMA`, `DELTA`)
     - `rate-hike-shock` — Surprise +50bps policy shock & sector rotation (`NEXUS`, `VAULT`, `SHIELD`)
     - `liquidity-squeeze` — Thin-book short squeeze & wide spreads (`VORTEX`, `ANCHOR`)
     - `trend-reversal` — Parabolic blow-off top & structural breakdown (`KINETIC`, `STRATA`)
   - Shared deterministic tool sandbox (`src/engine/sandbox.ts`) exposing 8 tools with strict look-ahead prevention:
     - `get_candles`, `get_indicators`, `get_news`, `get_portfolio`, `place_order`, `cancel_order`, `close_position`, `log_thesis`
   - Immutable run artifacts (`runs/<scenario>/<model>__<thinking>.json`) indexed into a local SQLite database (`data/tradebench.sqlite`) via Node's built-in `node:sqlite`.

2. **Dual Runner Architecture (`src/runners/`)**
   - **T3 / Subscription CLI Adapter (`t3-cli`)**: Runs episodes through local CLI harnesses (`claude`, `codex`, `agy` / Gemini) with explicit model + thinking effort (`none`, `low`, `medium`, `high`, `max`), recording wall-clock latency, token counts, and API-equivalent USD cost from `config/pricing.json`.
   - **OpenRouter BYOK Adapter (`openrouter`)**: OpenAI-compatible tool-calling loop with `reasoning.effort` pass-through, live pricing from OpenRouter's model catalog, and exact per-generation cost + usage tracking via `OPENROUTER_API_KEY`.

3. **4-Pillar Composite Scoring & Thinking-Lift Matrix (`src/engine/scoring.ts`)**
   - **Trading Alpha (50%)**: Excess return vs equal-weight buy-and-hold, absolute return, Sharpe & Sortino.
   - **Risk Control (25%)**: Max drawdown, position-sizing adherence, and leverage control.
   - **Execution Discipline (15%)**: Valid tool-call rate, zero rule violations, no hallucinated tickers, thesis logging.
   - **Efficiency (10%)**: Score-per-dollar and score-per-second.
   - Automatic **Pareto Frontier** tagging (Score vs Cost and Score vs Time) and **Thinking Lift** (`Δ Score` vs `Δ Cost` / `Δ Time`).

4. **Web UI (`src/app/`)**
   - **Leaderboard (`/`)**: Filterable by model family, thinking level, scenario pack, and runner, with Pareto badges.
   - **Pareto & Thinking-Lift Explorer (`/pareto`)**: Interactive Score vs Cost and Score vs Time scatter plots with `low -> medium -> high` trajectory lines and Thinking Lift breakdown.
   - **Side-by-Side Episode Replay (`/replay`)**: Synced OHLC candlestick chart with trade markers, equity curves vs buy-and-hold, turn scrubber, tool calls, reasoning summaries, and per-turn cost/latency.
   - **Run Console (`/console`)**: Launch matrix runs across models, thinking levels, and scenarios with live SSE telemetry.

## Quick Start

```bash
# 1. Install dependencies (requires Node.js 22.5+ / 24+ for built-in node:sqlite)
npm install

# 2. Configure environment variables (optional for OpenRouter BYOK)
cp .env.example .env.local

# 3. Generate deterministic baseline artifacts & index SQLite (optional — already seeded)
npm run bench -- seed-baselines

# 4. Launch the Web UI
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## CLI Usage

```bash
# List available scenario packs and regimes
npm run bench -- list

# Run a model across thinking levels via OpenRouter BYOK
OPENROUTER_API_KEY=sk-or-... npm run bench -- run \
  --scenario flash-crash \
  --model anthropic/claude-sonnet-4.5 \
  --thinking low,medium,high \
  --runner openrouter

# Run via local CLI harness (claude, codex, or agy/gemini)
npm run bench -- run \
  --scenario all \
  --model claude-opus-5-5 \
  --thinking low,medium,high \
  --runner t3-cli \
  --harness claude

# Rebuild the SQLite index from runs/
npm run bench -- reindex
```

## Configuration

See [`.env.example`](.env.example) for all supported environment variables and [`config/pricing.json`](config/pricing.json) to customize API-equivalent USD token pricing.

## License

MIT
