import { NextRequest, NextResponse } from "next/server";
import {
  listAllScenarios,
  listScenarioPacks,
  loadScenario,
} from "@/engine/scenarios";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const id = sp.get("id");
    const packId = sp.get("packId") || undefined;

    if (id) {
      const scenario = loadScenario(id);
      return NextResponse.json({ scenario }, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=600" } });
    }

    const packs = listScenarioPacks();
    const scenarios = listAllScenarios(packId).map((s) => ({
      id: s.id,
      packId: s.packId,
      version: s.version,
      name: s.name,
      regime: s.regime,
      difficulty: s.difficulty,
      description: s.description,
      briefing: s.briefing,
      anonymizationNote: s.anonymizationNote,
      warmupBars: s.warmupBars,
      totalTurns: s.totalTurns,
      rules: s.rules,
      symbols: s.symbols.map((sym) => ({
        symbol: sym.symbol,
        sector: sym.sector,
        avgSpreadBps: sym.avgSpreadBps,
        barCount: sym.candles.length,
      })),
      newsCount: s.news.length,
    }));

    return NextResponse.json({ packs, scenarios }, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=600" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
