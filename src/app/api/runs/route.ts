import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isCliRunnerAllowed, isPublicReadOnly } from "@/lib/runtime-mode";
import { listJobs, startMatrixJob } from "@/runners/orchestrator";
import { queryRuns } from "@/storage/db";
import type { RunnerKind, ThinkingLevel } from "@/engine/types";

export const dynamic = "force-dynamic";

const LaunchMatrixSchema = z.object({
  scenarioIds: z.array(z.string().min(1)).min(1),
  models: z
    .array(
      z.object({
        model: z.string().min(1),
        runner: z.enum(["t3-cli", "openrouter"]),
        cliHarness: z.enum(["claude", "codex", "gemini"]).optional(),
      })
    )
    .min(1),
  thinkingLevels: z
    .array(z.enum(["none", "low", "medium", "high", "max"]))
    .min(1),
  apiKey: z.string().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const scenarioId = sp.get("scenarioId") || undefined;
    const runner = (sp.get("runner") || undefined) as RunnerKind | undefined;
    const thinkingLevel = (sp.get("thinkingLevel") || undefined) as
      | ThinkingLevel
      | undefined;

    const runs = queryRuns({ scenarioId, runner, thinkingLevel });
    const jobs = isPublicReadOnly() ? [] : listJobs().slice(0, 15);
    return NextResponse.json({ runs, jobs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (isPublicReadOnly()) {
    return NextResponse.json(
      { error: "Run launching is disabled in public read-only mode." },
      { status: 403 }
    );
  }
  try {
    const body = await request.json();
    const parsed = LaunchMatrixSchema.parse(body);

    if (
      parsed.models.some((m) => m.runner === "t3-cli") &&
      !isCliRunnerAllowed()
    ) {
      return NextResponse.json(
        {
          error:
            "Local CLI runner is disabled. Set TRADEBENCH_ALLOW_CLI_RUNNER=true in a private local environment to enable it.",
        },
        { status: 403 }
      );
    }

    const job = startMatrixJob({
      scenarioIds: parsed.scenarioIds,
      models: parsed.models,
      thinkingLevels: parsed.thinkingLevels,
      apiKey: parsed.apiKey,
    });

    return NextResponse.json({ job }, { status: 202 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
