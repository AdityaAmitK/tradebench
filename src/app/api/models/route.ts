import { NextRequest, NextResponse } from "next/server";
import { fetchOpenRouterCatalog, loadPricingTable } from "@/engine/pricing";
import { isPublicReadOnly } from "@/lib/runtime-mode";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (isPublicReadOnly()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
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
        supportedThinking: ["none", "low", "medium", "high", "max"],
        pricing: pricing.models["claude-haiku-5-5"] ?? pricing.default,
      },
      {
        id: "claude-fable-5-1",
        displayName: "Claude Fable 5.1",
        family: "Claude",
        runner: "t3-cli" as const,
        cliHarness: "claude" as const,
        supportedThinking: ["none", "low", "medium", "high", "max"],
        pricing: pricing.models["claude-fable-5-1"] ?? pricing.default,
      },
      {
        id: "claude-fable-5-2",
        displayName: "Claude Fable 5.2",
        family: "Claude",
        runner: "t3-cli" as const,
        cliHarness: "claude" as const,
        supportedThinking: ["none", "low", "medium", "high", "max"],
        pricing: pricing.models["claude-fable-5-2"] ?? pricing.default,
      },
      {
        id: "gpt-6.2-sol",
        displayName: "GPT-6.2 Sol",
        family: "Codex",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high", "max"],
        pricing: pricing.models["gpt-6.2-sol"] ?? pricing.default,
      },
      {
        id: "gpt-6.2-astra",
        displayName: "GPT-6.2 Astra",
        family: "Codex",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high", "max"],
        pricing: pricing.models["gpt-6.2-astra"] ?? pricing.default,
      },
      {
        id: "gpt-6.1-sol",
        displayName: "GPT-6.1 Sol",
        family: "Codex",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high", "max"],
        pricing: pricing.models["gpt-6.1-sol"] ?? pricing.default,
      },
      {
        id: "gpt-6.1-terra",
        displayName: "GPT-6.1 Terra",
        family: "Codex",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high", "max"],
        pricing: pricing.models["gpt-6.1-terra"] ?? pricing.default,
      },
      {
        id: "gpt-6-luna",
        displayName: "GPT-6 Luna",
        family: "Codex",
        runner: "t3-cli" as const,
        cliHarness: "codex" as const,
        supportedThinking: ["low", "medium", "high", "max"],
        pricing: pricing.models["gpt-6-luna"] ?? pricing.default,
      },
      {
        id: "gemini-4-neon",
        displayName: "Gemini 4 Neon",
        family: "Gemini",
        runner: "t3-cli" as const,
        cliHarness: "gemini" as const,
        supportedThinking: ["low", "medium", "high", "max"],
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
