import fs from "node:fs";
import path from "node:path";
import type { RunArtifact, ThinkingLevel } from "../engine/types";

export function getRunsDir(): string {
  const rel = process.env.TRADEBENCH_RUNS_DIR || "runs";
  return path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);
}

export function slugifyModel(model: string): string {
  return model
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function buildArtifactRelativePath(
  scenarioId: string,
  model: string,
  thinkingLevel: ThinkingLevel
): string {
  const modelSlug = slugifyModel(model);
  return path.posix.join("runs", scenarioId, `${modelSlug}__${thinkingLevel}.json`);
}

export function buildRunId(
  scenarioId: string,
  model: string,
  thinkingLevel: ThinkingLevel
): string {
  return `${scenarioId}__${slugifyModel(model)}__${thinkingLevel}`;
}

export function writeRunArtifact(artifact: RunArtifact): string {
  const runsDir = getRunsDir();
  const scenarioDir = path.join(runsDir, artifact.scenarioId);
  fs.mkdirSync(scenarioDir, { recursive: true });

  const fileName = `${slugifyModel(artifact.model)}__${artifact.thinkingLevel}.json`;
  const fullPath = path.join(scenarioDir, fileName);

  // Immutable write via atomic temp file rename
  const tmpPath = `${fullPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(artifact, null, 2) + "\n", "utf-8");
  fs.renameSync(tmpPath, fullPath);
  return fullPath;
}

export function readRunArtifactByPath(absPath: string): RunArtifact | null {
  if (!fs.existsSync(absPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(absPath, "utf-8")) as RunArtifact;
  } catch {
    return null;
  }
}

export function scanAllRunArtifacts(): RunArtifact[] {
  const runsDir = getRunsDir();
  if (!fs.existsSync(runsDir)) return [];

  const artifacts: RunArtifact[] = [];
  const scenarioEntries = fs.readdirSync(runsDir, { withFileTypes: true });
  for (const entry of scenarioEntries) {
    if (!entry.isDirectory()) continue;
    const scenarioDir = path.join(runsDir, entry.name);
    const files = fs.readdirSync(scenarioDir, { withFileTypes: true });
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith(".json")) continue;
      const parsed = readRunArtifactByPath(path.join(scenarioDir, file.name));
      if (parsed && parsed.runId && parsed.scenarioId) {
        artifacts.push(parsed);
      }
    }
  }
  return artifacts;
}

export function loadRunArtifactById(runId: string): RunArtifact | null {
  const runsDir = getRunsDir();
  if (!fs.existsSync(runsDir)) return null;

  // Fast path: parse scenarioId prefix from runId (<scenarioId>__<modelSlug>__<thinking>)
  const firstSep = runId.indexOf("__");
  if (firstSep > 0) {
    const scenarioId = runId.slice(0, firstSep);
    const rest = runId.slice(firstSep + 2);
    const candidate = path.join(runsDir, scenarioId, `${rest}.json`);
    const direct = readRunArtifactByPath(candidate);
    if (direct && direct.runId === runId) return direct;
  }

  // Fallback scan
  for (const art of scanAllRunArtifacts()) {
    if (art.runId === runId) return art;
  }
  return null;
}
