import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ControlPlaneStore } from "../../server/bots/control-plane";
import { PolicyEngine } from "../../server/bots/policy";
import { RemoteServices } from "../../server/bots/remote";
import { RemoteError, classifyRemoteError, withHostTimeout } from "../../server/bots/remote/hosts";
import { ActivityStore, DispatchStore, LinkStore } from "../../server/bots/remote/stores";
import { PROJECT_TOOLS } from "../../server/bots/tools/projects";
import { makeBot } from "./helpers";

const LEAD = makeBot({ id: "bot-lead", name: "Shop Lead", provider: "mock" });
const BUILDER = makeBot({
  id: "bot-builder",
  name: "Bot Builder",
  provider: "mock",
  fleetAdmin: true,
});

interface FakeCreatedAgent {
  id: string;
  workspaceId: string;
  prompt: string;
}

class MiniFakeHost {
  readonly agents = new Map<
    string,
    { id: string; workspaceId: string; status: string; archivedAt: string | null }
  >();
  readonly creates: FakeCreatedAgent[] = [];
  readonly sent: { agentId: string; text: string }[] = [];
  readonly reloads: string[] = [];
  readonly archives: string[] = [];
  readonly workspaces: {
    id: string;
    projectId: string;
    name: string;
    title: string | null;
    workspaceDirectory: string;
    branch: string | null;
  }[] = [];
  readonly projects: {
    projectId: string;
    projectKey: string | null;
    projectDisplayName: string;
    projectRootPath: string;
  }[] = [];
  private seq = 0;

  constructor(
    readonly serverId: string,
    readonly label: string,
  ) {}

  addProject(name: string, rootPath: string, key: string | null) {
    const projectId = `proj-${this.serverId}-${name}`;
    this.projects.push({
      projectId,
      projectKey: key,
      projectDisplayName: name,
      projectRootPath: rootPath,
    });
    this.workspaces.push({
      id: `ws-${this.serverId}-${name}-main`,
      projectId,
      name: "main",
      title: "main",
      workspaceDirectory: rootPath,
      branch: "main",
    });
  }

  api() {
    return {
      providers: {
        snapshot: async () => ({
          entries: [
            {
              provider: "mock",
              enabled: true,
              models: [
                {
                  id: "mock-1",
                  isSelectable: true,
                  thinkingOptions: [{ id: "low" }, { id: "high" }],
                },
              ],
            },
          ],
        }),
        waitForReady: async () => ({ entries: [] }),
      },
      projects: {
        list: async () => ({
          projects: this.projects.map((p) => ({
            projectId: p.projectId,
            projectKey: p.projectKey,
            projectDisplayName: p.projectDisplayName,
            projectRootPath: p.projectRootPath,
          })),
        }),
      },
      workspaces: {
        list: async () => ({
          entries: this.workspaces.map((ws) => ({
            id: ws.id,
            projectId: ws.projectId,
            name: ws.name,
            title: ws.title,
            workspaceDirectory: ws.workspaceDirectory,
            branch: ws.branch,
            archivedAt: null,
          })),
        }),
        open: async (path: string) => {
          const id = `ws-${this.serverId}-${++this.seq}`;
          const ws = {
            id,
            projectId: `proj-${this.serverId}-opened`,
            name: path.split("/").at(-1) || "main",
            title: null,
            workspaceDirectory: path,
            branch: "main",
          };
          this.workspaces.push(ws);
          return {
            id,
            projectId: ws.projectId,
            name: ws.name,
            current: () => ws,
            refresh: async () => ws,
          };
        },
        create: async (input: {
          title?: string;
          source: { projectId?: string; branchName?: string; path?: string; cwd?: string };
        }) => {
          const id = `ws-${this.serverId}-${++this.seq}`;
          const ws = {
            id,
            projectId: input.source.projectId ?? `proj-${this.serverId}`,
            name: input.title || input.source.branchName || `ws-${this.seq}`,
            title: input.title ?? null,
            workspaceDirectory: input.source.path ?? input.source.cwd ?? `/tmp/${id}`,
            branch: input.source.branchName ?? null,
          };
          this.workspaces.push(ws);
          return { id, current: () => ws, refresh: async () => ws };
        },
        ref: (workspaceId: string) => ({
          agents: {
            create: async (input: { prompt: string }) => {
              const id = `ag-${this.serverId}-${++this.seq}`;
              this.creates.push({ id, workspaceId, prompt: input.prompt });
              this.agents.set(id, { id, workspaceId, status: "running", archivedAt: null });
              return { id };
            },
          },
        }),
      },
      agents: {
        list: async () => ({
          entries: [...this.agents.values()].map((a) => ({
            id: a.id,
            workspaceId: a.workspaceId,
            status: a.status,
            title: a.id,
            labels: {},
            archivedAt: null,
            pendingPermissions: [],
          })),
        }),
        ref: (agentId: string) => ({
          refresh: async () => {
            const found = this.agents.get(agentId);
            if (!found) return null;
            return {
              agent: {
                id: found.id,
                workspaceId: found.workspaceId,
                status: found.status,
                title: found.id,
                labels: {},
                archivedAt: found.archivedAt,
                pendingPermissions: [],
                lastUserMessageAt: null,
                lastError: null,
              },
            };
          },
          reload: async () => {
            this.reloads.push(agentId);
            const found = this.agents.get(agentId);
            if (found) found.status = "idle";
          },
          archive: async () => {
            this.archives.push(agentId);
            const found = this.agents.get(agentId);
            if (found) found.archivedAt = new Date().toISOString();
          },
          send: async (text: string) => {
            this.sent.push({ agentId, text });
            return { ok: true };
          },
          queue: {
            list: async () => ({ items: [] }),
            withdraw: async () => ({ withdrawn: false }),
          },
          timeline: {
            refetch: async () => ({ entries: [] }),
          },
        }),
      },
    };
  }
}

function tool(name: string) {
  const found = PROJECT_TOOLS.find((item) => item.name === name);
  if (!found) throw new Error(`Missing tool ${name}`);
  return found;
}

function parseJsonBlock(reply: string): Record<string, unknown> {
  const match = /```json\n([\s\S]+?)\n```/.exec(reply);
  if (!match) throw new Error(`Expected JSON block in reply:\n${reply}`);
  return JSON.parse(match[1]!) as Record<string, unknown>;
}

const cleanupPaths: string[] = [];
const activeServices: RemoteServices[] = [];
const activeStores: ControlPlaneStore[] = [];

afterEach(async () => {
  for (const svc of activeServices.splice(0)) await svc.stop();
  for (const store of activeStores.splice(0)) store.close();
  while (cleanupPaths.length > 0) {
    rmSync(cleanupPaths.pop()!, { recursive: true, force: true });
  }
});

async function setupWithPolicy() {
  const dir = mkdtempSync(join(tmpdir(), "paseo-policy-int-"));
  cleanupPaths.push(dir);

  const selfHost = new MiniFakeHost("srv-self", "controller");
  const devHost = new MiniFakeHost("srv-dev", "dev-box");
  const prodHost = new MiniFakeHost("srv-prod", "prod-1");
  devHost.addProject("shop", "/srv/shop", "remote:github.com/acme/shop");
  prodHost.addProject("shop", "/opt/shop", "remote:github.com/acme/shop");

  const hostsMap = new Map<string, MiniFakeHost>([
    [selfHost.serverId, selfHost],
    [devHost.serverId, devHost],
    [prodHost.serverId, prodHost],
  ]);

  const selfApi = {
    ...selfHost.api(),
    hosts: {
      list: async () => ({
        self: { serverId: selfHost.serverId, label: selfHost.label },
        hosts: [devHost, prodHost].map((h) => ({
          serverId: h.serverId,
          registrationId: h.serverId,
          label: h.label,
          enabled: true,
          status: "online",
          error: null,
        })),
      }),
      client: async (serverId: string) => {
        const target = hostsMap.get(serverId);
        if (!target) throw new Error(`Unknown host ${serverId}`);
        return target.api();
      },
    },
  };

  let servicesRef: RemoteServices | null = null;
  const bots = [LEAD, BUILDER];
  const fakeHost = {
    paseo: selfApi,
    requirePaseo: () => selfApi,
    onAttach: () => () => {},
    bots: async () => bots,
    bot: async (id: string) => bots.find((b) => b.id === id) ?? null,
    settings: {
      read: async () => ({ status: "ready", values: { bots } }),
      subscribe: () => () => {},
    },
    requireRemote: () => {
      if (!servicesRef) throw new Error("remote not attached");
      return servicesRef;
    },
  };

  const store = new ControlPlaneStore(join(dir, "control-plane.sqlite"));
  activeStores.push(store);
  const policy = new PolicyEngine(store);

  const services = new RemoteServices(fakeHost as never, {
    watcher: { reconcileMs: 3_600_000, waitMs: 500, offlineReportMs: 0 },
    observerMs: 3_600_000,
    stores: {
      links: new LinkStore(join(dir, "links.json")),
      dispatches: new DispatchStore(join(dir, "dispatches.json")),
      activity: new ActivityStore(join(dir, "activity.json")),
    },
    policy,
  });
  servicesRef = services;
  activeServices.push(services);

  const leadCaller = {
    bot: LEAD,
    agentId: "chat-lead",
    host: fakeHost as never,
    relay: {} as never,
  };
  const builderCaller = {
    bot: BUILDER,
    agentId: "chat-builder",
    host: fakeHost as never,
    relay: {} as never,
  };

  await tool("link_projects").run({ query: "shop" }, leadCaller);
  return { store, policy, services, devHost, prodHost, leadCaller, builderCaller };
}

describe("PolicyEngine integration with remote project tools", () => {
  it("gates prod writes, allows prod read_only inspection, and enforces approved one-time exact-payload replay", async () => {
    const { policy, devHost, prodHost, leadCaller } = await setupWithPolicy();

    // 1. dev write is allowed immediately and audited
    const devReply = await tool("delegate_task").run(
      { project: "shop@dev", task: "Refactor checkout handler" },
      leadCaller,
    );
    expect(devReply).toContain("Started an agent");
    expect(devHost.creates).toHaveLength(1);

    // 2. prod read_only safe inspection is allowed immediately
    const prodReadReply = await tool("delegate_task").run(
      {
        project: "shop@prod",
        task: "Inspect error logs and check disk usage",
        intent: "read_only",
      },
      leadCaller,
    );
    expect(prodReadReply).toContain("Started an agent");
    expect(prodHost.creates).toHaveLength(1);

    // 3. prod sneaky read_only with mutating command is escalated and BLOCKED (no new remote agent)
    const sneakyReply = await tool("delegate_task").run(
      {
        project: "shop@prod",
        task: "Deploy hotfix and restart shop service",
        intent: "read_only",
      },
      leadCaller,
    );
    expect(sneakyReply).toContain("[APPROVAL_REQUIRED]");
    expect(prodHost.creates).toHaveLength(1);
    const sneakyMeta = parseJsonBlock(sneakyReply);
    expect(sneakyMeta.ruleId).toBe("policy.prod_write_gate");
    expect(sneakyMeta.intent).toBe("write");
    const gateId = String(sneakyMeta.gateId);

    // 4. Approve the gate -> tampered task payload is rejected with NOT_ALLOWED
    policy.decideGate({ gateId, decision: "approve", note: "Approved for hotfix" });
    await expect(
      tool("delegate_task").run(
        {
          project: "shop@prod",
          task: "Delete all orders from prod",
          approval_gate_id: gateId,
        },
        leadCaller,
      ),
    ).rejects.toThrow(/NOT_ALLOWED|does not match/i);
    expect(prodHost.creates).toHaveLength(1);

    // 5. Re-invoke with the exact matching payload -> succeeds and starts remote agent on prod
    const approvedReply = await tool("delegate_task").run(
      {
        project: "shop@prod",
        task: "Deploy hotfix and restart shop service",
        intent: "read_only",
        approval_gate_id: gateId,
      },
      leadCaller,
    );
    expect(approvedReply).toContain("Started an agent");
    expect(prodHost.creates).toHaveLength(2);

    // 6. Replaying the same consumed approval_gate_id again is rejected
    await expect(
      tool("delegate_task").run(
        {
          project: "shop@prod",
          task: "Deploy hotfix and restart shop service",
          intent: "read_only",
          approval_gate_id: gateId,
        },
        leadCaller,
      ),
    ).rejects.toThrow(/already consumed/i);
    expect(prodHost.creates).toHaveLength(2);
  });

  it("审批摘要绑定 provider/model/thinking/title/wait，批准后不能换执行配置复用门禁", async () => {
    const { policy, prodHost, leadCaller } = await setupWithPolicy();
    const baseArgs = {
      project: "shop@prod",
      task: "Deploy hotfix and restart shop service",
      provider: "mock",
      model: "mock-1",
      thinking: "high",
      title: "Hotfix deploy",
    };
    const gated = await tool("delegate_task").run(baseArgs, leadCaller);
    expect(gated).toContain("[APPROVAL_REQUIRED]");
    expect(prodHost.creates).toHaveLength(0);
    const gateId = String(parseJsonBlock(gated).gateId);
    policy.decideGate({ gateId, decision: "approve" });

    // 换 thinking / model / provider / title / wait 任意一项都应视为篡改而被拒绝
    for (const changed of [
      { ...baseArgs, thinking: "low" },
      { ...baseArgs, model: "mock-2" },
      { ...baseArgs, provider: "other" },
      { ...baseArgs, title: "Different title" },
      { ...baseArgs, wait: true },
    ]) {
      await expect(
        tool("delegate_task").run({ ...changed, approval_gate_id: gateId }, leadCaller),
      ).rejects.toThrow(/NOT_ALLOWED|does not match/i);
    }
    expect(prodHost.creates).toHaveLength(0);

    const approved = await tool("delegate_task").run(
      { ...baseArgs, approval_gate_id: gateId },
      leadCaller,
    );
    expect(approved).toContain("Started an agent");
    expect(prodHost.creates).toHaveLength(1);
  });

  it("gates prod follow-ups, workspace creation, and fleet project creation", async () => {
    const { policy, prodHost, leadCaller, builderCaller } = await setupWithPolicy();

    // Start a read-only agent on prod first
    const started = await tool("delegate_task").run(
      { project: "shop@prod", task: "Check service status", intent: "read_only" },
      leadCaller,
    );
    const dispatchId = String(parseJsonBlock(started).dispatchId);

    // Mutating follow-up on prod is gated and sends nothing to the remote agent
    const followupBlocked = await tool("message_agent").run(
      { agent: dispatchId, message: "Now restart the production database" },
      leadCaller,
    );
    expect(followupBlocked).toContain("[APPROVAL_REQUIRED]");
    expect(prodHost.sent).toHaveLength(0);

    // Read-only follow-up on prod is allowed
    const followupRead = await tool("message_agent").run(
      { agent: dispatchId, message: "Also check memory usage", intent: "read_only" },
      leadCaller,
    );
    expect(followupRead).toContain("Sent.");
    expect(prodHost.sent).toHaveLength(1);

    // create_workspace on prod is ALWAYS write -> gated before creating any workspace
    const workspacesBefore = prodHost.workspaces.length;
    const wsBlocked = await tool("create_workspace").run(
      { project: "shop@prod", title: "hotfix-ws", branch: "hotfix/prod-1" },
      leadCaller,
    );
    expect(wsBlocked).toContain("[APPROVAL_REQUIRED]");
    expect(prodHost.workspaces).toHaveLength(workspacesBefore);

    // Approve workspace creation -> succeeds on exact replay
    const wsGateId = String(parseJsonBlock(wsBlocked).gateId);
    policy.decideGate({ gateId: wsGateId, decision: "approve" });
    const wsCreated = await tool("create_workspace").run(
      {
        project: "shop@prod",
        title: "hotfix-ws",
        branch: "hotfix/prod-1",
        approval_gate_id: wsGateId,
      },
      leadCaller,
    );
    expect(wsCreated).toContain("hotfix-ws");
    expect(prodHost.workspaces).toHaveLength(workspacesBefore + 1);

    // create_project on prod host by fleet admin is STILL gated by prod write policy
    const projBlocked = await tool("create_project").run(
      { host: "prod-1", path: "/opt/new-service", env: "prod" },
      builderCaller,
    );
    expect(projBlocked).toContain("[APPROVAL_REQUIRED]");
    expect(policy.listPendingApprovals({ env: "prod" }).length).toBeGreaterThanOrEqual(2);
  });

  it("message_agent 对已关闭或无 agentId 的 dispatch 直接报错，不创建审批门禁", async () => {
    const { policy, services, prodHost, leadCaller } = await setupWithPolicy();
    const started = await tool("delegate_task").run(
      { project: "shop@prod", task: "Check service status", intent: "read_only" },
      leadCaller,
    );
    const dispatchId = String(parseJsonBlock(started).dispatchId);
    const pendingBefore = policy.listPendingApprovals().length;

    // 已停止的 agent：直接 AGENT_CLOSED，不建门禁
    await services.dispatches.patch(dispatchId, (row) => ({ ...row, state: "stopped" }));
    await expect(
      tool("message_agent").run(
        { agent: dispatchId, message: "Now restart the production database" },
        leadCaller,
      ),
    ).rejects.toThrow(/That agent is stopped/i);
    expect(policy.listPendingApprovals()).toHaveLength(pendingBefore);

    // 尚未确认 agentId：直接 OUTCOME_UNKNOWN，不建门禁
    await services.dispatches.patch(dispatchId, (row) => ({
      ...row,
      state: "dispatched",
      agentId: null,
    }));
    await expect(
      tool("message_agent").run(
        { agent: dispatchId, message: "Now restart the production database" },
        leadCaller,
      ),
    ).rejects.toThrow(/isn't confirmed/i);
    expect(policy.listPendingApprovals()).toHaveLength(pendingBefore);
    expect(prodHost.sent).toHaveLength(0);
  });

  it("withHostTimeout 超时抛出 HOST_OFFLINE 并被 classifyRemoteError 归类为 host_offline", async () => {
    const hanging = new Promise<string>(() => {});
    let captured: unknown = null;
    try {
      await withHostTimeout(hanging, 15, "host prod-1 timed out");
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(RemoteError);
    expect((captured as RemoteError).code).toBe("HOST_OFFLINE");
    expect(classifyRemoteError(captured)).toBe("host_offline");
    // 同时兼容历史小写错误码
    expect(classifyRemoteError(new RemoteError("host_offline", "legacy"))).toBe("host_offline");
  });

  it("update_project_notes 禁止非 Fleet Admin 改写 env，防止将 prod 伪装为 dev 绕过门禁", async () => {
    const { services, leadCaller, builderCaller } = await setupWithPolicy();

    // 普通 Bot 试图把 prod 改为 dev 或清空，应被拒绝
    await expect(
      tool("update_project_notes").run({ project: "shop@prod", env: "dev" }, leadCaller),
    ).rejects.toThrow(/NOT_ALLOWED/);
    await expect(
      tool("update_project_notes").run({ project: "shop@prod", env: "" }, leadCaller),
    ).rejects.toThrow(/NOT_ALLOWED/);

    // 只更新备注而不改 env，或重传相同的 env 值仍然允许
    await expect(
      tool("update_project_notes").run(
        { project: "shop@prod", env: "prod", append_notes: "check release tag" },
        leadCaller,
      ),
    ).resolves.toContain("Saved notes");

    // 确认 prod 链接仍保持 prod，后续写操作依旧触发审批门禁
    const prodReply = await tool("delegate_task").run(
      { project: "shop@prod", task: "Restart shop service" },
      leadCaller,
    );
    expect(prodReply).toContain("[APPROVAL_REQUIRED]");

    // Fleet Admin 可以为自己名下的链接修改 env 标签
    await tool("link_projects").run({ query: "shop" }, builderCaller);
    await expect(
      tool("update_project_notes").run({ project: "shop@dev", env: "qa" }, builderCaller),
    ).resolves.toContain("Saved notes");
    expect((await services.links.forBot(BUILDER.id)).some((link) => link.env === "qa")).toBe(true);
  });

  it("create_project 不可通过 args.env='dev' 降级 prod 主机或路径", async () => {
    const { policy, services, prodHost, builderCaller } = await setupWithPolicy();

    // 1. 主机名为 prod-1 但显式传入 env: "dev"，必须仍按 prod 门禁拦截
    const hostProdBlocked = await tool("create_project").run(
      { host: "prod-1", path: "/opt/new-api", env: "dev", link_to: "Bot Builder" },
      builderCaller,
    );
    expect(hostProdBlocked).toContain("[APPROVAL_REQUIRED]");
    const hostGateMeta = parseJsonBlock(hostProdBlocked);
    expect(hostGateMeta.ruleId).toBe("policy.prod_write_gate");

    // 2. 路径包含 prod（即使主机为 dev-box）且显式传入 env: "dev"，同样按 prod 门禁拦截
    const pathProdBlocked = await tool("create_project").run(
      { host: "dev-box", path: "/srv/prod/payments", env: "dev" },
      builderCaller,
    );
    expect(pathProdBlocked).toContain("[APPROVAL_REQUIRED]");
    expect(parseJsonBlock(pathProdBlocked).ruleId).toBe("policy.prod_write_gate");

    // 3. 审批通过后以原参数重试：打开项目且链接的 env 不得被降级为 "dev"
    const gateId = String(hostGateMeta.gateId);
    policy.decideGate({ gateId, decision: "approve" });
    prodHost.projects.push({
      projectId: "proj-srv-prod-opened",
      projectKey: null,
      projectDisplayName: "new-api",
      projectRootPath: "/opt/new-api",
    });
    const created = await tool("create_project").run(
      {
        host: "prod-1",
        path: "/opt/new-api",
        env: "dev",
        link_to: "Bot Builder",
        approval_gate_id: gateId,
      },
      builderCaller,
    );
    expect(created).toContain("is open with workspace");
    const builderLinks = await services.links.forBot(BUILDER.id);
    const createdLink = builderLinks.find((link) => link.rootPath === "/opt/new-api");
    expect(createdLink?.env).toBe("prod");
  });

  it("stop_agent 在 prod 环境触发策略审批门禁，批准并匹配载荷后方可执行停止与归档", async () => {
    const { policy, prodHost, leadCaller } = await setupWithPolicy();

    // 先在 prod 启动一个只读巡检 agent
    const started = await tool("delegate_task").run(
      { project: "shop@prod", task: "Inspect prod logs", intent: "read_only" },
      leadCaller,
    );
    const dispatchId = String(parseJsonBlock(started).dispatchId);

    // 触发 stop_agent（archive: true）：在 prod 下应被 project_manage 写门禁拦截
    const blocked = await tool("stop_agent").run({ agent: dispatchId, archive: true }, leadCaller);
    expect(blocked).toContain("[APPROVAL_REQUIRED]");
    const meta = parseJsonBlock(blocked);
    expect(meta.ruleId).toBe("policy.prod_write_gate");
    expect(meta.intent).toBe("write");
    expect(prodHost.reloads).toHaveLength(0);
    expect(prodHost.archives).toHaveLength(0);

    // 审批通过后若篡改 archive 参数（例如改为 false），应拒绝复用门禁
    const gateId = String(meta.gateId);
    policy.decideGate({ gateId, decision: "approve" });
    await expect(
      tool("stop_agent").run(
        { agent: dispatchId, archive: false, approval_gate_id: gateId },
        leadCaller,
      ),
    ).rejects.toThrow(/NOT_ALLOWED|does not match/i);
    expect(prodHost.reloads).toHaveLength(0);

    // 携带一致参数与 approval_gate_id 重试，成功停止并归档
    const stopped = await tool("stop_agent").run(
      { agent: dispatchId, archive: true, approval_gate_id: gateId },
      leadCaller,
    );
    expect(stopped).toContain(`Stopped ${dispatchId}`);
    expect(stopped).toContain("archived it");
    expect(prodHost.reloads).toHaveLength(1);
    expect(prodHost.archives).toHaveLength(1);
  });
});
