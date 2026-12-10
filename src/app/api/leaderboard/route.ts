import { NextRequest, NextResponse } from "next/server";
import type { RunnerKind, ThinkingLevel } from "@/engine/types";
import { queryLeaderboard } from "@/storage/db";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const modelFamily = sp.get("modelFamily") || undefined;
    const thinkingLevel = (sp.get("thinkingLevel") || undefined) as
      | ThinkingLevel
      | undefined;
    const packId = sp.get("packId") || undefined;
    const scenarioId = sp.get("scenarioId") || undefined;
    const runner = (sp.get("runner") || undefined) as RunnerKind | undefined;

    const data = queryLeaderboard({
      modelFamily,
      thinkingLevel,
      packId,
      scenarioId,
      runner,
    });

    return NextResponse.json(data, { headers: { "Cache-Control": "public, max-age=30, stale-while-revalidate=300" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
