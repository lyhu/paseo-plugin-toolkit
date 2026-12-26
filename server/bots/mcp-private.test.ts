import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

function withHome(run: (home: string, keyPath: string) => Promise<void> | void) {
  return async () => {
    const home = mkdtempSync(join(tmpdir(), "toolkit-private-"));
    vi.stubEnv("PASEO_HOME", home);
    try {
      await run(home, join(home, "toolkit", "mcp", "host.key"));
    } finally {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    }
  };
}

const secretConfig = {
  type: "http" as const,
  url: "https://example.org/mcp",
  headers: { Authorization: "MARKERkey" },
};

it(
  "从备份恢复的密钥带换行或首尾空白时仍可解密",
  withHome((_home, keyPath) => {
    const saved = protectMcpConfig(secretConfig);
    const hex = readFileSync(keyPath, "utf8");
    writeFileSync(keyPath, `  ${hex}\n`);
    expect(resolveMcpConfig(saved)).toEqual(secretConfig);
  }),
);

it(
  "密钥损坏时保留明文配置并提示，不让整份机器人设置读取失败",
  withHome(async (_home, keyPath) => {
    mkdirSync(dirname(keyPath), { recursive: true });
    writeFileSync(keyPath, "not-a-key\n");
    const { library } = addMcpServers({ mcpServers: [], skills: [] }, [
      { name: "server", enabled: true, config: secretConfig },
    ]);
    const parsed = await hostBotSettings.schema.parseAsync({ library });
    const server = parsed.library!.mcpServers[0]!;
    expect(server.config).toEqual(secretConfig);
    expect(server.checkError).toContain("密钥");
    expect(() => protectMcpConfig(secretConfig)).toThrow("64 位");
    // 修复密钥后再次读取即完成加密，并清掉提示。
    rmSync(keyPath);
    const fixed = await hostBotSettings.schema.parseAsync(parsed);
    expect(JSON.stringify(fixed)).not.toContain("MARKER");
    expect(fixed.library!.mcpServers[0]!.checkError).toBeNull();
  }),
);

it("只遮盖疑似凭据的 stdio 参数，其余参数保持可见", () => {
  const visible = publicMcpConfig({
    type: "stdio",
    command: "npx",
    args: [
      "-y",
      "@modelcontextprotocol/server-filesystem",
      "/Users/me/project",
      "--token",
      "plain-looking",
      "--api-key=abc",
      "API_KEY:abc",
      "sk-abcdefghijklmnopqrstuv",
      "https://user:pass@example.org/mcp",
      "https://example.org/mcp?key=1",
      "https://example.org/mcp",
      "a1b2c3d4e5f6a7b8c9d0e1f2a3b4",
      "--verbose",
    ],
    env: { HOME: "/tmp" },
  });
  if (visible.type !== "stdio") throw Error();
  expect(visible.args).toEqual([
    "-y",
    "@modelcontextprotocol/server-filesystem",
    "/Users/me/project",
    "--token",
    "<stored>",
    "<stored>",
    "<stored>",
    "<stored>",
    "<stored>",
    "<stored>",
    "https://example.org/mcp",
    "<stored>",
    "--verbose",
  ]);
  expect(visible.env).toEqual({ HOME: "<stored>" });
});

it(
  "部分遮盖时：参数不变可沿用保存值，改动任一参数需重新填写受保护的参数",
  withHome(() => {
    const raw = {
      type: "stdio" as const,
      command: "node",
      args: ["server.js", "--token", "MARKERarg"],
      env: {},
    };
    const saved = protectMcpConfig(raw);
    expect(saved).toMatchObject({ args: ["server.js", "--token", "<stored>"] });
    expect(resolveMcpConfig(protectMcpConfig({ ...saved }))).toEqual(raw);
    expect(() =>
      protectMcpConfig({ ...saved, args: ["other.js", "--token", "<stored>"] } as typeof saved),
    ).toThrow("重新填写");
    // 不含凭据的配置不需要加密引用。
    expect(
      protectMcpConfig({ type: "stdio", command: "uvx", args: ["mcp-server-fetch"], env: {} }),
    ).not.toHaveProperty("hostRef");
  }),
);
