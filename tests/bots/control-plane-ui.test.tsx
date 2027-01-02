import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PendingScreen } from "../../client/bots/PendingScreen";
import type { Bot } from "../../shared/bots/bot";
import type { PendingWork } from "../../server/bots/pending";

const rpcMocks = vi.hoisted(() => ({
  pending: vi.fn(),
  policyPending: vi.fn(),
  policyDecide: vi.fn(),
  hostsList: vi.fn(),
  hostResetBreaker: vi.fn(),
  ordersList: vi.fn(),
  orderGet: vi.fn(),
  orderAction: vi.fn(),
}));

vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => [],
  useRpc: ({ name }: { name: string }) => {
    switch (name) {
      case "bots.pending.list":
        return rpcMocks.pending;
      case "bots.policy.pending.list":
        return rpcMocks.policyPending;
      case "bots.policy.decide":
        return rpcMocks.policyDecide;
      case "bots.control-plane.hosts.list":
        return rpcMocks.hostsList;
      case "bots.control-plane.hosts.reset-breaker":
        return rpcMocks.hostResetBreaker;
      case "bots.control-plane.orders.list":
        return rpcMocks.ordersList;
      case "bots.control-plane.orders.get":
        return rpcMocks.orderGet;
      case "bots.control-plane.orders.action":
        return rpcMocks.orderAction;
      default:
        return vi.fn();
    }
  },
  defineTranslations: (definition: { resources: { en: Record<string, unknown> } }) => ({
    resources: definition.resources,
    message: (key: string) => key,
  }),
  useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  TextInput: "TextInput",
  SettingsSelect: "SettingsSelect",
  ScrollView: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: ({
    children,
    ..._props
  }: {
    children: ReactNode | ((state: { pressed: boolean }) => ReactNode);
  }) => (typeof children === "function" ? children({ pressed: false }) : children),
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 1024, height: 768 }),
}));

vi.mock("../../client/ui/typography", () => ({ ui: (size: number) => size, code: () => 12 }));
const confirmMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../../client/ui/native", () => ({
  CONTENT_MAX_WIDTH: 720,
  MONO_FONT: "monospace",
  MONO_PROPS: {},
  confirmDialog: confirmMock,
  errorText: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  nativeTokens: () => ({
    interactionHighlight: "highlight",
    surface3: "surface3",
    borderAccent: "borderAccent",
  }),
  useHover: () => ({ hovered: false, hoverProps: {} }),
  withAlpha: (color: string) => color,
}));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const bot: Bot = { id: "bot-ops", name: "Ops Bot", hostId: null, archived: false } as Bot;
const NOW = "2026-11-18T08:00:00.000Z";

const emptyPending: PendingWork = {
  generatedAt: NOW,
  coverage: { permissions: true, proposals: true, interactions: true, tasks: true, gates: true },
  remoteSkipped: 0,
  items: [],
};

function flatten(node: unknown): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(flatten).join("");
  if (node && typeof node === "object" && "children" in node)
    return flatten((node as { children: unknown }).children);
  return "";
}

let root: ReactTestRenderer | undefined;

beforeEach(() => {
  for (const mock of Object.values(rpcMocks)) mock.mockReset();
  confirmMock.mockReset();
  confirmMock.mockResolvedValue(true);
  rpcMocks.pending.mockResolvedValue(emptyPending);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openControlPlane() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const onOpen = vi.fn();
  await act(async () => {
    root = create(
      <QueryClientProvider client={client}>
        <PendingScreen
          colors={
            {
              surface0: "#000",
              surface1: "#111",
              surface2: "#222",
              border: "#333",
              foreground: "#fff",
              foregroundMuted: "#999",
              accent: "#09f",
              accentForeground: "#fff",
              statusSuccess: "#0a0",
              statusWarning: "#fa0",
              statusDanger: "#f00",
            } as never
          }
          bots={[bot]}
          compact={false}
          bottomInset={0}
          onOpen={onOpen}
        />
      </QueryClientProvider>,
    );
  });
  await flush();
  const tabs = root!.root.findAll((node) => node.props.accessibilityRole === "tab");
  expect(tabs).toHaveLength(3);
  await act(async () => tabs[2]!.props.onPress());
  await flush();
  const text = () => flatten(root!.toJSON());
  const pressButton = async (label: string) => {
    const button = root!.root.findAll(
      (node) => node.props.accessibilityLabel === label && typeof node.props.onPress === "function",
    )[0];
    expect(button, `Expected button with label "${label}"`).toBeDefined();
    await act(async () => {
      button!.props.onPress();
    });
    await flush();
  };
  return { onOpen, client, text, pressButton };
}

describe("ControlPlaneView UI", () => {
  it("renders policy approvals, submits Approve/Reject decisions, probes hosts, and resets circuit breakers", async () => {
    rpcMocks.policyPending.mockResolvedValue({
      approvals: [
        {
          gate: {
            gateId: "pg_aaaaaaaaaaaa",
            orderId: "wo_111111111111",
            runId: null,
            kind: "policy_approval",
            question: "Approve prod write: Deploy release token=secret123",
            options: ["approve", "reject"],
            policySnapshot: {
              action: "delegate_task",
              linkId: "lnk_1",
              serverId: "prod-1",
              hostLabel: "Prod EU",
              projectName: "shop",
              env: "prod",
              workspaceId: "ws-1",
              workspaceName: "release",
              modeId: null,
              intent: "write",
              taskSummary: "Run prod migration token=hidden456",
            },
            status: "pending",
            interactionId: null,
            chatId: "chat-lead",
            resolution: null,
            createdAt: NOW,
            resolvedAt: null,
          },
          order: {
            id: "wo_111111111111",
            kind: "dispatch",
            goalId: null,
            parentOrderId: null,
            objective: "Deploy release",
            context: "",
            requester: { kind: "bot", botId: "bot-ops", agentId: "chat-lead" },
            targetKind: "remote_agent",
            targetBotId: "bot-ops",
            linkId: "lnk_1",
            serverId: "prod-1",
            projectName: "shop",
            env: "prod",
            workspaceId: "ws-1",
            workspaceName: "release",
            purpose: "task",
            requestKeyHash: null,
            contentDigest: null,
            status: "waiting_approval",
            blockedReason: null,
            maxAttempts: 1,
            activeRunId: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            result: null,
            acceptance: null,
            legacySource: null,
            legacyId: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      ],
    });

    rpcMocks.hostsList.mockResolvedValue({
      hosts: [
        {
          serverId: "self-1",
          hostLabel: "Local Mac",
          isSelf: true,
          status: "online",
          latencyMs: 12,
          providers: ["claude", "codex"],
          activeRemoteAgents: 0,
          consecutiveFailures: 0,
          nextScanAfter: null,
          lastError: null,
          lastSeenAt: NOW,
          updatedAt: NOW,
        },
        {
          serverId: "prod-1",
          hostLabel: "Prod EU",
          isSelf: false,
          status: "offline",
          latencyMs: null,
          providers: [],
          activeRemoteAgents: 2,
          consecutiveFailures: 3,
          nextScanAfter: "2026-11-18T08:05:00.000Z",
          lastError: "ECONNREFUSED token=leaked789",
          lastSeenAt: null,
          updatedAt: NOW,
        },
      ],
      updatedAt: NOW,
    });

    rpcMocks.ordersList.mockResolvedValue({
      orders: [],
      countsByGroup: { action: 0, active: 0, review: 0, finished: 0 },
    });

    rpcMocks.policyDecide.mockResolvedValue({ alreadyResolved: false });
    rpcMocks.hostResetBreaker.mockResolvedValue({ host: null });

    const screen = await openControlPlane();
    const rendered = screen.text();

    // Policy approval rendered with secrets redacted
    expect(rendered).toContain("Approve prod write: Deploy release");
    expect(rendered).toContain("shop@prod · Prod EU · release");
    expect(rendered).not.toContain("secret123");
    expect(rendered).not.toContain("hidden456");

    // Host presence & open circuit breaker rendered with secrets redacted
    expect(rendered).toContain("Local Mac");
    expect(rendered).toContain("12 ms");
    expect(rendered).toContain("claude, codex");
    expect(rendered).toContain("Prod EU");
    expect(rendered).toContain("2 active");
    expect(rendered).toContain("Circuit breaker open until");
    expect(rendered).not.toContain("leaked789");

    // Original chat navigation works from policy approval card
    await screen.pressButton("Original chat");
    expect(screen.onOpen).toHaveBeenCalledWith({ botId: "bot-ops", agentId: "chat-lead" });

    // Approve button invokes policyDecideRpc
    await screen.pressButton("Approve");
    expect(rpcMocks.policyDecide).toHaveBeenCalledWith({
      gateId: "pg_aaaaaaaaaaaa",
      decision: "approve",
    });

    // Probe hosts calls hostsList with refresh: true
    await screen.pressButton("Probe hosts");
    expect(rpcMocks.hostsList).toHaveBeenCalledWith({ refresh: true });

    // Reset breaker invokes controlPlaneHostResetBreakerRpc
    await screen.pressButton("Reset breaker");
    expect(rpcMocks.hostResetBreaker).toHaveBeenCalledWith({ serverId: "prod-1" });
  });

  it("filters work orders, executes Accept/Unblock actions, and lazily expands runs, receipts, and policy audit", async () => {
    rpcMocks.policyPending.mockResolvedValue({ approvals: [] });
    rpcMocks.hostsList.mockResolvedValue({ hosts: [], updatedAt: NOW });
    const allOrders = [
      {
        id: "wo_review000001",
        kind: "orchestrated",
        goalId: null,
        parentOrderId: null,
        objective: "Verify backup restore",
        context: "",
        requester: { kind: "user" },
        targetKind: "local_bot",
        targetBotId: "bot-ops",
        linkId: null,
        serverId: null,
        projectName: "infra",
        env: "staging",
        workspaceId: null,
        workspaceName: "",
        purpose: "task",
        requestKeyHash: null,
        contentDigest: null,
        status: "awaiting_review",
        blockedReason: null,
        maxAttempts: 3,
        activeRunId: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        result: null,
        acceptance: null,
        legacySource: null,
        legacyId: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: "wo_blocked00002",
        kind: "dispatch",
        goalId: null,
        parentOrderId: null,
        objective: "Rotate prod cert",
        context: "",
        requester: { kind: "user" },
        targetKind: "remote_agent",
        targetBotId: "bot-ops",
        linkId: null,
        serverId: "prod-1",
        projectName: "edge",
        env: "prod",
        workspaceId: "ws-2",
        workspaceName: "certs",
        purpose: "task",
        requestKeyHash: null,
        contentDigest: null,
        status: "blocked",
        blockedReason: "Waiting on DNS change",
        maxAttempts: 1,
        activeRunId: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        result: null,
        acceptance: null,
        legacySource: null,
        legacyId: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
    rpcMocks.ordersList.mockImplementation(
      async (input: { statuses?: string[]; query?: string }) => {
        let list = allOrders;
        if (input?.statuses) {
          list = list.filter((order) => input.statuses!.includes(order.status));
        }
        if (input?.query) {
          const needle = input.query.toLowerCase();
          list = list.filter((order) =>
            [order.id, order.objective, order.projectName, order.env, order.workspaceName]
              .join(" ")
              .toLowerCase()
              .includes(needle),
          );
        }
        return {
          orders: list,
          countsByGroup: { action: 1, active: 0, review: 1, finished: 0 },
        };
      },
    );

    rpcMocks.orderGet.mockResolvedValue({
      detail: {
        order: { id: "wo_review000001" },
        dependsOn: ["wo_parent000000"],
        runs: [
          {
            runId: "run_1",
            orderId: "wo_review000001",
            runIndex: 1,
            retryOfRunId: null,
            adapter: "local_bot",
            serverId: null,
            hostLabel: "",
            workspaceId: null,
            workspaceName: "",
            agentId: "a1",
            placement: null,
            provider: "claude",
            thinking: null,
            state: "succeeded",
            stateReason: null,
            turns: 2,
            followUps: 0,
            followUpKeys: null,
            wake: null,
            pendingPermission: null,
            lastReply: null,
            misses: 0,
            offlineSince: null,
            offlineNotified: false,
            heartbeatAt: null,
            startedAt: NOW,
            settledAt: NOW,
            updatedAt: NOW,
          },
        ],
        receipts: [
          {
            id: "rcpt_1",
            orderId: "wo_review000001",
            runId: "run_1",
            outcome: "succeeded",
            summary: "Backup restored cleanly",
            files: ["restore.log"],
            evidence: [{ kind: "note", text: "checksum ok", verification: "runtime_verified" }],
            remaining: null,
            reported: true,
            createdAt: NOW,
          },
        ],
        gates: [],
        deliveries: [],
      },
      audit: [
        {
          id: "aud_1",
          orderId: "wo_review000001",
          gateId: null,
          action: "delegate_task",
          verdict: "allow",
          ruleId: "non_prod_allow",
          envTier: "staging",
          intent: "write",
          actorKind: "bot",
          actorId: "bot-ops",
          serverId: null,
          hostLabel: "",
          linkId: null,
          projectName: "infra",
          workspaceId: null,
          payloadDigest: "abc",
          reason: "Allowed on staging",
          metadata: null,
          createdAt: NOW,
        },
      ],
    });
    rpcMocks.orderAction.mockResolvedValue({ order: { id: "wo_review000001" } });

    const screen = await openControlPlane();
    expect(screen.text()).toContain("Verify backup restore");
    expect(screen.text()).toContain("Rotate prod cert");
    expect(rpcMocks.orderGet).not.toHaveBeenCalled();

    // Expand details on the first order -> loads runs, receipts, verified evidence, and audit log
    await screen.pressButton("Order details");
    expect(rpcMocks.orderGet).toHaveBeenCalledWith({ orderId: "wo_review000001" });
    const expandedText = screen.text();
    expect(expandedText).toContain("wo_parent000000");
    expect(expandedText).toContain("Backup restored cleanly");
    expect(expandedText).toContain("restore.log");
    expect(expandedText).toContain("Runtime verified");
    expect(expandedText).toContain("Allowed on staging");

    // Accept action on awaiting_review order
    await screen.pressButton("Accept");
    expect(rpcMocks.orderAction).toHaveBeenCalledWith({
      action: "accept",
      orderId: "wo_review000001",
      by: "user",
    });

    // Unblock action on blocked order
    await screen.pressButton("Unblock");
    expect(rpcMocks.orderAction).toHaveBeenCalledWith({
      action: "unblock",
      orderId: "wo_blocked00002",
    });

    // Filter to Needs attention group -> shows only blocked order without issuing a separate counts query
    const callsBeforeFilter = rpcMocks.ordersList.mock.calls.length;
    await screen.pressButton("Needs attention 1");
    expect(screen.text()).toContain("Rotate prod cert");
    expect(screen.text()).not.toContain("Verify backup restore");
    const filterCalls = rpcMocks.ordersList.mock.calls.slice(callsBeforeFilter);
    expect(filterCalls).toHaveLength(1);
    expect(filterCalls[0]![0]).toMatchObject({
      statuses: ["waiting_approval", "waiting_gate", "failed", "blocked"],
      limit: 30,
      offset: 0,
    });
  });

  it("opens the requester bot's chat for fleet admin approvals across bots", async () => {
    rpcMocks.policyPending.mockResolvedValue({
      approvals: [
        {
          gate: {
            gateId: "pg_fleet0000001",
            orderId: "wo_fleet0000001",
            runId: null,
            kind: "policy_approval",
            question: "Approve cross-bot prod deploy",
            options: ["approve", "reject"],
            policySnapshot: null,
            status: "pending",
            interactionId: null,
            chatId: "chat-admin",
            resolution: null,
            createdAt: NOW,
            resolvedAt: null,
          },
          order: {
            id: "wo_fleet0000001",
            kind: "dispatch",
            goalId: null,
            parentOrderId: null,
            objective: "Fleet prod deploy",
            context: "",
            requester: { kind: "bot", botId: "bot-admin", agentId: "chat-admin" },
            targetKind: "remote_agent",
            targetBotId: "bot-ops",
            linkId: null,
            serverId: "prod-1",
            projectName: "shop",
            env: "prod",
            workspaceId: "ws-1",
            workspaceName: "release",
            purpose: "task",
            requestKeyHash: null,
            contentDigest: null,
            status: "waiting_approval",
            blockedReason: null,
            maxAttempts: 1,
            activeRunId: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            result: null,
            acceptance: null,
            legacySource: null,
            legacyId: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
        },
      ],
    });
    rpcMocks.hostsList.mockResolvedValue({ hosts: [], updatedAt: NOW });
    rpcMocks.ordersList.mockResolvedValue({
      orders: [],
      countsByGroup: { action: 0, active: 0, review: 0, finished: 0 },
    });

    const screen = await openControlPlane();
    await screen.pressButton("Original chat");
    // chat-admin 属于请求方 fleet admin Bot，而不是目标 Bot。
    expect(screen.onOpen).toHaveBeenCalledWith({ botId: "bot-admin", agentId: "chat-admin" });
  });

  it("passes search and group filters to the server and page through results with offset", async () => {
    rpcMocks.policyPending.mockResolvedValue({ approvals: [] });
    rpcMocks.hostsList.mockResolvedValue({ hosts: [], updatedAt: NOW });
    const makeOrder = (index: number) => ({
      id: `wo_page${String(index).padStart(6, "0")}`,
      kind: "orchestrated",
      goalId: null,
      parentOrderId: null,
      objective: index === 40 ? "Rotate prod cert" : `Paged order ${index}`,
      context: "",
      requester: { kind: "user" },
      targetKind: "local_bot",
      targetBotId: "bot-ops",
      linkId: null,
      serverId: null,
      projectName: "infra",
      env: "staging",
      workspaceId: null,
      workspaceName: "",
      purpose: "task",
      requestKeyHash: null,
      contentDigest: null,
      status: "running",
      blockedReason: null,
      maxAttempts: 3,
      activeRunId: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      result: null,
      acceptance: null,
      legacySource: null,
      legacyId: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const allOrders = Array.from({ length: 45 }, (_, index) => makeOrder(index));
    rpcMocks.ordersList.mockImplementation(
      async (input: { query?: string; limit?: number; offset?: number }) => {
        const needle = input?.query?.toLowerCase();
        const filtered = needle
          ? allOrders.filter((order) =>
              [order.id, order.objective, order.projectName, order.env, order.workspaceName]
                .join(" ")
                .toLowerCase()
                .includes(needle),
            )
          : allOrders;
        const offset = input?.offset ?? 0;
        const limit = input?.limit ?? 200;
        return {
          orders: filtered.slice(offset, offset + limit),
          countsByGroup: { action: 0, active: 45, review: 0, finished: 0 },
        };
      },
    );

    const screen = await openControlPlane();
    expect(screen.text()).toContain("Paged order 0");
    expect(screen.text()).not.toContain("Paged order 30");
    expect(rpcMocks.ordersList).toHaveBeenCalledWith({
      query: undefined,
      statuses: undefined,
      limit: 30,
      offset: 0,
    });

    // 第一页 30 条，点「显示更多」用 offset=30 加载下一页。
    await screen.pressButton("Show more");
    expect(rpcMocks.ordersList).toHaveBeenCalledWith({
      query: undefined,
      statuses: undefined,
      limit: 30,
      offset: 30,
    });
    expect(screen.text()).toContain("Paged order 30");
    expect(screen.text()).toContain("Paged order 44");
    expect(screen.text()).not.toContain("Show more");

    // 搜索词防抖后透传给服务端，页面回到第一页。
    const input = root!.root.findAll(
      (node) =>
        typeof node.props.onChangeText === "function" &&
        node.props.placeholder === "Find orders by objective, project, environment or ID",
    )[0]!;
    await act(async () => {
      input.props.onChangeText("Rotate");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    await flush();
    expect(rpcMocks.ordersList).toHaveBeenCalledWith({
      query: "Rotate",
      statuses: undefined,
      limit: 30,
      offset: 0,
    });
    expect(screen.text()).toContain("Rotate prod cert");
    expect(screen.text()).not.toContain("Paged order 0");
  });

  it("reports breaker reset failures with a dedicated message", async () => {
    rpcMocks.policyPending.mockResolvedValue({ approvals: [] });
    rpcMocks.hostsList.mockResolvedValue({
      hosts: [
        {
          serverId: "prod-1",
          hostLabel: "Prod EU",
          isSelf: false,
          status: "offline",
          latencyMs: null,
          providers: [],
          activeRemoteAgents: 0,
          consecutiveFailures: 3,
          nextScanAfter: "2026-11-18T08:05:00.000Z",
          lastError: null,
          lastSeenAt: null,
          updatedAt: NOW,
        },
      ],
      updatedAt: NOW,
    });
    rpcMocks.ordersList.mockResolvedValue({
      orders: [],
      countsByGroup: { action: 0, active: 0, review: 0, finished: 0 },
    });
    rpcMocks.hostResetBreaker.mockRejectedValueOnce(new Error("boom"));

    const screen = await openControlPlane();
    await screen.pressButton("Reset breaker");
    expect(screen.text()).toContain("Couldn't reset breaker: boom");
    expect(screen.text()).not.toContain("Couldn't load control plane: boom");
  });

  it("disables other reset buttons while a breaker reset is in flight", async () => {
    rpcMocks.policyPending.mockResolvedValue({ approvals: [] });
    const host = (serverId: string) => ({
      serverId,
      hostLabel: serverId,
      isSelf: false,
      status: "offline",
      latencyMs: null,
      providers: [],
      activeRemoteAgents: 0,
      consecutiveFailures: 3,
      nextScanAfter: null,
      lastError: null,
      lastSeenAt: null,
      updatedAt: NOW,
    });
    rpcMocks.hostsList.mockResolvedValue({
      hosts: [host("prod-1"), host("prod-2")],
      updatedAt: NOW,
    });
    rpcMocks.ordersList.mockResolvedValue({
      orders: [],
      countsByGroup: { action: 0, active: 0, review: 0, finished: 0 },
    });
    rpcMocks.hostResetBreaker.mockImplementation(() => new Promise(() => {}));

    const screen = await openControlPlane();
    await screen.pressButton("Reset breaker");
    const remaining = root!.root.findAll(
      (node) =>
        node.props.accessibilityLabel === "Reset breaker" &&
        typeof node.props.onPress === "function",
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.props.disabled).toBe(true);
    expect(screen.text()).toContain("Resetting…");
  });

  it("asks for confirmation before cancelling a work order", async () => {
    rpcMocks.policyPending.mockResolvedValue({ approvals: [] });
    rpcMocks.hostsList.mockResolvedValue({ hosts: [], updatedAt: NOW });
    rpcMocks.ordersList.mockResolvedValue({
      orders: [
        {
          id: "wo_cancel000001",
          kind: "orchestrated",
          goalId: null,
          parentOrderId: null,
          objective: "Long running migration",
          context: "",
          requester: { kind: "user" },
          targetKind: "local_bot",
          targetBotId: "bot-ops",
          linkId: null,
          serverId: null,
          projectName: "infra",
          env: "staging",
          workspaceId: null,
          workspaceName: "",
          purpose: "task",
          requestKeyHash: null,
          contentDigest: null,
          status: "running",
          blockedReason: null,
          maxAttempts: 3,
          activeRunId: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          result: null,
          acceptance: null,
          legacySource: null,
          legacyId: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      countsByGroup: { action: 0, active: 1, review: 0, finished: 0 },
    });
    rpcMocks.orderAction.mockResolvedValue({ order: { id: "wo_cancel000001" } });

    const screen = await openControlPlane();

    confirmMock.mockResolvedValueOnce(false);
    await screen.pressButton("Cancel");
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(confirmMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Cancel work order?", destructive: true }),
    );
    expect(rpcMocks.orderAction).not.toHaveBeenCalled();

    confirmMock.mockResolvedValueOnce(true);
    await screen.pressButton("Cancel");
    expect(confirmMock).toHaveBeenCalledTimes(2);
    expect(rpcMocks.orderAction).toHaveBeenCalledWith({
      action: "cancel",
      orderId: "wo_cancel000001",
    });
  });

  it("never renders Invalid Date when host nextScanAfter is malformed", async () => {
    rpcMocks.policyPending.mockResolvedValue({ approvals: [] });
    rpcMocks.hostsList.mockResolvedValue({
      hosts: [
        {
          serverId: "prod-bad-date",
          hostLabel: "Prod Bad Date",
          isSelf: false,
          status: "offline",
          latencyMs: null,
          providers: [],
          activeRemoteAgents: 0,
          consecutiveFailures: 3,
          nextScanAfter: "not-a-valid-date",
          lastError: null,
          lastSeenAt: null,
          updatedAt: NOW,
        },
      ],
      updatedAt: NOW,
    });
    rpcMocks.ordersList.mockResolvedValue({
      orders: [],
      countsByGroup: { action: 0, active: 0, review: 0, finished: 0 },
    });

    const screen = await openControlPlane();
    const rendered = screen.text();
    expect(rendered).not.toContain("Invalid Date");
    expect(rendered).toContain("3 consecutive failures");
  });
});
