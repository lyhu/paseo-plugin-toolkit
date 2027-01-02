import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PendingScreen } from "../../client/bots/PendingScreen";
import type { Bot } from "../../shared/bots/bot";
import type { PendingWork } from "../../server/bots/pending";

const loadPending = vi.hoisted(() => vi.fn());
// 每次列表刷新只使用 pendingListRpc。用户主动展开单项时才查询验收依据。
const loadTask = vi.hoisted(() => vi.fn());
vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => [{ serverId: "srv-2", status: "online" }],
  useRpc: ({ name }: { name: string }) => (name === "bots.tasks.get" ? loadTask : loadPending),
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
}));
vi.mock("../../client/ui/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/ui/native", () => ({
  CONTENT_MAX_WIDTH: 720,
  errorText: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  nativeTokens: () => ({ interactionHighlight: "highlight" }),
  useHover: () => ({ hovered: false, hoverProps: {} }),
}));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));
// 控制面策略门禁跳转只需验证切到了控制面页签，避免加载完整控制面数据。
vi.mock("../../client/bots/ControlPlaneView", () => ({ ControlPlaneView: "ControlPlaneView" }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const bot: Bot = { id: "bot-1", name: "Atlas", hostId: null, archived: false } as Bot;

const work: PendingWork = {
  generatedAt: "2026-11-18T08:00:00.000Z",
  coverage: { permissions: true, proposals: true, interactions: true, tasks: true, gates: true },
  remoteSkipped: 0,
  items: [
    {
      botId: "bot-1",
      agentId: "chat-1",
      kind: "permission",
      requestId: "perm-1",
      title: "Run the test suite",
      createdAt: null,
      status: null,
      detail: null,
    },
    {
      botId: "bot-1",
      agentId: "chat-2",
      kind: "proposal",
      requestId: "p-aaaaaaaaaa",
      title: "Weekly report skill",
      createdAt: "2026-11-18T07:40:00.000Z",
      status: null,
      detail: null,
    },
    {
      botId: "bot-1",
      agentId: "chat-worker",
      kind: "task",
      requestId: "t-failed000001",
      title: "Fix the build",
      createdAt: "2026-11-18T07:00:00.000Z",
      status: "failed",
      detail: null,
    },
    {
      botId: "bot-1",
      agentId: "chat-gate",
      kind: "gate",
      requestId: "g-aaaaaaaaaaaa",
      title: "Ship the release?",
      createdAt: "2026-11-18T07:30:00.000Z",
      status: "pending",
      detail: "Fix the build",
    },
  ],
};

/** Concatenated visible text, so a sentence split across children still matches. */
function flatten(node: unknown): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(flatten).join("");
  if (node && typeof node === "object" && "children" in node)
    return flatten((node as { children: unknown }).children);
  return "";
}

let root: ReactTestRenderer | undefined;
beforeEach(() => {
  loadPending.mockReset();
  loadTask.mockReset();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

async function render(next: PendingWork, props: Partial<Parameters<typeof PendingScreen>[0]> = {}) {
  loadPending.mockResolvedValue(next);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const onOpen = vi.fn();
  await act(async () => {
    root = create(
      <QueryClientProvider client={client}>
        <PendingScreen
          colors={{} as never}
          bots={[bot]}
          compact={false}
          bottomInset={0}
          onOpen={onOpen}
          {...props}
        />
      </QueryClientProvider>,
    );
  });
  // The first page arrives on a microtask; let the query publish it.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const text = () => flatten(root!.toJSON());
  const rows = () =>
    root!.root.findAll(
      (node) =>
        typeof node.props.accessibilityLabel === "string" &&
        typeof node.props.onPress === "function",
    );
  return { onOpen, client, text, rows };
}

describe("pending work list", () => {
  it("隐藏时停止读取，重新显示和重连各读一次，卸载后释放订阅", async () => {
    const screen = await render(work, { visible: false });
    expect(loadPending).not.toHaveBeenCalled();
    const update = async (visible: boolean) =>
      act(async () =>
        root!.update(
          <QueryClientProvider client={screen.client}>
            <PendingScreen
              colors={{} as never}
              bots={[bot]}
              compact={false}
              bottomInset={0}
              onOpen={screen.onOpen}
              visible={visible}
            />
          </QueryClientProvider>,
        ),
      );
    await update(true);
    expect(loadPending).toHaveBeenCalledTimes(1);
    const query = screen.client.getQueryCache().getAll()[0]!;
    expect(query.getObserversCount()).toBe(1);
    await update(false);
    await act(async () => screen.client.refetchQueries());
    expect(loadPending).toHaveBeenCalledTimes(1);
    await update(true);
    await act(async () => query.onOnline());
    expect(loadPending).toHaveBeenCalledTimes(3);
    await act(async () => root!.unmount());
    root = undefined;
    expect(query.getObserversCount()).toBe(0);
  });

  it("仅展开指定任务时查看依赖、产物和验收依据，不触发验收", async () => {
    const id = "t-aaaaaaaaaaaa";
    const screen = await render({
      ...work,
      work: {
        dispatchesOk: true,
        items: [
          {
            kind: "task",
            id,
            state: "completed",
            title: "Verify service",
            botId: bot.id,
            agentId: null,
            updatedAt: work.generatedAt,
            origin: null,
          },
        ],
      },
    });
    await act(async () =>
      root!.root.findAll((node) => node.props.accessibilityRole === "tab")[1]!.props.onPress(),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.text()).toContain("Awaiting acceptance");
    expect(loadTask).not.toHaveBeenCalled();
    loadTask.mockResolvedValue({
      task: {
        taskId: id,
        targetBotId: bot.id,
        dependsOn: ["t-000000000000"],
        attempts: [{}],
        acceptance: null,
        result: { files: ["checks.md"], evidence: ["test: passed token=private"] },
      },
      receipts: [],
    });
    await act(async () =>
      screen
        .rows()
        .find((node) => node.props.accessibilityLabel === "Task details")!
        .props.onPress(),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(loadTask).toHaveBeenCalledWith({ taskId: id });
    expect(screen.text()).toContain("t-000000000000");
    expect(screen.text()).toContain("checks.md");
    expect(screen.text()).toContain("test: passed");
    expect(screen.text()).not.toContain("private");
    expect(loadPending).toHaveBeenCalledTimes(2);
  });

  it("工作项分批展示，每页 30 条，查看更多不产生请求", async () => {
    const screen = await render({
      ...work,
      work: {
        dispatchesOk: true,
        items: Array.from({ length: 31 }, (_, n) => ({
          kind: "handoff",
          id: "chat" + n,
          botId: bot.id,
          agentId: "chat" + n,
          origin: null,
          title: "Work#" + n,
          state: "running",
          updatedAt: work.generatedAt,
        })),
      },
    });
    await act(async () =>
      root!.root.findAll((node) => node.props.accessibilityRole === "tab")[1]!.props.onPress(),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.text()).toContain("Work#29");
    expect(screen.text()).not.toContain("Work#30");
    await act(async () =>
      screen
        .rows()
        .find((node) => node.props.accessibilityLabel === "Show more")!
        .props.onPress(),
    );
    expect(screen.text()).toContain("Work#30");
    expect(loadPending).toHaveBeenCalledTimes(2);
    expect(loadTask).not.toHaveBeenCalled();
  });

  it("客户端未连接目标主机时不跳转，只提供项目记录，明确提示部分数据不可用", async () => {
    const onOpenProjects = vi.fn();
    const screen = await render(
      {
        ...work,
        work: {
          dispatchesOk: false,
          items: [
            {
              kind: "dispatch",
              id: "dsp_111",
              state: "needs_input",
              title: "Check host",
              botId: bot.id,
              agentId: null,
              updatedAt: work.generatedAt,
              origin: null,
              remote: {
                serverId: "missing",
                agentId: "worker",
                location: "shop@prod",
                requestId: "stale-approval",
                orphaned: true,
              },
            },
          ],
        },
      },
      { onOpenRemote: vi.fn(), onOpenProjects },
    );
    await act(async () =>
      root!.root.findAll((node) => node.props.accessibilityRole === "tab")[1]!.props.onPress(),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.text()).toContain("The list is incomplete");
    expect(screen.text()).not.toContain("Remote session");
    expect(screen.text()).not.toContain("stale-approval");
    expect(screen.text()).not.toContain("Awaiting approval");
    expect(screen.text()).toContain("This device is not connected to the target host.");
    expect(screen.text()).toContain("Report could not reach the original chat");
    await act(async () =>
      screen
        .rows()
        .find((node) => node.props.accessibilityLabel === "Bot projects")!
        .props.onPress(),
    );
    expect(onOpenProjects).toHaveBeenCalledWith(bot);
  });

  it("在工作项按节点及机器人筛选，发起对话和远端执行会话使用各自的 Host 坐标", async () => {
    const onOpenRemote = vi.fn();
    const screen = await render(
      {
        ...work,
        work: {
          dispatchesOk: true,
          items: [
            {
              kind: "dispatch",
              id: "dsp_111",
              state: "needs_input",
              title: "Build store",
              botId: bot.id,
              agentId: null,
              updatedAt: work.generatedAt,
              origin: { botId: bot.id, agentId: "lead-chat" },
              remote: {
                serverId: "srv-2",
                agentId: "worker",
                location: "store@prod · east",
                requestId: "p1",
                orphaned: false,
              },
            },
            {
              kind: "handoff",
              id: "handoff",
              agentId: "handoff",
              state: "running",
              title: "Check logs",
              botId: "ops",
              origin: null,
              updatedAt: work.generatedAt,
            },
          ],
        },
      },
      { compact: true, bots: [bot, { ...bot, id: "ops", name: "Operator" }], onOpenRemote },
    );
    expect(screen.text()).not.toContain("Build store");
    const tabs = () => root!.root.findAll((node) => node.props.accessibilityRole === "tab");
    await act(async () => tabs()[1]!.props.onPress());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(loadPending).toHaveBeenLastCalledWith({ includeWork: true });
    expect(screen.text()).toContain("Build store");
    expect(screen.text()).toContain("Check logs");
    expect(screen.text()).toContain("p1");
    expect(screen.text()).toContain("Awaiting approval");
    expect(screen.text()).toContain("Closed 0");
    expect(screen.text()).not.toContain("Ship the release?");
    const search = (query: string) =>
      act(async () => root!.root.findByType("TextInput" as never).props.onChangeText(query));
    await search("PROD east approval");
    expect(screen.text()).toContain("Build store");
    expect(screen.text()).not.toContain("Check logs");
    const click = async (label: string) => {
      const button = screen.rows().find((node) => node.props.accessibilityLabel === label);
      await act(async () => button!.props.onPress());
    };
    await click("Original chat");
    expect(screen.onOpen).toHaveBeenCalledWith({ botId: bot.id, agentId: "lead-chat" });
    await click("Remote session");
    expect(onOpenRemote).toHaveBeenCalledWith({ serverId: "srv-2", agentId: "worker" });
    await search("");
    await click("In progress 1");
    expect(screen.text()).toContain("Check logs");
    expect(screen.text()).not.toContain("Build store");
    await click("Closed 0");
    expect(screen.text()).toContain("No matches");
    await click("All 2");
    await act(async () =>
      root!.root.findByType("SettingsSelect" as never).props.onValueChange("ops"),
    );
    expect(screen.text()).not.toContain("Build store");
    await click("Worker chat");
    expect(screen.onOpen).toHaveBeenCalledWith({ botId: "ops", agentId: "handoff" });
    await act(async () => tabs()[0]!.props.onPress());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.text()).toContain("Ship the release?");
  });

  it("renders every server-aggregated kind and opens the chat recorded on the item", async () => {
    const screen = await render(work);
    expect(screen.text()).toContain("Run the test suite");
    expect(screen.text()).toContain("Weekly report skill");
    expect(screen.text()).toContain("Fix the build");
    expect(screen.text()).toContain("Ship the release?");
    expect(screen.text()).toContain("Tasks needing attention");
    expect(screen.text()).toContain("Decision gates");
    expect(screen.rows()).toHaveLength(4);
    await act(async () => {
      screen.rows()[0]!.props.onPress();
    });
    expect(screen.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "permission", agentId: "chat-1" }),
    );
  });

  it("opens a task in its worker chat and a gate in the chat recorded on the gate", async () => {
    const screen = await render(work);
    const taskRow = screen
      .rows()
      .find((node) => String(node.props.accessibilityLabel).startsWith("Fix the build,"));
    const gateRow = screen
      .rows()
      .find((node) => String(node.props.accessibilityLabel).startsWith("Ship the release?,"));
    expect(taskRow).toBeDefined();
    expect(gateRow).toBeDefined();
    await act(async () => {
      taskRow!.props.onPress();
    });
    expect(screen.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "task",
        botId: "bot-1",
        agentId: "chat-worker",
        status: "failed",
      }),
    );
    await act(async () => {
      gateRow!.props.onPress();
    });
    expect(screen.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "gate", botId: "bot-1", agentId: "chat-gate" }),
    );
  });

  it("控制面策略门禁的待办行点击切到控制面页签，而不是打开聊天", async () => {
    const screen = await render({
      ...work,
      items: [
        {
          botId: "bot-1",
          agentId: "chat-gate",
          kind: "gate",
          requestId: "pg_aaaaaaaaaaaa",
          title: "Ship the release?",
          createdAt: "2026-11-18T07:30:00.000Z",
          status: "pending",
          detail: "Fix the build · Approve in Control Plane",
          action: "control-plane",
        },
      ],
    });
    const gateRow = screen
      .rows()
      .find((node) => String(node.props.accessibilityLabel).startsWith("Ship the release?,"));
    expect(gateRow).toBeDefined();
    await act(async () => {
      gateRow!.props.onPress();
    });
    expect(screen.onOpen).not.toHaveBeenCalled();
    expect(root!.root.findAllByType("ControlPlaneView" as never)).toHaveLength(1);
  });

  it("says nothing needs the user when every source is complete and empty", async () => {
    const screen = await render({ ...work, items: [] });
    expect(screen.text()).toContain("Nothing needs you right now");
    expect(screen.text()).not.toContain("incomplete");
  });

  it("marks an unreadable source as incomplete instead of showing a shorter list silently", async () => {
    const screen = await render({ ...work, coverage: { ...work.coverage, proposals: false } });
    expect(screen.text()).toContain("These sources couldn");
    expect(screen.text()).toContain("Proposal");
    expect(screen.text()).toContain("The list is incomplete");
  });

  it("reports tasks as an incomplete source when that read failed", async () => {
    const screen = await render({
      ...work,
      items: [],
      coverage: { ...work.coverage, tasks: false, gates: false },
    });
    expect(screen.text()).toContain("Tasks needing attention");
    expect(screen.text()).toContain("Decision gates");
    expect(screen.text()).not.toContain("Nothing needs you right now");
  });

  it("tells the reader when bots on another host were left out", async () => {
    const screen = await render({ ...work, remoteSkipped: 2 });
    expect(screen.text()).toContain("2");
    expect(screen.text()).toContain("bots run on another host");
  });

  it("keeps the last good list visible when a refresh fails", async () => {
    const screen = await render(work);
    loadPending.mockRejectedValueOnce(new Error("host went away"));
    await act(async () => {
      await screen.client.refetchQueries().catch(() => {});
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.text()).toContain("Run the test suite");
    expect(screen.text()).toContain("host went away");
  });
});
