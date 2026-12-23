// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ArchivedSection, groupArchived, readArchivedSessions } from "./archived";

const mocks = vi.hoisted(() => ({
  copyText: vi.fn(async (_text: string) => undefined),
  toast: { show: vi.fn(), error: vi.fn() },
  reload: vi.fn(async (_hostId: string, _id: string) => null),
  list: vi.fn(),
}));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    Icon: () => null,
    copyText: mocks.copyText,
    useToast: () => mocks.toast,
    ProviderIcon: ({ provider }: any) =>
      React.createElement("i", { "data-provider-icon": provider }),
  };
});
vi.mock("@getpaseo/plugin/client", () => ({
  getPaseoClient: (hostId: string) => ({
    agents: {
      list: (options: unknown) => mocks.list(hostId, options),
      ref: (id: string) => ({ reload: () => mocks.reload(hostId, id) }),
    },
  }),
}));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityState,
  }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        disabled,
        "aria-label": accessibilityLabel,
        "aria-expanded": accessibilityState?.expanded,
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  const View = ({ children, testID }: any) =>
    React.createElement("div", { "data-testid": testID }, children);
  const ScrollView = ({ children }: any) => React.createElement("div", null, children);
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const Modal = ({ visible, children }: any) =>
    visible ? React.createElement("div", { "data-modal": "true" }, children) : null;
  return {
    Platform: { OS: "web" },
    Pressable,
    View,
    ScrollView,
    Text,
    Modal,
    useWindowDimensions: () => ({ width: 1280, height: 800 }),
  };
});

const theme = {
  colors: {
    surface0: "#000",
    surface1: "#111",
    surface2: "#222",
    foreground: "#fff",
    foregroundMuted: "#999",
    border: "#333",
  },
} as any;

const agent = (id: string, title: string, extra: object = {}) => ({
  id,
  title,
  workspaceId: "w1",
  provider: "claude",
  archivedAt: `2026-01-0${id.length > 1 ? 1 : Number(id)}T00:00:00Z`,
  ...extra,
});

const workspace = { serverId: "a", id: "w1", projectId: "p", name: "main" } as any;

async function renderSection(searchText?: string) {
  const client = { rpc: vi.fn(async () => ({ deleted: true })) } as any;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = async (text?: string) =>
    act(async () =>
      root.render(
        <ArchivedSection
          theme={theme}
          client={client}
          hostIds={["a"]}
          hostName={() => "Host A"}
          lookup={(hostId, id) => (hostId === "a" && id === "w1" ? workspace : undefined)}
          projectName={() => "tom-product"}
          searchText={text}
        />,
      ),
    );
  await render(searchText);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  const button = (label: string) =>
    container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  const click = async (label: string) => {
    const target = button(label);
    expect(target, `Expected button "${label}"`).not.toBeNull();
    await act(async () => {
      target!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const dispose = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return { container, client, button, click, render, dispose };
}

describe("已归档区域", () => {
  it("只读取已归档的普通会话，并按项目 → 工作区分组", async () => {
    mocks.list.mockReset();
    mocks.list
      .mockResolvedValueOnce({
        entries: [
          { agent: agent("1", "旧任务") },
          { agent: agent("2", "进行中", { archivedAt: null }) },
          { agent: agent("3", "内部", { internal: true }) },
        ],
        pageInfo: { nextCursor: "c1" },
      })
      .mockResolvedValueOnce({
        entries: [{ agent: agent("4", "孤儿", { workspaceId: "gone", cwd: "/x/legacy" }) }],
        pageInfo: { nextCursor: null },
      });
    const sessions = await readArchivedSessions("a");
    expect(sessions.map((s) => s.title)).toEqual(["孤儿", "旧任务"]);
    expect(mocks.list.mock.calls[0]![1]).toMatchObject({
      filter: { includeArchived: true, includeInternal: false },
    });
    expect(mocks.list.mock.calls[1]![1]).toMatchObject({ page: { cursor: "c1" } });
    const groups = groupArchived(
      sessions,
      (_h, id) => (id === "w1" ? workspace : undefined),
      () => "tom-product",
    );
    expect(groups.map((g) => [g.label, g.workspaces.map((w) => w.label)])).toEqual([
      ["其他", ["legacy"]],
      ["tom-product", ["main"]],
    ]);
  });

  it("默认折叠；展开后列出会话，超过 5 条可显示更多", async () => {
    mocks.list.mockReset();
    mocks.list.mockResolvedValue({
      entries: Array.from({ length: 7 }, (_, i) => ({
        agent: agent(String(i + 1), `会话${i + 1}`),
      })),
      pageInfo: { nextCursor: null },
    });
    const { container, button, click, dispose } = await renderSection();
    expect(button("已归档")?.getAttribute("aria-expanded")).toBe("false");
    expect(mocks.list).not.toHaveBeenCalled();
    await click("已归档");
    expect(container.textContent).toContain("tom-product");
    expect(container.textContent).toContain("main");
    expect(container.querySelectorAll('[data-provider-icon="claude"]')).toHaveLength(5);
    await click("显示更多（2）");
    expect(container.querySelectorAll('[data-provider-icon="claude"]')).toHaveLength(7);
    expect(button("已归档（7）")).not.toBeNull();
    await dispose();
  });

  it("快捷菜单提供恢复、复制 agentId、复制坐标与二次确认的永久删除", async () => {
    mocks.list.mockReset();
    mocks.list.mockResolvedValue({
      entries: [{ agent: agent("1", "旧任务") }, { agent: agent("2", "另一个") }],
      pageInfo: { nextCursor: null },
    });
    mocks.copyText.mockClear();
    mocks.reload.mockClear();
    mocks.toast.show.mockClear();
    const { container, client, button, click, dispose } = await renderSection();
    await click("已归档");
    // 复制 agentId 只在快捷菜单中提供。
    expect(button("复制 agentId")).toBeNull();
    await click("更多：旧任务");
    await click("复制 agentId");
    expect(mocks.copyText).toHaveBeenCalledWith("1");
    expect(mocks.toast.show).toHaveBeenCalledWith("已复制 agentId", { variant: "success" });

    await click("更多：旧任务");
    await click("复制坐标");
    expect(mocks.copyText).toHaveBeenLastCalledWith(
      "[host：Host A ]. [project：tom-product ]. [workspace：main ]. [session：旧任务 ]",
    );

    await click("更多：旧任务");
    await click("恢复会话");
    expect(mocks.reload).toHaveBeenCalledWith("a", "1");
    expect(container.textContent).not.toContain("旧任务");

    await click("更多：另一个");
    await click("永久删除");
    expect(client.rpc).not.toHaveBeenCalled();
    await click("确认永久删除");
    expect(client.rpc.mock.calls[0]![1]).toEqual({
      agentId: "2",
      workspaceId: "w1",
      previousTitle: "另一个",
      confirmed: true,
    });
    expect(container.textContent).toContain("没有已归档的会话");
    await dispose();
  });

  it("「搜索包含已归档」时自动展开并只显示标题匹配的会话", async () => {
    mocks.list.mockReset();
    mocks.list.mockResolvedValue({
      entries: [{ agent: agent("1", "部署脚本") }, { agent: agent("2", "接口文档") }],
      pageInfo: { nextCursor: null },
    });
    const { container, render, dispose } = await renderSection("部署");
    expect(container.textContent).toContain("部署脚本");
    expect(container.textContent).not.toContain("接口文档");
    await render("不存在");
    expect(container.querySelector('[data-testid="nav-archived"]')).toBeNull();
    await dispose();
  });
});
