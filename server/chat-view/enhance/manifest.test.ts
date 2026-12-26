import { linkSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readContextFile, readManifestFacts, skippedReferences } from "./manifest";

const roots: string[] = [];
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "toolkit-manifest-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(root, name), content, "utf8");
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("readManifestFacts", () => {
  it("reports script names rather than raw command bodies", async () => {
    const root = fixture({
      "package.json": JSON.stringify({
        name: "app",
        scripts: {
          build: "vite build && tsc",
          test: "vitest run",
          lint: "oxlint .",
          "type-check": "tsc --noEmit",
        },
      }),
    });
    const facts = await readManifestFacts(root);
    expect(facts.commands).toEqual({
      build: "npm run build",
      test: "npm run test",
      lint: "npm run lint",
      typecheck: "npm run type-check",
    });
  });

  it("reads pnpm runner and respects explicit typecheck script priority", async () => {
    const root = fixture({
      "package.json": JSON.stringify({
        name: "app",
        packageManager: "pnpm@10.0.0",
        scripts: {
          typecheck: "tsc -b",
          tsc: "tsc --noEmit",
        },
      }),
    });
    const facts = await readManifestFacts(root);
    expect(facts.commands).toEqual({ typecheck: "pnpm typecheck" });
  });
});

it("预览列出存在但未作为材料读取的说明文档", async () => {
  const root = fixture({ "CONTRIBUTING.md": "贡献说明", "CLAUDE.md": "", "target.md": "外部" });
  symlinkSync(join(root, "target.md"), join(root, "README.md"));
  linkSync(join(root, "CONTRIBUTING.md"), join(root, "AGENTS.md"));
  const references = [];
  for (const name of ["README.md", "AGENTS.md", "CLAUDE.md", "CONTRIBUTING.md"]) {
    const excerpt = (await readContextFile(root, name, true)).trim();
    if (excerpt) references.push({ path: name, excerpt });
  }
  expect(references).toEqual([]);
  expect(await skippedReferences(root, references)).toEqual([
    "README.md",
    "AGENTS.md",
    "CLAUDE.md",
    "CONTRIBUTING.md",
  ]);
  expect(await skippedReferences(root, [{ path: "README.md" }])).not.toContain("README.md");
});
