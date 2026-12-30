import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import manifest from "../../package.json";
import lockfile from "../../package-lock.json";
import pluginManifest from "../../paseo-plugin.json";
import { PASEO_REQUIREMENT, TOOLKIT_VERSION } from "./version";

it("keeps the displayed version in sync with the manifest", () => {
  expect(manifest.version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/);
  expect(TOOLKIT_VERSION).toBe(manifest.version);
  expect(PASEO_REQUIREMENT).toBe(pluginManifest.requirements.paseo);
  expect(lockfile.version).toBe(manifest.version);
  expect(lockfile.packages[""].version).toBe(manifest.version);
  const changelog = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  expect(changelog).toContain(`## [${manifest.version}]`);
});
