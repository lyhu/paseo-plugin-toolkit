import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { BotMcpServerSchema, McpServerConfigSchema, McpToolSchema } from "../bot";
import { SkillName } from "./core";

export const ImportedSkillSchema = z.object({
  id: SkillName,
  description: z.string(),
  source: z.string(),
});

/** 从 GitHub 仓库、子目录或 SKILL.md 链接导入技能。 */
export const skillImportRpc = defineRpc({
  name: "bots.library.import-skills",
  input: z.object({ source: z.string().min(1).max(500) }),
  output: z.object({ skills: z.array(ImportedSkillSchema) }),
});

export const skillReadRpc = defineRpc({
  name: "bots.library.read-skill",
  input: z.object({ id: SkillName }),
  output: z.object({
    text: z.string(),
    sha: z.string().nullable(),
    missing: z.boolean(),
    path: z.string(),
    files: z.array(z.string()),
  }),
});

/** Creates or replaces a library skill's SKILL.md; returns its frontmatter description and hash. */
export const skillWriteRpc = defineRpc({
  name: "bots.library.write-skill",
  input: z.object({ id: SkillName, text: z.string().max(256_000) }),
  output: z.object({ description: z.string(), sha: z.string() }),
});

export const skillDeleteRpc = defineRpc({
  name: "bots.library.delete-skill",
  input: z.object({ id: SkillName }),
  output: z.object({ ok: z.boolean() }),
});

/** Starts or connects to an MCP server, lists its tools and disconnects. */
export const mcpProbeRpc = defineRpc({
  name: "bots.library.test-mcp",
  input: z.object({ config: McpServerConfigSchema, serverId: z.string().optional() }),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), tools: z.array(McpToolSchema) }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
});

/** 仅显式选择来源才取受保护的预览。 */
export const mcpSourcesRpc = defineRpc({
  name: "bots.library.mcp-sources",
  input: z.object({ source: z.string().optional() }),
  output: z.object({
    sources: z.array(z.object({ label: z.string(), count: z.number() })),
    servers: z.array(BotMcpServerSchema),
  }),
});

/** 在普通设置写入队列接触用户输入前，交给当前 Host 保护。 */
export const mcpProtectRpc = defineRpc({
  name: "bots.library.protect-mcp",
  input: z.array(McpServerConfigSchema),
  output: z.array(McpServerConfigSchema),
});
