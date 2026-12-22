import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { creationPayloadSchema } from "../../shared/workbench/operations";
import type { OperationStore } from "./operations";

/** 单个能力令牌最长保留时间（24 小时）与上限，避免长期运行后 sessions Map 无界增长。 */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 256;

interface ToolSession {
  agentId: string;
  readContext: () => Promise<unknown>;
  lastUsedAt: number;
}

/** A capability token is issued only for a personal-AI session and lives until plugin unload or expiry. */
export function createWorkbenchTools(operations: OperationStore) {
  const sessions = new Map<string, ToolSession>();
  const active = new Set<McpServer>();
  function pruneSessions(now = Date.now()) {
    for (const [token, session] of sessions) {
      if (now - session.lastUsedAt > SESSION_TTL_MS) sessions.delete(token);
    }
    while (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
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
    if (request.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    const server = new McpServer({ name: "toolkit-workbench", version: "1.0.0" });
    const result = (value: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(value) }],
    });
    server.registerTool(
      "read_context",
      {
        description: "Read personal Workbench context. This tool does not mutate memory.",
        inputSchema: {},
      },
      async () => result(await session.readContext()),
    );
    server.registerTool(
      "prepare_creation",
      {
        description:
          "Prepare a creation plan for user review. Does not create any project, workspace or session. User must explicitly confirm in Workbench.",
        inputSchema: creationPayloadSchema,
      },
      async (payload) =>
        result(operations.prepare(creationPayloadSchema.parse(payload), session.agentId)),
    );
    server.registerTool(
      "get_creation_result",
      {
        description: "Read the actual status of a plan prepared by this session.",
        inputSchema: { id: z.string() },
      },
      async ({ id }) => {
        const plan = operations.get(id);
        if (plan.sourceAgentId !== session.agentId) throw new Error("该计划不属于当前会话");
        return result(plan);
      },
    );
    active.add(server);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    response.on("close", () => {
      active.delete(server);
      void server.close();
    });
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buffer.length;
        if (total > 128_000) {
          response.writeHead(413).end();
          request.destroy();
          return;
        }
        chunks.push(buffer);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      await server.connect(transport);
      await transport.handleRequest(request, response, JSON.parse(body));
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
        if (session.agentId === grantId) session.agentId = agentId;
    },
    async issue(agentId: string, readContext: () => Promise<unknown>) {
      const url = await listen();
      const now = Date.now();
      pruneSessions(now);
      const token = randomBytes(32).toString("hex");
      sessions.set(token, { agentId, readContext, lastUsedAt: now });
      return {
        config: { type: "http" as const, url, headers: { Authorization: `Bearer ${token}` } },
        revoke: () => sessions.delete(token),
      };
    },
    async close() {
      sessions.clear();
      await Promise.all([...active].map((server) => server.close()));
      if (http.listening) {
        http.closeAllConnections?.();
        await new Promise<void>((resolve) => http.close(() => resolve()));
      }
    },
  };
}
