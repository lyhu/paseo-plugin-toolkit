import { readRegularText } from "./files";
import { parseMcpJson, type BotMcpServer } from "../../shared/bots/bot";
import { protectMcpConfig } from "./mcp-private";
import { homedir, platform } from "node:os";
import { join } from "node:path";

function sources(): { label: string; path: string }[] {
  const home = homedir();
  const os = platform();
  const desktop =
    os === "darwin"
      ? join(home, "Library", "Application Support", "Claude")
      : os === "win32"
        ? join(process.env.APPDATA ?? join(home, "AppData", "Roaming"), "Claude")
        : join(home, ".config", "Claude");
  return [
    // User-scoped servers; project ones stay with their projects.
    { label: "Claude Code", path: join(home, ".claude.json") },
    { label: "Claude Desktop", path: join(desktop, "claude_desktop_config.json") },
    { label: "Cursor", path: join(home, ".cursor", "mcp.json") },
  ];
}

export async function mcpSources(selected?: string) {
  const found: { label: string; count: number }[] = [];
  const servers: BotMcpServer[] = [];
  for (const source of sources()) {
    if (selected && selected !== source.label) continue;
    try {
      const raw = await readRegularText(source.path, 8 * 1024 * 1024);
      if (!raw) continue;
      const { mcpServers } = JSON.parse(raw);
      if (!mcpServers || typeof mcpServers !== "object" || Array.isArray(mcpServers)) continue;
      const count = Object.keys(mcpServers).length;
      if (count) found.push({ label: source.label, count });
      if (selected)
        for (const server of parseMcpJson(JSON.stringify({ mcpServers }))) {
          servers.push({ ...server, enabled: false, config: protectMcpConfig(server.config) });
        }
    } catch {
      if (selected) throw new Error("无法安全读取 MCP 来源，请检查配置后重试。");
    }
  }
  return { sources: found, servers };
}
