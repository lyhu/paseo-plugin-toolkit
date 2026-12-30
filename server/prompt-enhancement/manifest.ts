import { constants, existsSync } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { join } from "node:path";

export type CommandName = "build" | "test" | "lint" | "typecheck";
export type Commands = Partial<Record<CommandName, string>>;

export interface PackageManifest {
  workspaces?: unknown;
  bin?: unknown;
  module?: string;
  types?: string;
  exports?: unknown;
  engines?: Record<string, string>;
  packageManager?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

export interface ManifestFacts {
  languages: string[];
  packageManagers: string[];
  commands: Commands;
  frameworks: string[];
  hasFrontend: boolean;
  hasBackend: boolean;
  conventions: string[];
  constraints: string[];
}

interface ManifestSpec {
  file: string;
  language: string;
  packageManager: string;
  /** Commands the toolchain guarantees, so they count as evidence rather than invention. */
  internal: Commands;
}

const MANIFESTS: ManifestSpec[] = [
  { file: "package.json", language: "typescript", packageManager: "npm", internal: {} },
  { file: "pyproject.toml", language: "python", packageManager: "uv", internal: {} },
  { file: "requirements.txt", language: "python", packageManager: "pip", internal: {} },
  {
    file: "Cargo.toml",
    language: "rust",
    packageManager: "cargo",
    internal: { build: "cargo build", test: "cargo test" },
  },
  {
    file: "go.mod",
    language: "go",
    packageManager: "go",
    internal: { build: "go build ./...", test: "go test ./..." },
  },
  { file: "pom.xml", language: "java", packageManager: "maven", internal: { test: "mvn -q test" } },
  {
    file: "build.gradle",
    language: "java",
    packageManager: "gradle",
    internal: { test: "./gradlew test" },
  },
  { file: "Gemfile", language: "ruby", packageManager: "bundler", internal: {} },
  { file: "composer.json", language: "php", packageManager: "composer", internal: {} },
];

export const FRONTEND_PACKAGES = new Set([
  "react",
  "next",
  "vue",
  "nuxt",
  "svelte",
  "@angular/core",
  "solid-js",
  "astro",
  "@remix-run/react",
]);
export const BACKEND_PACKAGES = new Set([
  "express",
  "fastify",
  "koa",
  "@nestjs/core",
  "hono",
  "graphql",
  "@apollo/server",
]);

const TOOLING = new Map([
  ["eslint", "ESLint"],
  ["prettier", "Prettier"],
  ["@biomejs/biome", "Biome"],
  ["typescript", "TypeScript"],
  ["vitest", "Vitest"],
  ["jest", "Jest"],
  ["playwright", "Playwright"],
  ["vite", "Vite"],
]);

/** 作为增强上下文摘录的工作区根目录说明文档。 */
export const CONTEXT_REFERENCES = ["README.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md"];

/**
 * 存在但未能作为摘录使用的说明文档：符号链接、硬链接、特殊文件、读取时被替换或内容为空。
 * 只返回文件名，供预览告知用户哪些材料未发送。
 */
export async function skippedReferences(
  root: string,
  references: readonly { path: string }[],
): Promise<string[]> {
  const used = new Set(references.map(({ path }) => path));
  const skipped: string[] = [];
  for (const name of CONTEXT_REFERENCES) {
    if (used.has(name)) continue;
    if (await lstat(join(root, name)).catch(() => null)) skipped.push(name);
  }
  return skipped;
}

/** 只读工作区根目录下固定名称的普通文件。截断摘录时不输出半个字符。 */
export async function readContextFile(root: string, name: string, excerpt = false) {
  if (!name || /[/\\]/.test(name)) return "";
  const path = join(root, name);
  let file;
  try {
    const before = await lstat(path);
    const limit = excerpt ? 4096 : 1024 * 1024;
    if (!before.isFile() || before.nlink !== 1 || (!excerpt && before.size > limit)) return "";
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = await file.stat();
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1)
      return "";
    const buf = Buffer.alloc(Math.min(stat.size, limit));
    const { bytesRead } = await file.read(buf, 0, buf.length, 0);
    if (!excerpt && bytesRead !== stat.size) return "";
    return new StringDecoder("utf8").write(buf.subarray(0, bytesRead));
  } catch {
    return "";
  } finally {
    await file?.close().catch(() => {});
  }
}

export async function readPackageManifest(root: string): Promise<PackageManifest | undefined> {
  try {
    return JSON.parse(await readContextFile(root, "package.json")) as PackageManifest;
  } catch {
    return undefined;
  }
}

/** Languages, runners, toolchain-guaranteed commands and declared tooling, all read from disk. */
export async function readManifestFacts(
  root: string,
  loadedManifest?: PackageManifest | null,
): Promise<ManifestFacts> {
  const facts: ManifestFacts = {
    languages: [],
    packageManagers: [],
    commands: {},
    frameworks: [],
    hasFrontend: false,
    hasBackend: false,
    conventions: [],
    constraints: [],
  };
  for (const spec of MANIFESTS) {
    if (!existsSync(join(root, spec.file))) continue;
    pushUnique(facts.languages, spec.language);
    pushUnique(facts.packageManagers, spec.packageManager);
    for (const name of Object.keys(spec.internal) as CommandName[])
      if (!facts.commands[name]) facts.commands[name] = spec.internal[name];
  }
  if (/"strict"\s*:\s*true/.test(await readContextFile(root, "tsconfig.json")))
    facts.constraints.push("TypeScript 开启了 strict");
  const manifest = loadedManifest === undefined ? await readPackageManifest(root) : loadedManifest;
  if (!manifest) return facts;
  const runner = detectRunner(root, manifest);
  pushUnique(facts.packageManagers, runner);
  const scripts = manifest.scripts ?? {};
  const typecheckName = scripts.typecheck
    ? "typecheck"
    : scripts["type-check"]
      ? "type-check"
      : scripts.tsc
        ? "tsc"
        : undefined;
  const declared: [CommandName, string | undefined][] = [
    ["build", scripts.build ? "build" : undefined],
    ["test", scripts.test ? "test" : undefined],
    ["lint", scripts.lint ? "lint" : undefined],
    ["typecheck", typecheckName],
  ];
  for (const [name, scriptName] of declared)
    if (scriptName && !facts.commands[name]) facts.commands[name] = qualify(runner, scriptName);
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
    if (FRONTEND_PACKAGES.has(name)) facts.hasFrontend = true;
    else if (BACKEND_PACKAGES.has(name)) facts.hasBackend = true;
    else continue;
    pushUnique(facts.frameworks, name);
  }
  const tools = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
    .filter((name) => TOOLING.has(name))
    .map((name) => TOOLING.get(name));
  if (tools.length) facts.conventions.push(`工具链：${tools.join("、")}`);
  if (manifest.engines?.node) facts.constraints.push(`Node 版本约束：${manifest.engines.node}`);
  if (manifest.packageManager) facts.constraints.push(`包管理器锁定为 ${manifest.packageManager}`);
  return facts;
}

function detectRunner(root: string, manifest: PackageManifest): string {
  const declared = manifest.packageManager?.split("@")[0];
  if (declared) return declared;
  if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(root, "yarn.lock"))) return "yarn";
  if (existsSync(join(root, "bun.lockb"))) return "bun";
  return "npm";
}

function qualify(runner: string, script: string): string {
  return runner === "npm" ? `npm run ${script}` : `${runner} ${script}`;
}

function pushUnique(values: string[], value: string) {
  if (!values.includes(value)) values.push(value);
}
