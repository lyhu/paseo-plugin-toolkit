import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { creationPayloadSchema } from "../../shared/workbench/operations";
import type { OperationStore } from "./operations";

/** 单个能力令牌最长保留时间（24 小时）、未绑定创建的令牌过期时间与上限，避免长期运行后 sessions Map 无界增长。 */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const UNBOUND_TTL_MS = 60 * 60 * 1000;
const MAX_SESSIONS = 256;
const MAX_BODY_BYTES = 128_000;
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

const getCreationResultInputSchema = z.object({ id: z.string() });
const EMPTY_INPUT_SCHEMA = { type: "object", properties: {}, additionalProperties: false };

const TOOL_DEFINITIONS = [
  {
    name: "read_context",
    description: "Read personal Workbench context. This tool does not mutate memory.",
    inputSchema: EMPTY_INPUT_SCHEMA,
  },
  {
    name: "prepare_creation",
    description:
      "Prepare a creation plan for user review. Does not create any project, workspace or session. User must explicitly confirm in Workbench.",
    inputSchema: z.toJSONSchema(creationPayloadSchema),
  },
  {
    name: "get_creation_result",
    description: "Read the actual status of a plan prepared by this session.",
    inputSchema: z.toJSONSchema(getCreationResultInputSchema),
  },
] as const;

interface ToolSession {
  agentId: string;
  readContext: () => Promise<unknown>;
  lastUsedAt: number;
  /** 是否已有真实会话认领（agent.open.before 绑定）；创建失败而未绑定的令牌会提前过期。 */
  bound: boolean;
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

function toolResult(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}

function toolError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sendJson(
  response: import("node:http").ServerResponse,
  status: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

function rpcSuccess(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0" as const, id, result };
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0" as const, id, error: { code, message } };
}

/** A capability token is issued only for a personal-AI session and lives until plugin unload or expiry. */
export function createWorkbenchTools(operations: OperationStore) {
  const sessions = new Map<string, ToolSession>();

  function pruneSessions(now = Date.now()) {
    for (const [token, session] of sessions) {
      if (
        now - session.lastUsedAt > SESSION_TTL_MS ||
        (!session.bound && now - session.lastUsedAt > UNBOUND_TTL_MS)
      )
        sessions.delete(token);
    }
    while (sessions.size >= MAX_SESSIONS) {
      let oldest: string | undefined;
      let oldestUsedAt = Infinity;
      for (const [token, session] of sessions) {
        if (session.lastUsedAt < oldestUsedAt) {
          oldest = token;
          oldestUsedAt = session.lastUsedAt;
        }
      }
      if (oldest === undefined) break;
      sessions.delete(oldest);
    }
  }

  async function callTool(session: ToolSession, name: string, args: unknown) {
    try {
      if (name === "read_context") {
        return toolResult(await session.readContext());
      }
      if (name === "prepare_creation") {
        const payload = creationPayloadSchema.parse(args ?? {});
        return toolResult(operations.prepare(payload, session.agentId));
      }
      if (name === "get_creation_result") {
        const { id } = getCreationResultInputSchema.parse(args ?? {});
        const plan = operations.get(id);
        if (plan.sourceAgentId !== session.agentId) throw new Error("该计划不属于当前会话");
        return toolResult(plan);
      }
      return toolError(new Error(`未知工具: ${name}`));
    } catch (error) {
      return toolError(error);
    }
  }

  async function handleRpc(session: ToolSession, message: JsonRpcRequest) {
    const id = message.id !== undefined ? message.id : null;
    if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
      return rpcError(id, -32600, "Invalid Request");
    }
    const params = isRecord(message.params) ? message.params : {};
    switch (message.method) {
      case "initialize": {
        const requestedVersion =
          typeof params.protocolVersion === "string"
            ? params.protocolVersion
            : DEFAULT_PROTOCOL_VERSION;
        return rpcSuccess(id, {
          protocolVersion: requestedVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "toolkit-workbench", version: "1.0.0" },
        });
      }
      case "ping":
        return rpcSuccess(id, {});
      case "tools/list":
        return rpcSuccess(id, { tools: TOOL_DEFINITIONS });
      case "tools/call": {
        if (typeof params.name !== "string") {
          return rpcError(id, -32602, "Missing tool name");
        }
        return rpcSuccess(id, await callTool(session, params.name, params.arguments));
      }
      default:
        return rpcError(id, -32601, `Method not found: ${message.method}`);
    }
  }

  const http = createServer(async (request, response) => {
    const auth = request.headers.authorization;
    const token = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : "";
    const session = token ? sessions.get(token) : undefined;
    if (!session || request.url !== "/mcp") {
      response.writeHead(401).end();
      return;
    }
    const now = Date.now();
    if (now - session.lastUsedAt > SESSION_TTL_MS) {
      sessions.delete(token);
      response.writeHead(401).end();
      return;
    }
    session.lastUsedAt = now;
    sessions.delete(token);
    sessions.set(token, session);
    if (request.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buffer.length;
        if (total > MAX_BODY_BYTES) {
          response.writeHead(413).end();
          request.destroy();
          return;
        }
        chunks.push(buffer);
      }
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (Array.isArray(parsed)) {
        const responses = [];
        for (const entry of parsed) {
          if (!isRecord(entry)) {
            responses.push(rpcError(null, -32600, "Invalid Request"));
            continue;
          }
          if (entry.id === undefined) continue;
          responses.push(await handleRpc(session, entry));
        }
        if (responses.length === 0) {
          response.writeHead(202).end();
          return;
        }
        sendJson(response, 200, responses);
        return;
      }
      if (!isRecord(parsed)) {
        sendJson(response, 400, rpcError(null, -32600, "Invalid Request"));
        return;
      }
      if (parsed.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      sendJson(response, 200, await handleRpc(session, parsed));
    } catch {
      if (!response.headersSent) response.writeHead(400).end();
    }
  });

  let listening: Promise<string> | undefined;
  function listen() {
    return (listening ??= new Promise<string>((resolve, reject) => {
      const onError = (error: Error) => {
        listening = undefined;
        reject(error);
      };
      http.once("error", onError);
      http.listen(0, "127.0.0.1", () => {
        http.off("error", onError);
        const address = http.address();
        if (!address || typeof address === "string") {
          listening = undefined;
          return reject(new Error("无法启动 Workbench 工具"));
        }
        resolve(`http://127.0.0.1:${address.port}/mcp`);
      });
    }));
  }

  return {
    bind(grantId: string, agentId: string) {
      for (const session of sessions.values())
        if (session.agentId === grantId) {
          session.agentId = agentId;
          session.bound = true;
          session.lastUsedAt = Date.now();
        }
    },
    async issue(agentId: string, readContext: () => Promise<unknown>) {
      const url = await listen();
      const now = Date.now();
      pruneSessions(now);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, { agentId, readContext, lastUsedAt: now, bound: false });
      return {
        config: { type: "http" as const, url, headers: { Authorization: `Bearer ${token}` } },
        revoke: () => sessions.delete(token),
      };
    },
    async close() {
      sessions.clear();
      if (http.listening) {
        http.closeAllConnections?.();
        await new Promise<void>((resolve) => http.close(() => resolve()));
      }
    },
  };
}
