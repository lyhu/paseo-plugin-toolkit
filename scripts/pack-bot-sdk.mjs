import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const dir = mkdtempSync(".bot-sdk-");
try {
  execFileSync(
    process.execPath,
    [
      "node_modules/typescript/bin/tsc",
      "shared/bots/sdk.ts",
      "--strict",
      "--skipLibCheck",
      "--target",
      "ES2022",
      "--module",
      "ESNext",
      "--moduleResolution",
      "Bundler",
      "--declaration",
      "--outDir",
      dir,
    ],
    { stdio: "inherit" },
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name: "toolkit-bot-sdk",
        version,
        type: "module",
        license: "MIT",
        exports: { types: "./sdk.d.ts", import: "./sdk.js" },
      },
      null,
      2,
    ),
  );
  copyFileSync("LICENSE.bots", join(dir, "LICENSE"));
  copyFileSync("docs/bot-sdk.md", join(dir, "README.md"));
  execFileSync("npm", ["pack", "./" + dir, "--ignore-scripts"], { stdio: "inherit" });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
