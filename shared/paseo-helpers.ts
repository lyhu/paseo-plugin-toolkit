// 内联 @getpaseo/protocol 的轻量纯函数与结构类型，避免客户端/服务端编译阶段拉入 protocol 运行时模块。

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface McpToolIdentity {
  server: string;
  tool: string;
}

export type ToolCallDetail =
  | {
      type: "shell";
      command: string;
      cwd?: string;
      output?: string;
      exitCode?: number | null;
    }
  | {
      type: "read";
      filePath: string;
      content?: string;
      offset?: number;
      limit?: number;
    }
  | {
      type: "edit";
      filePath: string;
      oldString?: string;
      newString?: string;
      unifiedDiff?: string;
    }
  | {
      type: "write";
      filePath: string;
      content?: string;
    }
  | {
      type: "search";
      query: string;
      toolName?: "search" | "grep" | "glob" | "web_search";
      content?: string;
      filePaths?: string[];
      webResults?: Array<{ title: string; url: string }>;
      annotations?: string[];
      numFiles?: number;
      numMatches?: number;
      durationMs?: number;
      durationSeconds?: number;
      truncated?: boolean;
      mode?: "content" | "files_with_matches" | "count";
    }
  | {
      type: "fetch";
      url: string;
      prompt?: string;
      result?: string;
      code?: number;
      codeText?: string;
      bytes?: number;
      durationMs?: number;
    }
  | {
      type: "worktree_setup";
      worktreePath: string;
      branchName: string;
      log: string;
      commands: Array<{
        index: number;
        command: string;
        cwd: string;
        log: string;
        status: "running" | "completed" | "failed";
        exitCode: number | null;
        durationMs?: number;
      }>;
      truncated?: boolean;
    }
  | {
      type: "sub_agent";
      subAgentType?: string;
      description?: string;
      childSessionId?: string;
      log?: string;
      actions?: Array<{ index: number; toolName: string; summary?: string }>;
    }
  | {
      type: "plain_text";
      label?: string;
      text?: string;
      icon?: string;
    }
  | {
      type: "plan";
      text: string;
    }
  | {
      type: "unknown";
      input: unknown;
      output: unknown;
    };

export type ToolCallTimelineItem = {
  [key: string]: unknown;
  type: "tool_call";
  callId: string;
  name: string;
  mcp?: McpToolIdentity;
  detail: ToolCallDetail;
  metadata?: Record<string, unknown>;
} & (
  | { status: "running"; error: null }
  | { status: "completed"; error: null }
  | { status: "failed"; error: unknown }
  | { status: "canceled"; error: null }
);

export type AgentTimelineItem =
  | {
      type: "user_message";
      text: string;
      messageId?: string;
      clientMessageId?: string;
      images?: unknown[];
    }
  | {
      type: "assistant_message";
      text: string;
      messageId?: string;
    }
  | {
      type: "reasoning";
      text: string;
    }
  | ToolCallTimelineItem
  | {
      type: "todo";
      items: Array<{ completed: boolean }>;
    }
  | {
      type: "error";
      message: string;
    }
  | {
      type: "notification";
      level: "info" | "warning" | "error";
      message: string;
    }
  | {
      type: "compaction";
      status: "loading" | "completed";
      trigger?: "auto" | "manual";
    }
  | {
      type: "plugin";
      kind: string;
    }
  | {
      type: "provider_switch";
    };

/** 判断会话是否处于运行中或仍有未结束后台任务（对应原 isAgentRunning）。 */
export function isAgentRunning(input: {
  status?: string | null;
  backgroundWork?: { runningCount?: number | null; count?: number | null } | null;
}): boolean {
  const counted = input.backgroundWork?.runningCount ?? input.backgroundWork?.count ?? 0;
  return input.status === "running" || counted > 0;
}

function normalizeToolName(name: string): string {
  return name.trim().toLowerCase();
}

function isPaseoServerName(server: string): boolean {
  const normalized = normalizeToolName(server);
  return normalized === "paseo" || normalized.startsWith("paseo_");
}

/** 从 MCP 元数据或工具名中提取 Paseo MCP 工具的叶子名。 */
export function getPaseoToolLeafName(
  name: string,
  mcp?: { server: string; tool: string } | null,
): string | null {
  if (mcp) {
    return isPaseoServerName(mcp.server) ? normalizeToolName(mcp.tool) : null;
  }
  const normalized = normalizeToolName(name);
  if (normalized.includes("__")) {
    const segments = normalized.split("__").filter((segment) => segment.length > 0);
    if (segments.length >= 3 && segments[0] === "mcp" && isPaseoServerName(segments[1]!)) {
      return segments.slice(2).join("__");
    }
    return null;
  }
  if (normalized.includes(".")) {
    const [firstSegment, ...rest] = normalized.split(".");
    return isPaseoServerName(firstSegment ?? "") ? rest.join(".") : null;
  }
  return null;
}

export interface CompactThinkingSet {
  options: readonly unknown[];
  defaultOptionId?: string;
}

export interface CompactProviderModel {
  id?: string;
  thinkingSet?: number;
  defaultThinkingOptionId?: string;
}

export interface CompactProviderEntry {
  provider: string;
  models?: readonly CompactProviderModel[];
}

export interface CompactProviderSnapshot {
  entries: readonly CompactProviderEntry[];
  thinkingSets: readonly CompactThinkingSet[];
}

/** 将桌面端压缩版 provider 快照展开为完整模型条目列表。 */
export function expandProviderSnapshot(snapshot: CompactProviderSnapshot): Array<{
  provider: string;
  models?: Array<Record<string, unknown>>;
}> {
  return snapshot.entries.map((entry) => {
    const { models, ...entryFields } = entry;
    if (models === undefined) return entryFields;
    return {
      ...entryFields,
      models: models.map((model) => {
        const { thinkingSet: thinkingSetIndex, ...modelFields } = model;
        if (thinkingSetIndex === undefined) {
          return { provider: entryFields.provider, ...modelFields };
        }
        const thinkingSet = snapshot.thinkingSets[thinkingSetIndex];
        if (!thinkingSet) {
          throw new RangeError(
            `Provider snapshot references missing thinking set ${thinkingSetIndex}`,
          );
        }
        return {
          provider: entryFields.provider,
          ...modelFields,
          thinkingOptions: thinkingSet.options,
          ...(thinkingSet.defaultOptionId !== undefined
            ? { defaultThinkingOptionId: thinkingSet.defaultOptionId }
            : {}),
        };
      }),
    };
  });
}

const GITHUB_HOSTS = new Set(["github.com", "ssh.github.com"]);
const TRANSPORT_BY_PROTOCOL: Record<string, "https" | "http" | "ssh"> = {
  "https:": "https",
  "http:": "http",
  "ssh:": "ssh",
};
const DEFAULT_PORT_BY_PROTOCOL: Record<string, string> = {
  "https:": "443",
  "http:": "80",
  "ssh:": "22",
};

export interface GitRemoteLocation {
  transport: "https" | "http" | "ssh" | "scp";
  host: string;
  port?: string;
  path: string;
}

function normalizeHost(host: string): string {
  return host.trim().replace(/\.+$/u, "").toLowerCase();
}

function normalizeRemotePath(path: string): string | null {
  let normalized = path.trim().replace(/^\/+|\/+$/gu, "");
  if (normalized.endsWith(".git")) normalized = normalized.slice(0, -4);
  return normalized || null;
}

function isValidRemoteHost(host: string): boolean {
  return /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/u.test(host);
}

export function isGitHubHost(host: string): boolean {
  return GITHUB_HOSTS.has(host);
}

export function parseGitRemoteLocation(remoteUrl: string): GitRemoteLocation | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;
  const scpLike = trimmed.includes("://") ? null : trimmed.match(/^[^@]+@([^:]+):(.+)$/u);
  if (scpLike) {
    const host = normalizeHost(scpLike[1] ?? "");
    const path = normalizeRemotePath(scpLike[2] ?? "");
    if (!isValidRemoteHost(host) || !path) return null;
    return { transport: "scp", host, path };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const protocol = parsed.protocol.toLowerCase();
  const transport = TRANSPORT_BY_PROTOCOL[protocol];
  if (!transport) return null;
  const host = normalizeHost(parsed.hostname);
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  const normalizedPath = normalizeRemotePath(path);
  const validHost = host.startsWith("[") || isValidRemoteHost(host);
  if (!validHost || !normalizedPath) return null;
  const port =
    parsed.port && parsed.port !== DEFAULT_PORT_BY_PROTOCOL[protocol] ? parsed.port : undefined;
  return { transport, host, port, path: normalizedPath };
}
