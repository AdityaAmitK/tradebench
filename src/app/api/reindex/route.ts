import { NextResponse } from "next/server";
import { reindexAllRuns } from "@/storage/db";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const result = reindexAllRuns();
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
