import fs from "node:fs";
import path from "node:path";

export interface ModelPricingEntry {
  family: string;
  provider: string;
  displayName: string;
  inputPer1M: number;
  outputPer1M: number;
  reasoningPer1M: number;
  cachedInputPer1M: number;
}

export interface PricingTable {
  version: string;
  updatedAt: string;
  currency: string;
  models: Record<string, ModelPricingEntry>;
  default: ModelPricingEntry;
}

let cachedTable: PricingTable | null = null;

export function loadPricingTable(): PricingTable {
  if (cachedTable) return cachedTable;
  const filePath = path.join(process.cwd(), "config", "pricing.json");
  const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as PricingTable;
  cachedTable = raw;
  return raw;
}

export function resolveModelPricing(modelId: string): ModelPricingEntry {
  const table = loadPricingTable();
  if (table.models[modelId]) return table.models[modelId];

  // Try matching suffix after provider prefix (e.g. "anthropic/claude-opus-4.5" vs "claude-opus-4.5")
  const normalized = modelId.toLowerCase();
  for (const [key, entry] of Object.entries(table.models)) {
    const k = key.toLowerCase();
    if (k === normalized || k.endsWith(`/${normalized}`) || normalized.endsWith(`/${k}`)) {
      return entry;
    }
  }

  return {
    ...table.default,
    displayName: modelId,
    family: inferModelFamily(modelId),
  };
}

export function inferModelFamily(modelId: string): string {
  const m = modelId.toLowerCase();
  if (m.includes("claude")) return "Claude";
  if (m.includes("gpt") || m.includes("openai") || m.includes("/o1") || m.includes("/o3") || m.includes("/o4")) {
    return "OpenAI";
  }
  if (m.includes("gemini")) return "Gemini";
  if (m.includes("deepseek")) return "DeepSeek";
  if (m.includes("qwen")) return "Qwen";
  if (m.includes("llama")) return "Llama";
  if (m.includes("grok")) return "Grok";
  return "Other";
}

export function calculateCostUsd(
  pricing: Pick<ModelPricingEntry, "inputPer1M" | "outputPer1M" | "reasoningPer1M" | "cachedInputPer1M">,
  usage: {
    inputTokens: number;
    outputTokens: number;
    reasoningTokens?: number;
    cachedInputTokens?: number;
  }
): number {
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
  const uncachedInput = Math.max(0, usage.inputTokens - cached);
  const reasoning = usage.reasoningTokens ?? 0;
  const regularOutput = Math.max(0, usage.outputTokens);

  const cost =
    (uncachedInput / 1_000_000) * pricing.inputPer1M +
    (cached / 1_000_000) * pricing.cachedInputPer1M +
    (regularOutput / 1_000_000) * pricing.outputPer1M +
    (reasoning / 1_000_000) * pricing.reasoningPer1M;

  return Math.round(cost * 1_000_000) / 1_000_000;
}

export interface OpenRouterCatalogModel {
  id: string;
  name: string;
  contextLength: number;
  pricing: {
    inputPer1M: number;
    outputPer1M: number;
    reasoningPer1M: number;
    cachedInputPer1M: number;
  };
  supportedParameters: string[];
}

let openRouterCatalogCache: { fetchedAt: number; models: OpenRouterCatalogModel[] } | null = null;
const CATALOG_TTL_MS = 10 * 60 * 1000;

export async function fetchOpenRouterCatalog(
  force = false
): Promise<OpenRouterCatalogModel[]> {
  if (
    !force &&
    openRouterCatalogCache &&
    Date.now() - openRouterCatalogCache.fetchedAt < CATALOG_TTL_MS
  ) {
    return openRouterCatalogCache.models;
  }

  const baseUrl = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (process.env.OPENROUTER_API_KEY) {
    headers.Authorization = `Bearer ${process.env.OPENROUTER_API_KEY}`;
  }

  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter catalog fetch failed: HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    data?: Array<{
      id: string;
      name?: string;
      context_length?: number;
      supported_parameters?: string[];
      pricing?: {
        prompt?: string;
        completion?: string;
        internal_reasoning?: string;
        input_cache_read?: string;
      };
    }>;
  };

  const models: OpenRouterCatalogModel[] = (json.data ?? []).map((item) => {
    const promptPerTok = Number(item.pricing?.prompt ?? 0) || 0;
    const completionPerTok = Number(item.pricing?.completion ?? 0) || 0;
    const reasoningPerTok = Number(item.pricing?.internal_reasoning ?? completionPerTok) || completionPerTok;
    const cachedPerTok = Number(item.pricing?.input_cache_read ?? promptPerTok * 0.25) || promptPerTok * 0.25;
    return {
      id: item.id,
      name: item.name || item.id,
      contextLength: item.context_length ?? 128000,
      pricing: {
        inputPer1M: Math.round(promptPerTok * 1_000_000 * 1000) / 1000,
        outputPer1M: Math.round(completionPerTok * 1_000_000 * 1000) / 1000,
        reasoningPer1M: Math.round(reasoningPerTok * 1_000_000 * 1000) / 1000,
        cachedInputPer1M: Math.round(cachedPerTok * 1_000_000 * 1000) / 1000,
      },
      supportedParameters: item.supported_parameters ?? [],
    };
  });

  openRouterCatalogCache = { fetchedAt: Date.now(), models };
  return models;
}
