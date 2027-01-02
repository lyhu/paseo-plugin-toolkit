import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginHookEvents, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import {
  ASKED_BY_LABEL,
  ASKED_IN_LABEL,
  HANDOFF_REQUEST_METADATA,
} from "../../shared/bots/handoff";
import { DispatchSchema, ProjectLinkSchema } from "../../shared/bots/projects";
import {
  controlPlaneHostResetBreakerRpc,
  controlPlaneHostsListRpc,
} from "../../shared/bots/rpc/control-plane";
import type { CommandAllowlist } from "../../server/bots/commands";
import { ControlPlaneRuntime } from "../../server/bots/control-plane/runtime";
import { registerBotsLifecycle } from "../../server/bots/lifecycle";
import type { McpOAuthProxy } from "../../server/bots/mcp-oauth-proxy";
import { listPendingWork } from "../../server/bots/pending";
import { registerControlPlane } from "../../server/bots/registration/control-plane";
import { RemoteServices } from "../../server/bots/remote";
import { RemoteHosts } from "../../server/bots/remote/hosts";
import { ActivityObserver } from "../../server/bots/remote/observer";
import type { ActivityStore, DispatchStore, LinkStore } from "../../server/bots/remote/stores";
import { RemoteWatcher } from "../../server/bots/remote/watcher";
import { fakeHost, makeBot } from "./helpers";

const tempDirs: string[] = [];
const originalPaseoHome = process.env.PASEO_HOME;

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "paseo-cp-pr4-"));
  tempDirs.push(dir);
  process.env.PASEO_HOME = dir;
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalPaseoHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = originalPaseoHome;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("HostPresenceService circuit breaker & RPCs", () => {
  it("opens breaker with exponential backoff after consecutive failures, redacts secrets, and resets cleanly", async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse("2026-10-01T10:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 3,
        baseBackoffMs: 10_000,
        maxBackoffMs: 30_000,
        now: () => nowMs,
      },
    });
    try {
      cp.presence.syncFromDirectory([
        { serverId: "self-host", label: "Local Mac", self: true, status: "online", error: null },
        { serverId: "prod-1", label: "Prod EU", self: false, status: "online", error: null },
      ]);

      expect(cp.presence.canScan("prod-1").allowed).toBe(true);

      // Failures 1 & 2 degrade host but keep breaker closed.
      cp.presence.recordFailure({ serverId: "prod-1", error: "connect timeout token=supersecret" });
      expect(cp.presence.get("prod-1")).toMatchObject({
        status: "degraded",
        consecutiveFailures: 1,
        nextScanAfter: null,
      });
      expect(cp.presence.get("prod-1")?.lastError).not.toContain("supersecret");
      expect(cp.presence.canScan("prod-1").allowed).toBe(true);

      cp.presence.recordFailure({ serverId: "prod-1", error: "socket hang up" });
      expect(cp.presence.get("prod-1")?.consecutiveFailures).toBe(2);
      expect(cp.presence.canScan("prod-1").allowed).toBe(true);

      // Failure 3 reaches threshold -> opens breaker for baseBackoffMs (10s).
      cp.presence.recordFailure({ serverId: "prod-1", error: "ECONNREFUSED" });
      const opened = cp.presence.get("prod-1")!;
      expect(opened.status).toBe("offline");
      expect(opened.consecutiveFailures).toBe(3);
      expect(opened.nextScanAfter).toBe(new Date(nowMs + 10_000).toISOString());
      expect(cp.presence.canScan("prod-1").allowed).toBe(false);

      // Failure 4 doubles backoff to 20s; Failure 5 caps at maxBackoffMs (30s).
      cp.presence.recordFailure({ serverId: "prod-1", error: "ECONNREFUSED" });
      expect(cp.presence.get("prod-1")?.nextScanAfter).toBe(new Date(nowMs + 20_000).toISOString());
      cp.presence.recordFailure({ serverId: "prod-1", error: "ECONNREFUSED" });
      expect(cp.presence.get("prod-1")?.nextScanAfter).toBe(new Date(nowMs + 30_000).toISOString());

      // Advancing past cooldown allows a half-open probe.
      nowMs += 30_000;
      expect(cp.presence.canScan("prod-1").allowed).toBe(true);

      // Successful probe closes the breaker and records latency + providers.
      cp.presence.recordSuccess({
        serverId: "prod-1",
        latencyMs: 42,
        providers: ["claude", "codex"],
      });
      expect(cp.presence.get("prod-1")).toMatchObject({
        status: "online",
        latencyMs: 42,
        providers: ["claude", "codex"],
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
      });

      // Trip again and verify manual resetBreaker clears it immediately.
      for (let i = 0; i < 3; i++) {
        cp.presence.recordFailure({ serverId: "prod-1", error: "down" });
      }
      expect(cp.presence.canScan("prod-1").allowed).toBe(false);
      const reset = cp.presence.resetBreaker("prod-1");
      expect(reset).toMatchObject({
        serverId: "prod-1",
        status: "unknown",
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
      });
      expect(cp.presence.canScan("prod-1").allowed).toBe(true);
    } finally {
      await cp.close();
    }
  });

  it("short-circuits RemoteWatcher scans when breaker is open and exposes hosts.list / reset-breaker RPCs", async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse("2026-10-01T11:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 2,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    await cp.start();
    const bot = makeBot({ id: "ops" });
    const host = fakeHost([bot]);
    host.attachControlPlane(cp);

    const remoteRefresh = vi.fn(async () => ({
      agent: { id: "remote-a1", status: "running", pendingPermissions: [] },
    }));
    const remoteClientFactory = vi.fn(async () => ({
      providers: {
        snapshot: async () => ({
          entries: [
            { provider: "claude", enabled: true, status: "ready" },
            { provider: "codex", enabled: false, status: "unavailable" },
          ],
        }),
      },
      agents: {
        ref: () => ({ refresh: remoteRefresh }),
      },
    }));

    const localPaseo = {
      hosts: {
        list: async () => ({
          self: { serverId: "self-1", label: "Local Mac" },
          hosts: [{ serverId: "node-2", label: "Node 2", enabled: true, status: "online" }],
        }),
        client: remoteClientFactory,
      },
      providers: {
        snapshot: async () => ({
          entries: [{ provider: "claude", enabled: true, status: "ready" }],
        }),
      },
      agents: {
        ref: () => ({ refresh: async () => null, send: async () => {} }),
      },
    } as never;
    host.attach(localPaseo);

    const remote = new RemoteServices(host, {
      policy: cp.policy,
      presence: cp.presence,
      onDispatchSaved: (rows) => cp.syncRemoteDispatches(rows),
    });
    host.attachRemote(remote);

    const handlers = new Map<string, (input: unknown, context: { paseo: unknown }) => unknown>();
    const server = {
      handle: (
        contract: { name: string },
        handler: (i: unknown, c: { paseo: unknown }) => unknown,
      ) => {
        handlers.set(contract.name, handler);
      },
    };
    registerControlPlane(server as never, { host, attach: () => {} });

    try {
      // Seed an active dispatch on node-2.
      const at = new Date(nowMs).toISOString();
      await remote.dispatches.change((rows) => {
        rows.push(
          DispatchSchema.parse({
            id: "dsp_1111222233334444",
            botId: "ops",
            chatId: "origin-1",
            serverId: "node-2",
            hostLabel: "Node 2",
            agentId: "remote-a1",
            workspaceId: "ws-1",
            workspaceName: "main",
            projectName: "shop",
            env: "prod",
            title: "Check prod health",
            state: "running",
            digest: "d",
            idempotencyKey: "k",
            linkId: null,
            lastReply: null,
            task: "check",
            createdAt: at,
            updatedAt: at,
          }),
        );
      });

      // Trip breaker for node-2 (threshold = 2).
      cp.presence.recordFailure({ serverId: "node-2", hostLabel: "Node 2", error: "timeout 1" });
      cp.presence.recordFailure({ serverId: "node-2", hostLabel: "Node 2", error: "timeout 2" });
      expect(cp.presence.canScan("node-2").allowed).toBe(false);

      // RemoteHosts.use with respectBreaker must fail fast without creating a client.
      await expect(
        remote.hosts.use("node-2", async () => "ok", { checkOnline: false, respectBreaker: true }),
      ).rejects.toThrow(/circuit breaker is open/);
      expect(remoteClientFactory).not.toHaveBeenCalled();

      // RemoteWatcher.tick skips scanning node-2 while breaker is open and marks dispatch host_offline.
      await remote.watcher.tick();
      expect(remoteClientFactory).not.toHaveBeenCalled();
      expect(remoteRefresh).not.toHaveBeenCalled();
      const updated = await remote.dispatches.get("dsp_1111222233334444");
      expect(updated?.state).toBe("host_offline");
      expect(updated?.stateReason).toMatch(/circuit breaker is open/);

      // Reset breaker via RPC, then refresh hosts via RPC -> probes both self-1 and node-2.
      const resetRes = (await handlers.get(controlPlaneHostResetBreakerRpc.name)!(
        { serverId: "node-2" },
        { paseo: localPaseo },
      )) as { host: { consecutiveFailures: number; nextScanAfter: string | null } | null };
      expect(resetRes.host?.consecutiveFailures).toBe(0);
      expect(resetRes.host?.nextScanAfter).toBeNull();

      const hostsRes = (await handlers.get(controlPlaneHostsListRpc.name)!(
        { refresh: true },
        { paseo: localPaseo },
      )) as {
        hosts: Array<{
          serverId: string;
          status: string;
          providers: string[];
          activeRemoteAgents: number;
        }>;
      };
      expect(remoteClientFactory).toHaveBeenCalledTimes(1);
      const node2 = hostsRes.hosts.find((entry) => entry.serverId === "node-2");
      expect(node2).toMatchObject({
        serverId: "node-2",
        status: "online",
        providers: ["claude"],
        activeRemoteAgents: 1,
      });
    } finally {
      await remote.stop();
      await cp.close();
    }
  });
});

describe("presence/remote/sqlite review regressions", () => {
  it("keeps probe failures recorded by probeHost instead of overwriting them with process success", async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse("2026-10-02T09:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 3,
        baseBackoffMs: 10_000,
        maxBackoffMs: 30_000,
        now: () => nowMs,
      },
    });
    try {
      const paseo = {
        hosts: {
          list: async () => ({
            self: { serverId: "self-1", label: "Local Mac" },
            hosts: [{ serverId: "dead-1", label: "Dead Host", enabled: true, status: "online" }],
          }),
          client: async () => ({
            providers: {
              snapshot: async () => {
                throw new Error("connect ECONNREFUSED 10.0.0.9:6767");
              },
            },
            dispose: () => {},
          }),
        },
        providers: {
          snapshot: async () => ({ entries: [] }),
        },
      } as never;
      const hosts = new RemoteHosts(
        { requirePaseo: () => paseo, onAttach: () => () => {} },
        cp.presence,
      );
      await cp.presence.refreshAll(hosts, { force: true });
      expect(cp.presence.get("dead-1")).toMatchObject({
        status: "degraded",
        consecutiveFailures: 1,
        lastError: expect.stringContaining("ECONNREFUSED"),
      });
      await cp.presence.refreshAll(hosts, { force: true });
      expect(cp.presence.get("dead-1")?.consecutiveFailures).toBe(2);
      await cp.presence.refreshAll(hosts, { force: true });
      const opened = cp.presence.get("dead-1")!;
      expect(opened.status).toBe("offline");
      expect(opened.consecutiveFailures).toBe(3);
      expect(opened.nextScanAfter).not.toBeNull();
      expect(cp.presence.canScan("dead-1").allowed).toBe(false);
      hosts.dispose();
    } finally {
      await cp.close();
    }
  });

  it("counts an observer host failure once when hosts.use already recorded it", async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse("2026-10-02T10:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 3,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    try {
      const at = new Date(nowMs).toISOString();
      const link = ProjectLinkSchema.parse({
        id: "lnk_deadhost",
        botId: "ops",
        serverId: "dead-2",
        projectId: "proj-1",
        projectName: "shop",
        createdAt: at,
        updatedAt: at,
      });
      const links = {
        all: async () => [link],
        get: async () => link,
        update: async () => {},
      } as unknown as LinkStore;
      const activity = {
        read: async () => ({ activity: [], seen: {} }),
        change: async () => {},
      } as unknown as ActivityStore;
      const paseo = {
        hosts: {
          list: async () => ({
            self: { serverId: "self-1", label: "Local Mac" },
            hosts: [{ serverId: "dead-2", label: "Dead 2", enabled: true, status: "online" }],
          }),
          client: async () => ({
            projects: {
              list: async () => {
                throw new Error("paseo host is disconnected");
              },
            },
            workspaces: { list: async () => ({ entries: [] }) },
            dispose: () => {},
          }),
        },
      } as never;
      const hosts = new RemoteHosts(
        { requirePaseo: () => paseo, onAttach: () => () => {} },
        cp.presence,
      );
      const observer = new ActivityObserver({
        host: { paseo } as never,
        hosts,
        links,
        activity,
        record: async () => {},
        touched: () => {},
      });
      await observer.tick();
      expect(cp.presence.get("dead-2")?.consecutiveFailures).toBe(1);
      await observer.tick();
      // hosts.use 已记录一次，外层 catch 不再重复计数（旧实现会是 2 / 4）。
      expect(cp.presence.get("dead-2")?.consecutiveFailures).toBe(2);
      hosts.dispose();
    } finally {
      await cp.close();
    }
  });

  it("does not count local_disconnected observer failures toward the host breaker", async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse("2026-10-02T10:30:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 2,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    await cp.start();
    try {
      const at = new Date(nowMs).toISOString();
      const link = ProjectLinkSchema.parse({
        id: "lnk_localclose",
        botId: "ops",
        serverId: "host-x",
        projectId: "proj-1",
        projectName: "shop",
        createdAt: at,
        updatedAt: at,
      });
      const links = {
        all: async () => [link],
        get: async () => link,
        update: async () => {},
      } as unknown as LinkStore;
      const activity = {
        read: async () => ({ activity: [], seen: {} }),
        change: async () => {},
      } as unknown as ActivityStore;
      const paseo = {
        hosts: {
          list: async () => ({
            self: { serverId: "self-1", label: "Local Mac" },
            hosts: [{ serverId: "host-x", label: "Host X", enabled: true, status: "online" }],
          }),
          client: async () => ({
            projects: {
              list: async () => {
                throw new Error("daemon client closed");
              },
            },
            workspaces: { list: async () => ({ entries: [] }) },
            dispose: () => {},
          }),
        },
      } as never;
      const hosts = new RemoteHosts(
        { requirePaseo: () => paseo, onAttach: () => () => {} },
        cp.presence,
      );
      const observer = new ActivityObserver({
        host: { paseo } as never,
        hosts,
        links,
        activity,
        record: async () => {},
        touched: () => {},
      });
      await observer.tick();
      await observer.tick();
      // 本机连接关闭不是远端主机故障，连续巡检也不累计熔断失败。
      expect(cp.presence.get("host-x")).toMatchObject({
        status: "online",
        consecutiveFailures: 0,
      });
      hosts.dispose();
    } finally {
      await cp.close();
    }
  });

  it("records one breaker failure per reconcile pass and never clears midway", async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse("2026-10-02T10:45:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 5,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    try {
      const at = new Date(nowMs).toISOString();
      cp.presence.syncFromDirectory([
        { serverId: "self-1", label: "Local Mac", self: true, status: "online", error: null },
        { serverId: "h-1", label: "H1", self: false, status: "online", error: null },
      ]);
      cp.presence.recordFailure({ serverId: "h-1", error: "earlier failure" });
      expect(cp.presence.get("h-1")?.consecutiveFailures).toBe(1);
      const successSpy = vi.spyOn(cp.presence, "recordSuccess");
      const failureSpy = vi.spyOn(cp.presence, "recordFailure");
      const row = (id: string, agentId: string) =>
        DispatchSchema.parse({
          id,
          botId: "ops",
          chatId: "origin-1",
          serverId: "h-1",
          hostLabel: "H1",
          agentId,
          workspaceId: "ws-1",
          workspaceName: "main",
          projectName: "shop",
          env: "prod",
          title: "check",
          state: "running",
          digest: "d",
          idempotencyKey: `k-${id}`,
          linkId: null,
          lastReply: null,
          task: "check",
          createdAt: at,
          updatedAt: at,
        });
      const rows = [
        row("dsp_1111111111111111", "a-ok"),
        row("dsp_2222222222222222", "a-bad"),
        row("dsp_3333333333333333", "a-ok-2"),
      ];
      const paseo = {
        hosts: {
          list: async () => ({
            self: { serverId: "self-1", label: "Local Mac" },
            hosts: [{ serverId: "h-1", label: "H1", enabled: true, status: "online" }],
          }),
          client: async () => ({
            agents: {
              ref: (agentId: string) => ({
                refresh: async () => {
                  if (agentId === "a-bad") throw new Error("socket hang up");
                  return { agent: { id: agentId, status: "running" } };
                },
              }),
            },
            dispose: () => {},
          }),
        },
      } as never;
      const hosts = new RemoteHosts(
        { requirePaseo: () => paseo, onAttach: () => () => {} },
        cp.presence,
      );
      const watcher = new RemoteWatcher({
        host: { requirePaseo: () => paseo, onAttach: () => () => {}, paseo } as never,
        hosts,
        dispatches: {
          all: async () => rows,
          get: async (id: string) => rows.find((entry) => entry.id === id) ?? null,
          patch: async () => null,
        } as unknown as DispatchStore,
        record: async () => {},
      });
      await watcher.tick();
      // 三行巡检只作为一次失败采样，不因中间行成功而清零，也不因多行失败重复计数。
      expect(successSpy).not.toHaveBeenCalled();
      expect(failureSpy).toHaveBeenCalledTimes(1);
      expect(failureSpy).toHaveBeenCalledWith({
        serverId: "h-1",
        error: expect.any(Error),
        offline: false,
      });
      expect(cp.presence.get("h-1")?.consecutiveFailures).toBe(2);
      hosts.dispose();
    } finally {
      await cp.close();
    }
  });

  it("records one breaker success per all-successful reconcile pass", async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse("2026-10-02T10:50:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 5,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    try {
      const at = new Date(nowMs).toISOString();
      cp.presence.syncFromDirectory([
        { serverId: "self-1", label: "Local Mac", self: true, status: "online", error: null },
        { serverId: "h-2", label: "H2", self: false, status: "online", error: null },
      ]);
      cp.presence.recordFailure({ serverId: "h-2", error: "failure 1" });
      cp.presence.recordFailure({ serverId: "h-2", error: "failure 2" });
      expect(cp.presence.get("h-2")?.consecutiveFailures).toBe(2);
      const successSpy = vi.spyOn(cp.presence, "recordSuccess");
      const failureSpy = vi.spyOn(cp.presence, "recordFailure");
      const rows = ["a-1", "a-2", "a-3"].map((agentId, index) =>
        DispatchSchema.parse({
          id: `dsp_444444444444444${index}`,
          botId: "ops",
          chatId: "origin-1",
          serverId: "h-2",
          hostLabel: "H2",
          agentId,
          workspaceId: "ws-1",
          workspaceName: "main",
          projectName: "shop",
          env: "prod",
          title: "check",
          state: "running",
          digest: "d",
          idempotencyKey: `k-${agentId}`,
          linkId: null,
          lastReply: null,
          task: "check",
          createdAt: at,
          updatedAt: at,
        }),
      );
      const paseo = {
        hosts: {
          list: async () => ({
            self: { serverId: "self-1", label: "Local Mac" },
            hosts: [{ serverId: "h-2", label: "H2", enabled: true, status: "online" }],
          }),
          client: async () => ({
            agents: {
              ref: (agentId: string) => ({
                refresh: async () => ({ agent: { id: agentId, status: "running" } }),
              }),
            },
            dispose: () => {},
          }),
        },
      } as never;
      const hosts = new RemoteHosts(
        { requirePaseo: () => paseo, onAttach: () => () => {} },
        cp.presence,
      );
      const watcher = new RemoteWatcher({
        host: { requirePaseo: () => paseo, onAttach: () => () => {}, paseo } as never,
        hosts,
        dispatches: {
          all: async () => rows,
          get: async (id: string) => rows.find((entry) => entry.id === id) ?? null,
          patch: async () => null,
        } as unknown as DispatchStore,
        record: async () => {},
      });
      await watcher.tick();
      expect(successSpy).toHaveBeenCalledTimes(1);
      expect(successSpy).toHaveBeenCalledWith({
        serverId: "h-2",
        latencyMs: expect.any(Number),
      });
      expect(failureSpy).not.toHaveBeenCalled();
      expect(cp.presence.get("h-2")?.consecutiveFailures).toBe(0);
      hosts.dispose();
    } finally {
      await cp.close();
    }
  });

  it("does not accumulate breaker failures for directory-offline hosts and recovers when online", async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse("2026-10-02T11:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 2,
        baseBackoffMs: 60_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    await cp.start();
    try {
      const offlineEntry = {
        serverId: "edge-1",
        label: "Edge",
        self: false,
        status: "offline",
        error: "host is disconnected",
      };
      const onlineEntry = {
        serverId: "edge-1",
        label: "Edge",
        self: false,
        status: "online",
        error: null,
      };
      const use = vi.fn(async () => {
        throw new Error("directory-offline host must not be probed");
      });
      const fakeHosts: Pick<RemoteHosts, "list" | "use"> = {
        list: vi.fn(async () => [offlineEntry]),
        use,
      };
      for (let i = 0; i < 5; i++) {
        nowMs += 60_000;
        await cp.presence.refreshAll(fakeHosts);
      }
      expect(use).not.toHaveBeenCalled();
      expect(cp.presence.get("edge-1")).toMatchObject({
        status: "offline",
        consecutiveFailures: 0,
        nextScanAfter: null,
      });
      expect(cp.presence.canScan("edge-1").allowed).toBe(true);

      cp.presence.syncFromDirectory([onlineEntry]);
      expect(cp.presence.get("edge-1")).toMatchObject({
        status: "online",
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
      });
      expect(cp.presence.canScan("edge-1").allowed).toBe(true);
    } finally {
      await cp.close();
    }
  });

  it("queues a forced refresh after an in-flight probe and merges latest active remote agent counts", async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse("2026-10-02T12:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 1,
        baseBackoffMs: 30_000,
        maxBackoffMs: 300_000,
        now: () => nowMs,
      },
    });
    try {
      const onlineEntry = {
        serverId: "slow-1",
        label: "Slow",
        self: false,
        status: "online",
        error: null,
      };
      let markStarted: () => void = () => {};
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      let rejectFirst: (error: Error) => void = () => {};
      let snapshotCalls = 0;
      const api = {
        providers: {
          snapshot: async () => {
            snapshotCalls += 1;
            if (snapshotCalls === 1) {
              markStarted();
              await new Promise<never>((_resolve, reject) => {
                rejectFirst = reject;
              });
            }
            return { entries: [{ provider: "claude", enabled: true, status: "ready" }] };
          },
        },
      };
      const fakeHosts: Pick<RemoteHosts, "list" | "use"> = {
        list: async () => [onlineEntry],
        use: async (_serverId, work) => work(api as never),
      };
      const first = cp.presence.refreshAll(fakeHosts, {
        activeRemoteAgentsByServer: new Map([["slow-1", 1]]),
      });
      await started;
      const queued = cp.presence.refreshAll(fakeHosts, {
        force: true,
        activeRemoteAgentsByServer: new Map([["slow-1", 2]]),
      });
      rejectFirst(new Error("late probe failure"));
      const [firstResult, queuedResult] = await Promise.all([first, queued]);
      expect(snapshotCalls).toBe(2);
      expect(cp.presence.get("slow-1")).toMatchObject({
        status: "online",
        consecutiveFailures: 0,
        activeRemoteAgents: 2,
      });
      expect(firstResult.find((row) => row.serverId === "slow-1")?.activeRemoteAgents).toBe(2);
      expect(queuedResult.find((row) => row.serverId === "slow-1")?.activeRemoteAgents).toBe(2);
    } finally {
      await cp.close();
    }
  });

  it("treats hosts missing from a provided active remote agent map as zero", async () => {
    const dir = makeTempDir();
    const cp = new ControlPlaneRuntime({ dataDir: dir });
    try {
      const entries = [
        { serverId: "self-1", label: "Self", self: true, status: "online", error: null },
        { serverId: "remote-1", label: "Remote", self: false, status: "online", error: null },
      ];
      cp.presence.syncFromDirectory(entries, new Map([["remote-1", 5]]));
      expect(cp.presence.get("remote-1")?.activeRemoteAgents).toBe(5);
      // 未提供 Map 时保留原值。
      cp.presence.syncFromDirectory(entries);
      expect(cp.presence.get("remote-1")?.activeRemoteAgents).toBe(5);
      // 提供了 Map 但缺少该主机时视为 0，而不是回退旧值。
      cp.presence.syncFromDirectory(entries, new Map([["self-1", 1]]));
      expect(cp.presence.get("remote-1")?.activeRemoteAgents).toBe(0);
      expect(cp.presence.get("self-1")?.activeRemoteAgents).toBe(1);
    } finally {
      await cp.close();
    }
  });

  it("preserves breaker state across directory-offline transitions, avoids contradictory online with failures, and truncates long labels/providers", async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse("2026-10-02T13:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      presence: {
        openThreshold: 3,
        baseBackoffMs: 10_000,
        maxBackoffMs: 60_000,
        now: () => nowMs,
      },
    });
    try {
      cp.presence.syncFromDirectory([
        { serverId: "h-keep", label: "L".repeat(250), self: false, status: "online", error: null },
      ]);
      expect(cp.presence.get("h-keep")?.hostLabel).toHaveLength(200);

      // 累计 1 次失败（尚未达到 openThreshold=3，处于 degraded）
      cp.presence.recordFailure({ serverId: "h-keep", error: "blip" });
      expect(cp.presence.get("h-keep")).toMatchObject({
        status: "degraded",
        consecutiveFailures: 1,
      });

      // 目录报 online 时不得在 consecutiveFailures > 0 时覆写为矛盾的 online
      cp.presence.syncFromDirectory([
        { serverId: "h-keep", label: "Keep", self: false, status: "online", error: null },
      ]);
      expect(cp.presence.get("h-keep")).toMatchObject({
        status: "degraded",
        consecutiveFailures: 1,
      });

      // 再失败两次打开熔断
      cp.presence.recordFailure({ serverId: "h-keep", error: "down 2" });
      cp.presence.recordFailure({ serverId: "h-keep", error: "down 3" });
      const openBefore = cp.presence.get("h-keep")!;
      expect(openBefore.consecutiveFailures).toBe(3);
      expect(openBefore.nextScanAfter).not.toBeNull();

      // 目录报 offline 时不得清除既有熔断失败计数与冷却截止时间
      cp.presence.syncFromDirectory([
        {
          serverId: "h-keep",
          label: "Keep",
          self: false,
          status: "offline",
          error: "disconnected",
        },
      ]);
      expect(cp.presence.get("h-keep")).toMatchObject({
        status: "offline",
        consecutiveFailures: 3,
        nextScanAfter: openBefore.nextScanAfter,
      });

      // 超长 provider 名称在 recordSuccess 中截断至 100 字符
      cp.presence.recordSuccess({
        serverId: "h-keep",
        providers: ["p".repeat(150)],
      });
      expect(cp.presence.get("h-keep")?.providers[0]).toHaveLength(100);
    } finally {
      await cp.close();
    }
  });
});

describe("BotChatCacheService fast-path & lifecycle incremental updates", () => {
  it("serves pending permissions and WorkIndex from SQLite cache without IPC and reflects lifecycle updates", async () => {
    const dir = makeTempDir();
    let nowMs = Date.parse("2026-10-01T12:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      chatCache: { now: () => nowMs },
    });
    const lead = makeBot({ id: "lead", name: "Lead" });
    const ops = makeBot({ id: "ops", name: "Ops" });
    const host = fakeHost([lead, ops]);
    host.attachControlPlane(cp);
    const remote = new RemoteServices(host, { presence: cp.presence });
    host.attachRemote(remote);

    const requester = { requesterBotId: "lead", requesterAgentId: "lead-chat", notify: true };
    const list = vi.fn(async ({ filter }: { filter: { labels: Record<string, string> } }) => {
      const botId = filter.labels[BOT_LABEL];
      if (botId === "lead") {
        return {
          entries: [
            {
              agent: {
                id: "lead-chat",
                title: "Main thread",
                status: "idle",
                labels: { [BOT_LABEL]: "lead" },
                pendingPermissions: [],
                updatedAt: new Date(nowMs).toISOString(),
              },
            },
          ],
          pageInfo: { hasMore: false, nextCursor: null },
        };
      }
      return {
        entries: [
          {
            agent: {
              id: "ops-worker",
              title: "Deploy check",
              status: "running",
              labels: {
                [BOT_LABEL]: "ops",
                [ASKED_BY_LABEL]: "lead",
                [ASKED_IN_LABEL]: "lead-chat",
              },
              metadata: { [HANDOFF_REQUEST_METADATA]: requester },
              pendingPermissions: [{ id: "perm-1", name: "Bash", title: "Run deploy" }],
              updatedAt: new Date(nowMs).toISOString(),
            },
          },
        ],
        pageInfo: { hasMore: false, nextCursor: null },
      };
    });

    const paseo = {
      agents: {
        list,
        ref: vi.fn(() => ({
          respondToPermission: vi.fn(async () => {}),
          refresh: vi.fn(async () => null),
        })),
      },
    } as never;
    host.attach(paseo);

    // Wire lifecycle hooks to verify incremental cache updates.
    const hooks = new Map<string, (event: unknown, context: { paseo: unknown }) => unknown>();
    registerBotsLifecycle(
      {
        addHook: (
          name: string,
          handler: (event: unknown, context: { paseo: unknown }) => unknown,
        ) => {
          hooks.set(name, handler);
          return () => {};
        },
      } as never,
      {
        host,
        oauthProxy: { servers: vi.fn(async () => ({})) } as unknown as McpOAuthProxy,
        commands: { matches: vi.fn(async () => false) } as unknown as CommandAllowlist,
        onTurnStarted: vi.fn(async () => {}),
        onTurnEnded: vi.fn(async () => {}),
        recoverInteractions: vi.fn(),
        retryProposals: vi.fn(),
        notifyHandoff: vi.fn(async () => {}),
      },
    );

    try {
      // First call populates bot_chat_cache from live Paseo scan (2 calls: lead + ops).
      const first = await listPendingWork(host, undefined, true);
      expect(list).toHaveBeenCalledTimes(2);
      expect(first.coverage.permissions).toBe(true);
      expect(first.items).toMatchObject([
        { kind: "permission", botId: "ops", agentId: "ops-worker", requestId: "perm-1" },
      ]);
      expect(first.work?.items).toMatchObject([
        {
          kind: "handoff",
          id: "ops-worker",
          botId: "ops",
          state: "needs_input",
          origin: { botId: "lead", agentId: "lead-chat" },
        },
      ]);

      // Second call within 15s TTL uses SQLite bot_chat_cache with ZERO Paseo IPC!
      list.mockClear();
      nowMs += 5_000;
      const second = await listPendingWork(host, undefined, true);
      expect(list).not.toHaveBeenCalled();
      expect(second.coverage.permissions).toBe(true);
      expect(second.items).toMatchObject([
        { kind: "permission", botId: "ops", agentId: "ops-worker", requestId: "perm-1" },
      ]);
      expect(second.work?.items).toMatchObject([
        {
          kind: "handoff",
          id: "ops-worker",
          state: "needs_input",
          origin: { botId: "lead", agentId: "lead-chat" },
        },
      ]);

      // Lifecycle hook: open new chat + permission request -> immediately visible on cached read!
      await hooks.get("agent.open.before")!(
        {
          request: {
            agentId: "ops-chat-2",
            title: "DB migration",
            labels: { [BOT_LABEL]: "ops" },
            purpose: "interactive",
            mcpServers: {},
          } as unknown as PluginSessionOpenRequest,
        },
        { paseo },
      );
      await hooks.get("agent.permission.before")!(
        {
          agent: { id: "ops-chat-2", cwd: "/repo" },
          request: {
            id: "perm-2",
            provider: "claude",
            kind: "tool",
            name: "Edit",
            title: "Edit schema.sql",
          } as PluginHookEvents["agent.permission.before"]["request"],
        },
        { paseo },
      );
      const afterPerm = await listPendingWork(host, "ops");
      expect(list).not.toHaveBeenCalled();
      expect(afterPerm.items.map((item) => item.requestId).sort()).toEqual(["perm-1", "perm-2"]);

      // Lifecycle hook: turn.after on ops-chat-2 clears its resolved pending permission immediately.
      await hooks.get("agent.turn.after")!(
        { agent: { id: "ops-chat-2", title: "DB migration" } },
        { paseo },
      );
      const afterTurn = await listPendingWork(host, "ops");
      expect(list).not.toHaveBeenCalled();
      expect(afterTurn.items.map((item) => item.requestId)).toEqual(["perm-1"]);

      // Advance past 15s TTL -> triggers live rescan and prunes ops-chat-2 (not returned by live list).
      nowMs += 20_000;
      const refreshed = await listPendingWork(host, "ops");
      expect(list).toHaveBeenCalledTimes(1);
      expect(refreshed.items.map((item) => item.requestId)).toEqual(["perm-1"]);
      expect(cp.store.listBotChatCache("ops").map((row) => row.agentId)).toEqual(["ops-worker"]);
    } finally {
      await remote.stop();
      await cp.close();
    }
  });

  it("merges cached pending permissions with live scans through the same latest-owner rule", async () => {
    const dir = makeTempDir();
    const nowMs = Date.parse("2026-10-01T13:00:00.000Z");
    const cp = new ControlPlaneRuntime({
      dataDir: dir,
      chatCache: { now: () => nowMs },
    });
    const lead = makeBot({ id: "lead", name: "Lead" });
    const ops = makeBot({ id: "ops", name: "Ops" });
    const host = fakeHost([lead, ops]);
    host.attachControlPlane(cp);
    const remote = new RemoteServices(host, { presence: cp.presence });
    host.attachRemote(remote);

    cp.chatCache.syncBotAgents(
      "lead",
      [
        {
          id: "shared-chat",
          title: "Cached lead view",
          status: "idle",
          labels: { [BOT_LABEL]: "lead" },
          pendingPermissions: [
            { id: "perm-old", title: "Old owner", name: "Bash", description: null },
          ],
          updatedAt: new Date(nowMs - 5_000).toISOString(),
        },
      ],
      new Date(nowMs).toISOString(),
    );

    const list = vi.fn(async ({ filter }: { filter: { labels: Record<string, string> } }) => {
      const botId = filter.labels[BOT_LABEL];
      if (botId === "lead") throw new Error("fresh cache must not call agents.list for lead");
      return {
        entries: [
          {
            agent: {
              id: "shared-chat",
              title: "Live ops view",
              status: "idle",
              labels: { [BOT_LABEL]: "ops" },
              pendingPermissions: [
                { id: "perm-new", title: "New owner", name: "Bash", description: null },
              ],
              updatedAt: new Date(nowMs).toISOString(),
            },
          },
        ],
        pageInfo: { hasMore: false, nextCursor: null },
      };
    });
    const paseo = {
      agents: { list, ref: vi.fn(() => ({ refresh: vi.fn(async () => null) })) },
    } as never;
    host.attach(paseo);

    try {
      const result = await listPendingWork(host);
      expect(list).toHaveBeenCalledTimes(1);
      expect(list.mock.calls[0]![0].filter.labels[BOT_LABEL]).toBe("ops");
      // 缓存与实时结果是同一会话时只保留较新归属方的一条，不把两份权限都追加到列表里。
      expect(result.items).toMatchObject([
        { botId: "ops", agentId: "shared-chat", requestId: "perm-new" },
      ]);
    } finally {
      await remote.stop();
      await cp.close();
    }
  });
});
