import { NextRequest, NextResponse } from "next/server";
import { fetchOpenRouterCatalog, loadPricingTable } from "@/engine/pricing";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const pricing = loadPricingTable();
    const includeLive = request.nextUrl.searchParams.get("live") === "1";

    const t3Presets = [
      {
        id: "claude-opus-5-5",
        displayName: "Claude Opus 5.5",
        family: "Claude",
        runner: "t3-cli" as const,
        cliHarness: "claude" as const,
        supportedThinking: ["none", "low", "medium", "high", "max"],
        pricing: pricing.models["claude-opus-5-5"] ?? pricing.default,
      },
      {
        id: "claude-haiku-5-5",
        displayName: "Claude Haiku 5.5",
        family: "Claude",
        runner: "t3-cli" as const,
        cliHarness: "claude" as const,
        supportedThinking: ["none", "low", "medium", "high"],
        pricing: pricing.models["claude-haiku-5-5"] ?? pricing.default,
      },
      {
        id: "gpt-6.2-sol",
        displayName: "GPT-6.2 Sol",
        family: "OpenAI",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high", "max"],
        pricing: pricing.models["gpt-6.2-sol"] ?? pricing.default,
      },
      {
        id: "gpt-6.1-terra",
        displayName: "GPT-6.1 Terra",
        family: "OpenAI",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high"],
        pricing: pricing.models["gpt-6.1-terra"] ?? pricing.default,
      },
      {
        id: "gemini-4-neon",
        displayName: "Gemini 4 Neon",
        family: "Gemini",
        runner: "t3-cli" as const,
        cliHarness: "gemini" as const,
        supportedThinking: ["low", "medium", "high"],
        pricing: pricing.models["gemini-4-neon"] ?? pricing.default,
      },
    ];

    const openRouterPresets = Object.entries(pricing.models)
      .filter(([id]) => id.includes("/"))
      .map(([id, entry]) => ({
        id,
        displayName: entry.displayName,
        family: entry.family,
        runner: "openrouter" as const,
        supportedThinking: ["none", "low", "medium", "high", "max"],
        pricing: entry,
      }));

    let openRouterCatalogCount = 0;
    let openRouterLiveError: string | null = null;
    if (includeLive) {
      try {
        const live = await fetchOpenRouterCatalog();
        openRouterCatalogCount = live.length;
      } catch (err) {
        openRouterLiveError = err instanceof Error ? err.message : String(err);
      }
    }

    return NextResponse.json({
      openRouterConfigured: Boolean(process.env.OPENROUTER_API_KEY),
      openRouterCatalogCount,
      openRouterLiveError,
      t3Presets,
      openRouterPresets,
      pricingVersion: pricing.version,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
