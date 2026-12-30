import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";
import type { EnvironmentProfile, ProjectKind } from "../../shared/prompt-enhancement";
import {
  CONTEXT_REFERENCES,
  readManifestFacts,
  readContextFile,
  readPackageManifest,
  type ManifestFacts,
  type PackageManifest,
} from "./manifest";

const execFileAsync = promisify(execFile);

/**
 * Read-only evidence collection. Every value answers "what did I actually read"; the project kind
 * is derived from those reads, never guessed. Any failure degrades to `unknown` rather than
 * aborting the enhancement.
 */
const GIT_TIMEOUT_MS = 1500;
const REFERENCES = CONTEXT_REFERENCES;
const MONOREPO_MARKERS = new Set(["pnpm-workspace.yaml", "lerna.json", "nx.json", "turbo.json"]);
const SOURCE_DIRECTORIES = ["src", "app", "packages", "lib"];
const TEST_DIRECTORIES = new Set(["__tests__", "test", "tests", "spec"]);

export async function collectEnvironmentProfile(root: string): Promise<EnvironmentProfile> {
  const profile: EnvironmentProfile = {
    root,
    projectKind: "unknown",
    languages: [],
    packageManagers: [],
    frameworks: [],
    commands: {},
    conventions: [],
    constraints: [],
    hotspots: [],
    references: [],
  };
  try {
    // 单次异步目录扫描 + 并行读取 manifest、热点文件与参考文档，减少 /enhance 探测串行延迟。
    const [entries, manifest, references] = await Promise.all([
      safeEntries(root),
      readPackageManifest(root),
      readReferences(root),
    ]);
    const [facts, hotspots] = await Promise.all([
      readManifestFacts(root, manifest ?? null),
      collectHotspots(root, entries),
    ]);
    profile.languages = facts.languages;
    profile.packageManagers = facts.packageManagers;
    profile.frameworks = facts.frameworks;
    profile.commands = facts.commands;
    profile.conventions = facts.conventions;
    profile.constraints = facts.constraints;
    profile.projectKind = detectKind(entries, facts, manifest);
    profile.hotspots = hotspots;
    profile.references = references;
    if (entries.some((entry) => entry.isDirectory() && TEST_DIRECTORIES.has(entry.name)))
      profile.conventions.push("使用独立测试目录");
  } catch {
    // Keep whatever was read; a partial profile still beats no profile.
  }
  return profile;
}

function detectKind(
  entries: readonly Dirent[],
  facts: ManifestFacts,
  manifest: PackageManifest | undefined,
): ProjectKind {
  if (entries.some((entry) => MONOREPO_MARKERS.has(entry.name))) return "monorepo";
  if (!manifest)
    return entries.filter((entry) => entry.isFile() && entry.name.endsWith(".md")).length >= 3
      ? "docs"
      : "unknown";
  if (manifest.workspaces) return "monorepo";
  if (facts.hasFrontend) return "frontend";
  if (facts.hasBackend) return "backend";
  if (manifest.bin) return "cli";
  if (manifest.scripts?.start && !manifest.scripts?.build) return "cli";
  if (manifest.exports || manifest.types || manifest.module) return "library";
  return "unknown";
}

async function collectHotspots(
  root: string,
  entries: readonly Dirent[],
): Promise<EnvironmentProfile["hotspots"]> {
  const hasGit = entries.some((entry) => entry.name === ".git");
  const changed = hasGit ? await readChangedFiles(root) : [];
  if (changed.length)
    return changed.map((path) => ({ path, reason: "\u5de5\u4f5c\u533a\u5df2\u6539\u52a8" }));
  return entries
    .filter((entry) => entry.isDirectory() && SOURCE_DIRECTORIES.includes(entry.name))
    .slice(0, 3)
    .map((entry) => ({ path: entry.name, reason: "\u4e3b\u8981\u6e90\u7801\u76ee\u5f55" }));
}

/** Git is consulted only for a worktree view; any failure leaves the profile without hotspots. */
async function readChangedFiles(root: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain"], {
      cwd: root,
      encoding: "utf8",
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
    });
    return stdout
      .split("\n")
      .map((line) => line.slice(3).trim())
      .filter((line) => line.length > 0)
      .slice(0, 5);
  } catch {
    return [];
  }
}

async function readReferences(root: string): Promise<EnvironmentProfile["references"]> {
  const excerpts = await Promise.all(
    REFERENCES.map(async (name) => ({
      path: name,
      excerpt: (await readContextFile(root, name, true)).trim(),
    })),
  );
  return excerpts.filter((item) => item.excerpt.length > 0);
}

async function safeEntries(root: string): Promise<Dirent[]> {
  try {
    return await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
}
