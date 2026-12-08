import { NextResponse } from "next/server";
import { loadScenario } from "@/engine/scenarios";
import { loadRunArtifactById } from "@/storage/artifacts";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const artifact = loadRunArtifactById(id);
    if (!artifact) {
      return NextResponse.json(
        { error: `Run artifact "${id}" not found` },
        { status: 404 }
      );
    }

    let scenario = null;
    try {
      scenario = loadScenario(artifact.scenarioId);
    } catch {
      // Scenario pack might have been moved; still return artifact
    }

    return NextResponse.json({ artifact, scenario });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
