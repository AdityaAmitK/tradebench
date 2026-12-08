import { NextRequest, NextResponse } from "next/server";
import { isDirectLocalhost, isPublicReadOnly } from "@/lib/runtime-mode";
import { reindexAllRuns } from "@/storage/db";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (isPublicReadOnly() && !isDirectLocalhost(request.headers)) {
    return NextResponse.json(
      { error: "Reindex is restricted to localhost in public mode." },
      { status: 403 }
    );
  }
  try {
    const result = reindexAllRuns();
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
