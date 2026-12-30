import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 分层约束（ADR-0004）：
 * - 平台层（client/platform、server/platform）、共享内核（shared/core）与共享 UI（client/ui）
 *   不得导入任何功能 module；
 * - client / server / shared 三层之间只允许 client → shared、server → shared；
 * - 功能 module 之间不得出现依赖环。
 * 只检查运行时源码（不含测试），测试可以跨 module 组装夹具。
 */

const root = normalize(join(dirname(new URL(import.meta.url).pathname), "../.."));

/** 下层 module 及其允许导入的 module（自身总是允许）。 */
const LOWER_LAYERS: Record<string, readonly string[]> = {
  "shared/core": [],
  "server/platform": ["shared/core"],
  "client/platform": ["shared/core", "shared/settings"],
  "client/ui": ["client/platform", "shared/core"],
};

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
    if (/fixture/.test(entry.name)) return [];
    return [path];
  });
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function resolveImport(from: string, specifier: string): string | null {
  const base = normalize(join(dirname(from), specifier));
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  return candidates.find(isFile) ?? null;
}

/** module 键：`<层>/<一级目录>`；层根目录下的单文件以文件名（去扩展名）为键。 */
function moduleOf(file: string): string | null {
  const parts = relative(root, file).split(sep);
  if (!["client", "server", "shared"].includes(parts[0]!)) return null;
  if (parts.length < 2) return null;
  return `${parts[0]}/${parts[1]!.replace(/\.tsx?$/, "")}`;
}

const IMPORT_PATTERN =
  /(?:^|[\s;])(?:import|export)\s[^"';]*?from\s*["'](\.[^"']*)["']|(?:^|[\s;])import\s*["'](\.[^"']*)["']|\bimport\(\s*["'](\.[^"']*)["']\s*\)/g;

function moduleGraph(): Map<string, Map<string, string[]>> {
  const graph = new Map<string, Map<string, string[]>>();
  for (const tier of ["client", "server", "shared"]) {
    for (const file of sourceFiles(join(root, tier))) {
      const from = moduleOf(file)!;
      const edges = graph.get(from) ?? new Map<string, string[]>();
      graph.set(from, edges);
      for (const match of readFileSync(file, "utf8").matchAll(IMPORT_PATTERN)) {
        const target = resolveImport(file, (match[1] ?? match[2] ?? match[3])!);
        const to = target && moduleOf(target);
        if (!to || to === from) continue;
        const sites = edges.get(to) ?? [];
        sites.push(relative(root, file));
        edges.set(to, sites);
      }
    }
  }
  return graph;
}

/** Tarjan 强连通分量：返回规模大于 1 的分量（即依赖环）。 */
function cycles(graph: Map<string, Map<string, string[]>>): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const result: string[][] = [];
  const visit = (node: string) => {
    indices.set(node, index);
    lowlink.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node)?.keys() ?? []) {
      if (!indices.has(next)) {
        visit(next);
        lowlink.set(node, Math.min(lowlink.get(node)!, lowlink.get(next)!));
      } else if (onStack.has(next)) {
        lowlink.set(node, Math.min(lowlink.get(node)!, indices.get(next)!));
      }
    }
    if (lowlink.get(node) !== indices.get(node)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== node);
    if (component.length > 1) result.push(component.sort());
  };
  for (const node of graph.keys()) if (!indices.has(node)) visit(node);
  return result;
}

describe("module layering (ADR-0004)", () => {
  const graph = moduleGraph();

  it("keeps platform, core and shared UI modules free of feature imports", () => {
    const violations: string[] = [];
    for (const [from, allowed] of Object.entries(LOWER_LAYERS)) {
      for (const [to, sites] of graph.get(from) ?? []) {
        if (!allowed.includes(to)) violations.push(`${from} -> ${to} (${sites.join(", ")})`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("only lets client and server depend on shared, never on each other", () => {
    const violations: string[] = [];
    for (const [from, edges] of graph) {
      const tier = from.split("/")[0];
      for (const [to, sites] of edges) {
        const target = to.split("/")[0];
        if (target === tier || target === "shared") continue;
        violations.push(`${from} -> ${to} (${sites.join(", ")})`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("has no dependency cycles between modules", () => {
    expect(cycles(graph)).toEqual([]);
  });

  it("keeps markdown-find decoupled from bots", () => {
    expect(graph.get("client/markdown-find")?.has("client/bots") ?? false).toBe(false);
  });

  it("has no runtime value cycles inside server/bots", () => {
    const botsRoot = join(root, "server/bots");
    const files = sourceFiles(botsRoot);
    const fileSet = new Set(files);
    const valueGraph = new Map<string, Map<string, string[]>>();
    const VALUE_IMPORT = /(?:^|[\s;])import\s+(?!type\b)[^"';]*?from\s*["'](\.[^"']*)["']/g;
    for (const file of files) {
      const from = relative(botsRoot, file);
      const edges = new Map<string, string[]>();
      valueGraph.set(from, edges);
      for (const match of readFileSync(file, "utf8").matchAll(VALUE_IMPORT)) {
        const target = resolveImport(file, match[1]!);
        if (!target || !fileSet.has(target) || target === file) continue;
        const to = relative(botsRoot, target);
        edges.set(to, [from]);
      }
    }
    expect(cycles(valueGraph)).toEqual([]);
  });
});
