import { describe, expect, it } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const runtimeRoot = new URL("../..", import.meta.url).pathname;

/**
 * 宿主用 `npm install --omit=dev` 安装插件，只装 `dependencies`。任何在源码里出现的
 * 非宿主模块都必须列在 `dependencies` 里，否则安装后编译会报
 * "Could not resolve type dependency"。宿主提供的模块见下表。
 */
const HOST_PROVIDED = [
  /^@getpaseo\/plugin(\/|$)/,
  /^react(-dom|-native)?(\/|$)/,
  /^zod(\/|$)/,
  /^@tanstack\/react-query(\/|$)/,
  /^node:/,
];

function isTypeOnlyClause(clause: string): boolean {
  const trimmed = clause.trim();
  if (/^type\b/.test(trimmed)) return true;
  const braced = /^\{\s*([\s\S]*?)\s*\}$/.exec(trimmed);
  if (!braced) return false;
  const specifiers = braced[1]!
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return specifiers.length > 0 && specifiers.every((entry) => /^type\s+/.test(entry));
}

function findMissingDependencies(
  source: string,
  file: string,
  dependencies: Record<string, string>,
): Map<string, string> {
  const missing = new Map<string, string>();
  // 只认行首的 import/export 与 require()，避免匹配注释里的引号文本。
  const pattern =
    /^(?:import|export)\s+([^'"]*?)from\s*"([^"]+)"|^\s*import\s*"([^"]+)"|\brequire\(\s*"([^"]+)"\s*\)/gm;
  for (const match of source.matchAll(pattern)) {
    const clause = match[1];
    const specifier = match[2] ?? match[3] ?? match[4]!;
    if (specifier.startsWith(".") || HOST_PROVIDED.some((rule) => rule.test(specifier))) continue;
    // 与 Paseo 编译器 compiler-build.ts 一致：仅豁免 @getpaseo/protocol/* 的纯类型导入/导出。
    if (clause && isTypeOnlyClause(clause) && specifier.startsWith("@getpaseo/protocol/")) {
      continue;
    }
    const name = specifier.startsWith("@")
      ? specifier.split("/").slice(0, 2).join("/")
      : specifier.split("/")[0]!;
    if (!(name in dependencies)) missing.set(name, file);
  }
  return missing;
}

async function* sourceFiles(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (/\.[jt]sx?$/.test(entry.name) && !/\.test\.[jt]sx?$/.test(entry.name)) yield path;
  }
}

describe("runtime dependency boundaries", () => {
  it("declares every non-host import as a runtime dependency", async () => {
    const manifest = JSON.parse(await readFile(join(runtimeRoot, "package.json"), "utf8"));
    const dependencies: Record<string, string> = manifest.dependencies ?? {};
    const missing = new Map<string, string>();

    const files = [join(runtimeRoot, "index.client.tsx"), join(runtimeRoot, "index.server.ts")];
    for (const name of ["client", "server", "shared"]) {
      for await (const file of sourceFiles(join(runtimeRoot, name))) files.push(file);
    }
    for (const file of files) {
      const source = await readFile(file, "utf8");
      for (const [name, location] of findMissingDependencies(
        source,
        file.slice(runtimeRoot.length),
        dependencies,
      )) {
        missing.set(name, location);
      }
    }

    expect([...missing]).toEqual([]);
  });

  it("allows type-only @getpaseo/protocol/* imports and rejects value or @getpaseo/client imports", () => {
    const allowed = [
      'import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";',
      'export type { ToolCallDetail } from "@getpaseo/protocol/agent-types";',
      'import {\n  type JsonValue,\n  type ToolCallDetail,\n} from "@getpaseo/protocol/agent-types";',
      'export { type CompactProviderSnapshot } from "@getpaseo/protocol/provider-snapshot-codec";',
    ].join("\n");
    expect([...findMissingDependencies(allowed, "ok.ts", {})]).toEqual([]);

    const rejected = [
      'import { parseMcpToolName } from "@getpaseo/protocol/mcp-tool-name";',
      'import { type JsonValue, parseMcpToolName } from "@getpaseo/protocol/agent-types";',
      'export { compactProviderSnapshot } from "@getpaseo/protocol/provider-snapshot-codec";',
      'import "@getpaseo/protocol/agent-types";',
      'const mod = require("@getpaseo/protocol/agent-types");',
      'import type { PaseoApi } from "@getpaseo/client";',
      'export type { PaseoApi } from "@getpaseo/client";',
      'import { createClient } from "@getpaseo/client";',
    ];
    for (const sample of rejected) {
      const found = findMissingDependencies(sample, "bad.ts", {});
      expect(found.size, sample).toBe(1);
    }
  });
});
