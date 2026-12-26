import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  hostBotSettings,
  protectMcpConfig,
  resolveMcpConfig,
  publicMcpConfig,
} from "./mcp-private";
import { botSettings } from "../../shared/bots/bot";
import { addMcpServers } from "../../shared/bots/library";

it("旧设置迁移、订阅、重读与修改均不回传 MCP 凭据", async () => {
  const home = mkdtempSync(join(tmpdir(), "toolkit-private-"));
  vi.stubEnv("PASEO_HOME", home);
  try {
    const config = {
      type: "http" as const,
      url: "https://example.org/mcp?token=MARKERurl",
      headers: { Authorization: "MARKERkey" },
    };
    const { library } = addMcpServers({ mcpServers: [], skills: [] }, [
      { name: "server", enabled: true, config },
    ]);
    const read = async (value: unknown) =>
      (await hostBotSettings.schema.parseAsync(value)).library!.mcpServers[0]!.config;
    library.mcpServers[0]!.checkError = "MARKERkey";
    const migrated = await hostBotSettings.schema.parseAsync({ library });
    expect(JSON.stringify(migrated)).not.toContain("MARKER");
    const saved = migrated.library!.mcpServers[0]!.config;
    expect(JSON.stringify(saved)).not.toContain("MARKER");
    expect(publicMcpConfig(saved)).not.toHaveProperty("hostRef");
    expect(statSync(join(home, "toolkit", "mcp", "host.key")).mode & 0o777).toBe(0o600);
    library.mcpServers[0]!.config = saved;
    const again = await read(botSettings.schema.parse(JSON.parse(JSON.stringify({ library }))));
    expect(again).toEqual(saved);
    expect(resolveMcpConfig(again)).toEqual(config);
    if (saved.type !== "http") throw Error();
    expect(() => protectMcpConfig({ ...saved, url: "https://other.example/mcp" })).toThrow();
    expect(
      resolveMcpConfig(protectMcpConfig({ ...saved, headers: { Authorization: "new" } })),
    ).toEqual({ ...config, headers: { Authorization: "new" } });
    expect(resolveMcpConfig(protectMcpConfig({ ...saved, headers: {} }))).toEqual({
      ...config,
      headers: {},
    });
    expect(() => resolveMcpConfig({ ...saved, hostRef: "invalid" })).toThrow();
    const keyPath = join(home, "toolkit", "mcp", "host.key");
    rmSync(keyPath);
    expect(await read({ library })).toEqual(saved);
    expect(() => resolveMcpConfig(saved)).toThrow("密钥");
    expect(() => statSync(keyPath)).toThrow();
  } finally {
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
