// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  renameMaxLength,
  isRenameDraftValid,
  renameValidationMessage,
} from "./navigation-action-runner";
import {
  NavigationActionMenu,
  navigationMarkKeys,
  type NavigationMenuTarget,
} from "./navigation-actions";
import {
  configureEntryMarks,
  getEntryMarkColor,
  resetEntryMarks,
  setEntryMark,
} from "../entry-color/store";
import {
  projectEntryMarkKeys,
  sessionEntryMarkKey,
  workspaceEntryMarkKey,
} from "../../shared/entry-marks/contracts";
import { resetLocalFileManagerCache } from "../platform/web/file-manager";
import {
  dismissSessionArchiveUndo,
  readSessionArchiveUndo,
  runSessionArchiveUndo,
} from "../session-title/archive-undo";

const api = vi.hoisted(() => ({
  getPaseoClient: vi.fn(),
  copyText: vi.fn(async (_text: string) => undefined),
  toast: { show: vi.fn(), error: vi.fn() },
}));

vi.mock("@getpaseo/plugin/client", () => ({
  getPaseoClient: api.getPaseoClient,
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: () => null,
  copyText: api.copyText,
  useToast: () => api.toast,
}));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    role,
  }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        role: role ?? accessibilityRole,
        disabled,
        "aria-label": accessibilityLabel,
        "aria-selected": accessibilityState?.selected || undefined,
        "aria-disabled": accessibilityState?.disabled || undefined,
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  const View = ({ children, role, accessibilityRole, accessibilityLabel }: any) =>
    React.createElement(
      "div",
      { role: role ?? accessibilityRole, "aria-label": accessibilityLabel },
      children,
    );
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const Modal = ({ visible, children }: any) =>
    visible ? React.createElement("div", { "data-modal": "true" }, children) : null;
  const TextInput = ({ value, onChangeText, accessibilityLabel, editable, onSubmitEditing }: any) =>
    React.createElement("input", {
      "aria-label": accessibilityLabel,
      disabled: editable === false,
      value: value ?? "",
      onChange: (event: any) => onChangeText?.(event.target.value),
      onKeyDown: (event: any) => {
        if (event.key === "Enter") onSubmitEditing?.();
      },
    });
  return {
    Pressable,
    ScrollView: View,
    View,
    Text,
    Modal,
    TextInput,
    useWindowDimensions: () => ({ width: 800, height: 600 }),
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
    accent: "#09f",
    statusDanger: "#f55",
  },
} as any;

afterEach(() => {
  document.body.innerHTML = "";
  for (const root of roots.splice(0)) act(() => root.unmount());
  api.getPaseoClient.mockReset();
  dismissSessionArchiveUndo();
  delete (globalThis as { paseoDesktop?: unknown }).paseoDesktop;
  resetLocalFileManagerCache();
  resetEntryMarks();
});

const roots: Array<{ unmount(): void }> = [];

/** 模拟 Paseo 桌面端桥接：本机 daemon 为 host-a。 */
function installDesktop(platform: string, serverId = "host-a") {
  const openTarget = vi.fn(async (_input: unknown) => undefined);
  (globalThis as { paseoDesktop?: unknown }).paseoDesktop = {
    platform,
    invoke: vi.fn(async (command: string) =>
      command === "desktop_daemon_status" ? { serverId, status: "running" } : null,
    ),
    editor: { openTarget },
  };
  return openTarget;
}

async function flushAsync() {
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });
}

function renderMenu(
  target: NavigationMenuTarget,
  editable = true,
  pinned = false,
  pinnedWorkspaces?: string[],
  configurationHost?: string,
  openSessionList?: (workspaceId: string) => void,
) {
  const preferences = {
    pinnedWorkspaces: pinnedWorkspaces ?? (pinned ? [JSON.stringify(["host-a", "ws-1"])] : []),
    focusTasks: [],
    tabs: [
      { id: "other", name: "Other", kind: "manual" },
      { id: "g", name: "旧分组", kind: "manual", projectIds: [] },
    ],
  } as any;
  const model = {
    editable,
    preferences,
    savePreferences: vi.fn(async () => undefined),
    refresh: vi.fn(async () => undefined),
  } as any;
  const client = {
    rpc: vi.fn(async (contract: { name: string }) => {
      if (contract.name === "session-title.rename") return { renamed: true };
      if (contract.name === "session-title.archive") return { archived: true };
      if (contract.name === "session-title.start") return { id: "job-1", phase: "queued" };
      return { deleted: true };
    }),
  } as any;
  const onClose = vi.fn();
  const setPinned = vi.fn();
  const onGroupDeleted = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <NavigationActionMenu
        target={target}
        theme={theme}
        model={model}
        client={client}
        configurationHost={configurationHost}
        openSessionList={openSessionList}
        onClose={onClose}
        setPinned={setPinned}
        onGroupDeleted={onGroupDeleted}
      />,
    );
  });
  const button = (label: string) =>
    container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  const click = async (label: string) => {
    const element = button(label);
    expect(element, `Expected button "${label}"`).not.toBeNull();
    await act(async () => {
      element!.click();
    });
  };
  const input = () => {
    const element = container.querySelector(
      'input[aria-label="项目名称"], input[aria-label="会话标题"], input[aria-label="分组名称"], input[aria-label="工作区名称"]',
    ) as HTMLInputElement | null;
    expect(element).not.toBeNull();
    return element;
  };
  const change = async (value: string) => {
    const element = input()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        element,
        value,
      );
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  return { container, button, click, change, model, client, onClose, onGroupDeleted, setPinned };
}

const projectTarget: NavigationMenuTarget = {
  kind: "project",
  coordinate: "[host:Host A].[project:旧项目名]",
  pinKey: JSON.stringify(["project", "linked", "repo-tom"]),
  name: "旧项目名",
  enabled: true,
  anchor: { x: 20, y: 30 },
};
const groupTarget: NavigationMenuTarget = {
  kind: "group",
  groupId: "g",
  name: "旧分组",
  enabled: true,
  anchor: { x: 20, y: 30 },
};
const workspaceTarget: NavigationMenuTarget = {
  kind: "workspace",
  coordinate: "[host:Host A].[project:旧项目名].[workspace:release]",
  hostId: "host-a",
  workspaceId: "ws-1",
  name: "release",
  enabled: true,
  anchor: { x: 20, y: 30 },
};
const sessionTarget: NavigationMenuTarget = {
  kind: "session",
  coordinate: "[host:Host A].[project:旧项目名].[workspace:release].[session-agent-id:agent-1]",
  hostId: "host-a",
  workspaceId: "ws-1",
  agentId: "agent-1",
  title: "旧标题",
  state: "running",
  enabled: true,
  busy: false,
  anchor: { x: 20, y: 30 },
};

describe("NavigationActionMenu", () => {
  it("renames a project in plugin preferences with a scope notice", async () => {
    const view = renderMenu(projectTarget);
    await view.click("重命名…");
    expect(view.container.textContent).toContain("仅影响当前插件视图，不影响 Paseo 原生项目。");
    await view.change(" 新项目名 ");
    expect(view.button("保存")?.disabled).toBe(false);
    await view.click("保存");
    expect(view.model.savePreferences).toHaveBeenCalledWith({
      projectNames: { [projectTarget.pinKey]: "新项目名" },
    });
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("在项目菜单中复制项目绝对路径，失败时保持菜单打开", async () => {
    api.copyText.mockClear();
    const view = renderMenu({
      ...projectTarget,
      path: "/repos/idol-bot",
      projectIds: ["p"],
    });
    const labels = [...view.container.querySelectorAll("button[role=menuitem]")].map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "置顶",
      "重命名…",
      "设置所属分组…",
      "复制路径",
      "复制坐标",
      "移除项目…",
    ]);
    await view.click("复制路径");
    expect(api.copyText).toHaveBeenCalledExactlyOnceWith("/repos/idol-bot");
    expect(view.onClose).toHaveBeenCalledTimes(1);

    api.copyText.mockRejectedValueOnce(new Error("denied"));
    const failedView = renderMenu({ ...projectTarget, path: "/repos/idol-bot" });
    await failedView.click("复制路径");
    expect(failedView.container.textContent).toContain("复制失败");
    expect(failedView.onClose).not.toHaveBeenCalled();
  });

  it("工作区菜单中作用于所属项目的分组操作写明「项目」，并单独成组", async () => {
    const moveUp = vi.fn();
    renderMenu({
      ...workspaceTarget,
      cwd: "/a/release",
      projectIds: ["p"],
      fromGroup: "g",
      groupItems: [{ label: "上移项目", icon: "ArrowUp", run: moveUp }],
    });
    const order = [...document.body.querySelectorAll('[role="menuitem"], [role="separator"]')].map(
      (node) => node.getAttribute("aria-label") ?? "---",
    );
    expect(order).toEqual([
      "置顶",
      "重命名…",
      "---",
      "设置项目所属分组…",
      "将项目移出当前分组",
      "上移项目",
      "---",
      "复制名称",
      "复制路径",
      "复制坐标",
      "---",
      "归档工作区…",
    ]);
  });

  it("分组菜单：新建组、编辑与排序组、删除组依次以分隔线隔开", () => {
    renderMenu({
      ...groupTarget,
      createItems: [{ label: "添加项目…", icon: "FolderPlus", run: vi.fn() }],
      groupItems: [
        { label: "排序组内项目…", icon: "ListOrdered", run: vi.fn() },
        { label: "排序分组…", icon: "ArrowUpDown", run: vi.fn() },
      ],
    });
    const order = [...document.body.querySelectorAll('[role="menuitem"], [role="separator"]')].map(
      (node) => node.getAttribute("aria-label") ?? "---",
    );
    expect(order).toEqual([
      "新建分组…",
      "添加项目…",
      "---",
      "重命名…",
      "排序组内项目…",
      "排序分组…",
      "---",
      "删除分组…",
    ]);
  });

  it("项目缺少路径时不显示复制路径菜单项", () => {
    const view = renderMenu(projectTarget);
    expect(view.button("复制路径")).toBeNull();
  });

  it("在项目菜单中同步修改手动分组归属", async () => {
    const view = renderMenu({ ...projectTarget, projectIds: ["p"], fromGroup: "g" });
    view.model.preferences.tabs[1].projectIds = ["p", "keep"];
    view.model.preferences.tabs[1].projectOrder = ["p", "keep"];
    await view.click("设置所属分组…");
    await view.click("Other");
    await view.click("旧分组");
    await view.click("保存");
    expect(view.model.savePreferences).toHaveBeenCalledWith({
      tabs: [
        expect.objectContaining({ id: "other", projectIds: ["p"] }),
        expect.objectContaining({ id: "g", projectIds: ["keep"], projectOrder: ["keep"] }),
      ],
    });
  });

  it("直接在菜单中创建空分组", async () => {
    const view = renderMenu({
      kind: "group-tools",
      name: "管理分组",
      enabled: true,
      anchor: { x: 0, y: 0 },
    });
    await view.click("新建分组…");
    await view.change("  新分组  ");
    await view.click("保存");
    expect(view.model.savePreferences).toHaveBeenCalledWith({
      tabs: [
        ...view.model.preferences.tabs,
        { id: expect.stringMatching(/^tab-/), kind: "manual", name: "新分组", projectIds: [] },
      ],
    });
  });

  it("配置 Host 只读时禁用项目分组菜单", () => {
    const view = renderMenu({ ...projectTarget, enabled: false, projectIds: ["p"] }, false);
    expect(view.button("重命名…")?.disabled).toBe(true);
    expect(view.button("设置所属分组…")?.disabled).toBe(true);
    expect(view.container.textContent).toContain("配置 Host 当前不可编辑");
  });

  it("renames a custom group and keeps its order", async () => {
    const view = renderMenu(groupTarget);
    await view.click("重命名…");
    await view.change(" 新分组 ");
    expect(view.button("保存")?.disabled).toBe(false);
    await view.click("保存");
    expect(view.model.savePreferences).toHaveBeenCalledWith({
      tabs: [
        { id: "other", name: "Other", kind: "manual" },
        { id: "g", name: "新分组", kind: "manual", projectIds: [] },
      ],
    });
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("confirms and deletes a custom group without touching projects", async () => {
    const view = renderMenu(groupTarget);
    await view.click("删除分组…");
    expect(view.container.textContent).toContain(
      "仅删除这个分组，不会删除项目、workspace 或会话。",
    );
    await view.click("删除分组");
    expect(view.model.savePreferences).toHaveBeenCalledWith({
      tabs: [{ id: "other", name: "Other", kind: "manual" }],
    });
    expect(view.onGroupDeleted).toHaveBeenCalledWith("g");
  });

  it("copies a workspace path from the menu and keeps the menu open on failure", async () => {
    api.copyText.mockClear();
    const view = renderMenu({ ...workspaceTarget, cwd: "/repo/release" });
    await view.click("复制路径");
    expect(api.copyText).toHaveBeenCalledWith("/repo/release");
    expect(view.onClose).toHaveBeenCalledTimes(1);

    api.copyText.mockRejectedValueOnce(new Error("denied"));
    const failedView = renderMenu({ ...workspaceTarget, cwd: "/repo/release" });
    await failedView.click("复制路径");
    expect(failedView.container.textContent).toContain("复制失败");
    expect(failedView.onClose).not.toHaveBeenCalled();
  });

  it("macOS 桌面端在工作区菜单的复制坐标后显示「在 Finder 中显示」并选中目录", async () => {
    const openTarget = installDesktop("darwin");
    const view = renderMenu({ ...workspaceTarget, cwd: "/repo/release", enabled: false });
    await flushAsync();
    const labels = [...view.container.querySelectorAll('[role="menuitem"]')].map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels.slice(labels.indexOf("复制坐标"), labels.indexOf("复制坐标") + 3)).toEqual([
      "复制坐标",
      "在 Finder 中显示",
      "归档工作区…",
    ]);
    expect(view.button("在 Finder 中显示")?.disabled).toBe(false);
    await view.click("在 Finder 中显示");
    expect(openTarget).toHaveBeenCalledExactlyOnceWith({
      editorId: "finder",
      workspacePath: "/repo/release",
      filePath: "/repo/release",
    });
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("打开文件管理器失败时保留菜单并显示原因", async () => {
    const openTarget = installDesktop("darwin");
    openTarget.mockRejectedValueOnce(new Error("Path does not exist: /repo/release"));
    const view = renderMenu({ ...workspaceTarget, cwd: "/repo/release" });
    await flushAsync();
    await view.click("在 Finder 中显示");
    expect(view.container.textContent).toContain("Path does not exist: /repo/release");
    expect(view.onClose).not.toHaveBeenCalled();
  });

  it("远程 Host、缺少路径或非桌面端时不显示文件管理器菜单项", async () => {
    installDesktop("darwin", "host-local");
    const remote = renderMenu({ ...workspaceTarget, cwd: "/repo/release" });
    await flushAsync();
    expect(remote.button("在 Finder 中显示")).toBeNull();

    resetLocalFileManagerCache();
    installDesktop("darwin");
    const noPath = renderMenu(workspaceTarget);
    await flushAsync();
    expect(noPath.button("在 Finder 中显示")).toBeNull();

    delete (globalThis as { paseoDesktop?: unknown }).paseoDesktop;
    resetLocalFileManagerCache();
    const web = renderMenu({ ...workspaceTarget, cwd: "/repo/release" });
    await flushAsync();
    expect(web.button("在 Finder 中显示")).toBeNull();
  });

  it("项目菜单按平台显示文件管理器，并只使用本机 Host 的项目路径", async () => {
    const openTarget = installDesktop("win32");
    const view = renderMenu({
      ...projectTarget,
      path: "/remote/idol-bot",
      hostPaths: [
        { hostId: "host-remote", path: "/remote/idol-bot" },
        { hostId: "host-a", path: "C:\\repos\\idol-bot" },
      ],
    });
    await flushAsync();
    const labels = [...view.container.querySelectorAll('[role="menuitem"]')].map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual(["置顶", "重命名…", "复制路径", "复制坐标", "在资源管理器中显示"]);
    await view.click("在资源管理器中显示");
    expect(openTarget).toHaveBeenCalledExactlyOnceWith({
      editorId: "explorer",
      workspacePath: "C:\\repos\\idol-bot",
      filePath: "C:\\repos\\idol-bot",
    });

    resetLocalFileManagerCache();
    installDesktop("linux");
    const linux = renderMenu({
      ...projectTarget,
      hostPaths: [{ hostId: "host-a", path: "/repos/idol-bot" }],
    });
    await flushAsync();
    expect(linux.button("在文件管理器中显示")).not.toBeNull();
  });

  it("Host 离线时仍可复制工作区名称", async () => {
    api.copyText.mockClear();
    const view = renderMenu({ ...workspaceTarget, name: "发布验证", enabled: false });
    expect(view.button("复制名称")?.disabled).toBe(false);
    await view.click("复制名称");
    expect(api.copyText).toHaveBeenCalledExactlyOnceWith("发布验证");
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("renames a workspace through its Host-scoped handle", async () => {
    const setTitle = vi.fn(async () => ({ title: "nightly" }));
    const ref = vi.fn(() => ({ setTitle, archive: vi.fn() }));
    api.getPaseoClient.mockReturnValue({ workspaces: { ref } });
    const view = renderMenu(workspaceTarget);

    await view.click("重命名…");
    await view.change("nightly");
    await view.click("保存");
    expect(api.getPaseoClient).toHaveBeenCalledWith("host-a");
    expect(ref).toHaveBeenCalledWith("ws-1");
    expect(setTitle).toHaveBeenCalledWith("nightly");
    expect(view.client.rpc).not.toHaveBeenCalled();
  });

  it.each([true, false])("toggles the workspace pin from the menu (pinned=%s)", async (pinned) => {
    const view = renderMenu(workspaceTarget, true, pinned);
    await view.click(pinned ? "取消置顶" : "置顶");
    expect(view.setPinned).toHaveBeenCalledWith(JSON.stringify(["host-a", "ws-1"]), !pinned);
    expect(view.onClose).toHaveBeenCalledOnce();
  });

  it("keeps the pin when workspace archival fails", async () => {
    const archive = vi.fn().mockRejectedValue(new Error("offline"));
    api.getPaseoClient.mockReturnValue({ workspaces: { ref: () => ({ archive }) } });
    const view = renderMenu(workspaceTarget, true, true);
    await view.click("归档工作区…");
    await view.click("归档工作区");
    expect(view.setPinned).not.toHaveBeenCalled();
    expect(view.onClose).not.toHaveBeenCalled();
  });

  it("配置只读时阻止归档已置顶的工作区", async () => {
    const view = renderMenu(workspaceTarget, false, true);
    await view.click("归档工作区…");
    expect(view.container.textContent).toContain("配置 Host 当前不可编辑");
    expect(view.button("归档工作区")?.disabled).toBe(true);
  });

  it("confirms and archives a workspace", async () => {
    const archive = vi.fn(async () => ({}));
    const ref = vi.fn(() => ({ setTitle: vi.fn(), archive }));
    api.getPaseoClient.mockReturnValue({ workspaces: { ref } });
    const view = renderMenu(workspaceTarget, true, true);
    await view.click("归档工作区…");
    expect(view.container.textContent).toContain("可在归档列表中恢复");
    await view.click("归档工作区");
    expect(archive).toHaveBeenCalledTimes(1);
    expect(view.setPinned).toHaveBeenCalledWith(JSON.stringify(["host-a", "ws-1"]), false);
    expect(view.model.refresh).toHaveBeenCalled();
  });

  it("renames a session through the title service", async () => {
    const view = renderMenu(sessionTarget);

    await view.click("重命名…");
    await view.change("新标题");
    await view.click("保存");
    expect(view.client.rpc.mock.calls[0]![0]).toMatchObject({ name: "session-title.rename" });
    expect(view.client.rpc.mock.calls[0]![1]).toEqual({
      agentId: "agent-1",
      workspaceId: "ws-1",
      previousTitle: "旧标题",
      title: "新标题",
    });
  });

  it("generates a session title through the title service", async () => {
    const view = renderMenu(sessionTarget);
    await view.click("生成标题");
    expect(view.client.rpc.mock.calls[0]![0]).toMatchObject({ name: "session-title.start" });
    expect(view.client.rpc.mock.calls[0]![1]).toEqual({
      agentId: "agent-1",
      workspaceId: "ws-1",
      expectedTitle: "旧标题",
    });
    expect(view.model.refresh).toHaveBeenCalled();
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the menu open when title generation fails", async () => {
    const view = renderMenu(sessionTarget);
    view.client.rpc.mockRejectedValueOnce(new Error("命名失败"));
    await view.click("生成标题");
    expect(view.container.textContent).toContain("命名失败");
    expect(view.onClose).not.toHaveBeenCalled();
  });

  it("archives a session directly without confirmation and offers undo", async () => {
    const view = renderMenu(sessionTarget);
    await view.click("归档会话");
    expect(view.client.rpc.mock.calls[0]![0]).toMatchObject({ name: "session-title.archive" });
    expect(view.client.rpc.mock.calls[0]![1]).toEqual({ agentId: "agent-1" });
    expect(view.container.textContent).not.toContain("归档会话？");
    expect(view.onClose).toHaveBeenCalledTimes(1);
    expect(view.model.refresh).toHaveBeenCalledTimes(1);
    expect(readSessionArchiveUndo().undo).toMatchObject({
      hostId: "host-a",
      workspaceId: "ws-1",
      agentId: "agent-1",
      title: "旧标题",
    });
  });

  it("归档会话后展示会话列表并可通过撤销恢复", async () => {
    const unarchive = vi.fn(async () => undefined);
    const refresh = vi.fn(async () => ({ agent: { archivedAt: null } }));
    api.getPaseoClient.mockReturnValue({ agents: { ref: () => ({ unarchive, refresh }) } });
    const openSessionList = vi.fn();
    const view = renderMenu(sessionTarget, true, false, undefined, undefined, openSessionList);
    await view.click("归档会话");
    expect(openSessionList).toHaveBeenCalledWith("ws-1");
    await expect(runSessionArchiveUndo((error) => String(error))).resolves.toBe(true);
    expect(unarchive).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    expect(view.model.refresh).toHaveBeenCalledTimes(2);
    expect(readSessionArchiveUndo().undo).toBeNull();
  });

  it("归档会话操作仍遵守执行中与离线限制", () => {
    const busy = renderMenu({ ...sessionTarget, busy: true });
    expect(busy.button("归档会话")?.disabled).toBe(true);

    const offline = renderMenu({ ...sessionTarget, enabled: false });
    expect(offline.button("归档会话")?.disabled).toBe(true);
  });

  it("confirms and permanently deletes a session through the title service", async () => {
    const view = renderMenu(sessionTarget);
    await view.click("删除会话…");
    expect(view.container.textContent).toContain("无法撤销");
    await view.click("确认永久删除");
    expect(view.client.rpc.mock.calls[0]![0]).toMatchObject({ name: "session-title.delete" });
    expect(view.client.rpc.mock.calls[0]![1]).toEqual({
      agentId: "agent-1",
      workspaceId: "ws-1",
      previousTitle: "旧标题",
      confirmed: true,
    });
  });

  it("copies the agentId from the session menu with a toast, even while busy", async () => {
    api.copyText.mockClear();
    api.toast.show.mockClear();
    const view = renderMenu({ ...sessionTarget, busy: true });
    const labels = [...view.container.querySelectorAll("button[role=menuitem]")].map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "生成标题",
      "重命名…",
      "复制坐标",
      "复制 Agent ID",
      "归档会话",
      "删除会话…",
    ]);
    expect(view.button("复制 Agent ID")?.disabled).toBe(false);
    await view.click("复制 Agent ID");
    expect(api.copyText).toHaveBeenCalledWith("agent-1");
    expect(api.toast.show).toHaveBeenCalledWith("已复制 Agent ID", { variant: "success" });
    expect(view.onClose).toHaveBeenCalledTimes(1);

    api.copyText.mockRejectedValueOnce(new Error("denied"));
    const failed = renderMenu(sessionTarget);
    await failed.click("复制 Agent ID");
    expect(failed.container.textContent).toContain("复制失败");
    expect(failed.onClose).not.toHaveBeenCalled();
  });

  it("工作区菜单顶部是新建项，并用分隔线与工作区操作隔开；失败时菜单保持打开", async () => {
    const createAgent = vi.fn();
    const createTerminal = vi.fn(async () => {
      throw new Error("offline");
    });
    const target: NavigationMenuTarget = {
      ...workspaceTarget,
      cwd: "/a/release",
      createItems: [
        { label: "新建 Agent 会话", icon: "MessageSquarePlus", run: createAgent },
        { label: "新建终端", icon: "SquareTerminal", run: createTerminal },
      ],
    };
    const view = renderMenu(target);
    const order = [...document.body.querySelectorAll('[role="menuitem"], [role="separator"]')].map(
      (node) => node.getAttribute("aria-label") ?? "---",
    );
    expect(order).toEqual([
      "新建 Agent 会话",
      "新建终端",
      "---",
      "置顶",
      "重命名…",
      "---",
      "复制名称",
      "复制路径",
      "复制坐标",
      "---",
      "归档工作区…",
    ]);
    await view.click("新建 Agent 会话");
    expect(createAgent).toHaveBeenCalledTimes(1);
    expect(view.onClose).toHaveBeenCalledTimes(1);
    const failed = renderMenu(target);
    await failed.click("新建终端");
    expect(failed.container.textContent).toContain("操作失败：offline");
    expect(failed.onClose).not.toHaveBeenCalled();
    const offline = renderMenu({ ...target, enabled: false });
    expect(offline.button("新建终端")?.disabled).toBe(true);
  });

  it("没有新建项时工作区菜单不在顶部画分隔线", () => {
    renderMenu(workspaceTarget);
    const first = document.body.querySelector('[role="menuitem"], [role="separator"]');
    expect(first?.getAttribute("aria-label")).toBe("置顶");
  });

  it("disables editing while a session is busy", () => {
    const view = renderMenu({ ...sessionTarget, busy: true });
    expect(view.button("重命名…")?.disabled).toBe(true);
    expect(view.button("生成标题")?.disabled).toBe(true);
    expect(view.button("归档会话")?.disabled).toBe(true);
    expect(view.button("删除会话…")?.disabled).toBe(true);
    expect(view.container.textContent).toContain("请等待会话执行完成后再操作");
  });

  it("清空项目名称或输入原名时移除全部别名下的自定义名称", async () => {
    const single = JSON.stringify(["project", "single", '["a","p"]']);
    const target: NavigationMenuTarget = {
      ...projectTarget,
      originalName: "tom-product",
      aliases: [projectTarget.pinKey, single],
    };
    for (const draft of ["", " tom-product "]) {
      const view = renderMenu(target);
      view.model.preferences.projectNames = { [single]: "旧项目名", other: "保留" };
      await view.click("重命名…");
      expect(view.container.textContent).toContain("留空可恢复原名");
      await view.change(draft);
      expect(view.button("保存")?.disabled).toBe(false);
      await view.click("保存");
      expect(view.model.savePreferences).toHaveBeenCalledWith({ projectNames: { other: "保留" } });
      document.body.innerHTML = "";
    }
  });

  it("配置只读时工作区菜单仍显示置顶项但不可用", () => {
    const view = renderMenu(workspaceTarget, false);
    expect(view.button("置顶")?.disabled).toBe(true);
    expect(renderMenu(workspaceTarget).button("置顶")?.disabled).toBe(false);
  });

  it("出错的会话仍可重命名、归档和删除", () => {
    const view = renderMenu({ ...sessionTarget, state: "error", busy: false });
    expect(view.button("重命名…")?.disabled).toBe(false);
    expect(view.button("归档会话")?.disabled).toBe(false);
    expect(view.button("删除会话…")?.disabled).toBe(false);
  });

  it("surfaces save errors and keeps the dialog open", async () => {
    const view = renderMenu(groupTarget);
    view.model.savePreferences.mockRejectedValueOnce(new Error("保存失败"));
    await view.click("重命名…");
    await view.change("新分组");
    await view.click("保存");
    expect(view.container.textContent).toContain("保存失败");
    expect(view.onClose).not.toHaveBeenCalled();
    expect(view.container.querySelector('input[aria-label="分组名称"]')).not.toBeNull();
  });

  it("archives non-configuration host sessions via native SDK without calling plugin RPC", async () => {
    const archive = vi.fn(async () => ({ archivedAt: "2026-12-22T00:00:00Z" }));
    const ref = vi.fn(() => ({ archive }));
    api.getPaseoClient.mockReturnValue({ agents: { ref } });
    const openSessionList = vi.fn();
    const view = renderMenu(
      { ...sessionTarget, hostId: "remote-b", agentId: "remote-agent" },
      true,
      false,
      [],
      "config-a",
      openSessionList,
    );
    expect(view.button("重命名…")?.disabled).toBe(true);
    expect(view.button("生成标题")?.disabled).toBe(true);
    expect(view.button("删除会话…")?.disabled).toBe(true);
    await view.click("归档会话");
    expect(api.getPaseoClient).toHaveBeenCalledWith("remote-b");
    expect(ref).toHaveBeenCalledWith("remote-agent");
    expect(archive).toHaveBeenCalledOnce();
    expect(view.client.rpc).not.toHaveBeenCalled();
    expect(readSessionArchiveUndo().undo).toMatchObject({
      hostId: "remote-b",
      workspaceId: "ws-1",
      agentId: "remote-agent",
    });
    expect(openSessionList).not.toHaveBeenCalled();
  });

  it("rejects empty group names when creating a group from a project menu", async () => {
    const view = renderMenu(
      {
        kind: "project",
        coordinate: "[host:Host A].[project:tom-product]",
        pinKey: '["project","single","[\\"a\\",\\"p\\"]"]',
        name: "tom-product",
        projectIds: ['["a","p"]'],
        enabled: true,
        anchor: { x: 20, y: 20 },
      },
      true,
      false,
      [],
      "a",
    );
    view.model.preferences.tabs = [];
    await view.click("设置所属分组…");
    await view.click("新建分组…");
    expect(view.button("保存")?.disabled).toBe(true);
    const inputEl = view.container.querySelector('input[aria-label="分组名称"]')!;
    await act(async () => {
      inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(view.container.textContent).toContain("请输入分组名称");
    expect(view.model.savePreferences).not.toHaveBeenCalled();
    expect(view.onClose).not.toHaveBeenCalled();
  });

  it("真正从 Paseo 移除项目，并在成功后取消其工作区置顶", async () => {
    const wsKey = JSON.stringify(["a", "w1"]);
    const otherKey = JSON.stringify(["b", "w2"]);
    const removeProject = vi.fn(async () => ({ status: "removed", removedWorkspaceIds: ["w1"] }));
    api.getPaseoClient.mockReturnValue({ projects: { remove: removeProject } });
    const view = renderMenu(
      {
        kind: "project",
        coordinate: "[host:Host A].[project:tom-product]",
        pinKey: '["project","single","[\\"a\\",\\"p\\"]"]',
        aliases: ['["project","single","[\\"a\\",\\"p\\"]"]'],
        workspaceKeys: [wsKey],
        name: "tom-product",
        projectIds: ['["a","p"]'],
        enabled: true,
        anchor: { x: 20, y: 20 },
      },
      true,
      false,
      [wsKey, otherKey],
      "a",
    );
    await view.click("移除项目…");
    await view.click("移除项目");
    expect(api.getPaseoClient).toHaveBeenCalledWith("a");
    expect(removeProject).toHaveBeenCalledWith("p", undefined);
    expect(view.model.savePreferences).toHaveBeenCalledWith({
      pinnedWorkspaces: [otherKey],
    });
    expect(view.model.savePreferences).not.toHaveBeenCalledWith(
      expect.objectContaining({ hiddenProjects: expect.anything() }),
    );
  });

  it("原生移除被工作区警告阻塞时，需二次确认强制移除", async () => {
    const removeProject = vi
      .fn()
      .mockResolvedValueOnce({
        status: "blocked",
        blocked: [{ warnings: [{ message: "工作区有未提交更改" }] }],
      })
      .mockResolvedValueOnce({ status: "removed", removedWorkspaceIds: ["w1"] });
    api.getPaseoClient.mockReturnValue({ projects: { remove: removeProject } });
    const view = renderMenu(
      {
        kind: "project",
        coordinate: "[host:Host A].[project:tom-product]",
        pinKey: '["project","single","[\\"a\\",\\"p\\"]"]',
        name: "tom-product",
        projectIds: ['["a","p"]'],
        enabled: true,
        anchor: { x: 20, y: 20 },
      },
      true,
      false,
      [],
      "a",
    );
    await view.click("移除项目…");
    await view.click("移除项目");
    expect(removeProject).toHaveBeenCalledTimes(1);
    expect(removeProject).toHaveBeenCalledWith("p", undefined);
    expect(view.container.textContent).toContain("工作区有未提交更改");
    expect(view.button("强制移除")).not.toBeNull();
    await view.click("强制移除");
    expect(removeProject).toHaveBeenLastCalledWith("p", { force: true });
    expect(view.onClose).toHaveBeenCalled();
  });

  it("多 Host 部分移除后，强制移除只针对未完成的 Host，全部完成后才取消置顶", async () => {
    const wsKey = JSON.stringify(["a", "w1"]);
    const removeA = vi.fn(async () => ({ status: "removed", removedWorkspaceIds: ["w1"] }));
    const removeB = vi
      .fn()
      .mockResolvedValueOnce({
        status: "blocked",
        blocked: [{ warnings: [{ message: "工作区有未提交更改" }] }],
      })
      .mockResolvedValueOnce({ status: "removed", removedWorkspaceIds: ["w2"] });
    api.getPaseoClient.mockImplementation((id: string) => ({
      projects: { remove: id === "a" ? removeA : removeB },
    }));
    const view = renderMenu(
      {
        kind: "project",
        coordinate: "[host:Host A].[project:tom-product]",
        pinKey: '["project","single","[\\"a\\",\\"p\\"]"]',
        workspaceKeys: [wsKey],
        name: "tom-product",
        projectIds: ['["a","p"]', '["b","q"]'],
        enabled: true,
        anchor: { x: 20, y: 20 },
      },
      true,
      false,
      [wsKey],
      "a",
    );
    await view.click("移除项目…");
    await view.click("移除项目");
    expect(removeA).toHaveBeenCalledTimes(1);
    expect(removeB).toHaveBeenCalledWith("q", undefined);
    expect(view.container.textContent).toContain("已从 1 台 Host 移除");
    expect(view.container.textContent).toContain("工作区有未提交更改");
    // 部分完成时项目仍在 Host B 上，暂不取消置顶。
    expect(view.model.savePreferences).not.toHaveBeenCalled();
    await view.click("强制移除");
    expect(removeA).toHaveBeenCalledTimes(1);
    expect(removeB).toHaveBeenLastCalledWith("q", { force: true });
    expect(view.model.savePreferences).toHaveBeenCalledWith({ pinnedWorkspaces: [] });
    expect(view.onClose).toHaveBeenCalled();
  });

  it("多 Host 移除中一台出错时，重试只针对出错的 Host", async () => {
    const removeA = vi.fn(async () => ({ status: "removed", removedWorkspaceIds: [] }));
    const removeB = vi
      .fn()
      .mockRejectedValueOnce(new Error("连接已断开"))
      .mockResolvedValueOnce({ status: "removed", removedWorkspaceIds: [] });
    api.getPaseoClient.mockImplementation((id: string) => ({
      projects: { remove: id === "a" ? removeA : removeB },
    }));
    const view = renderMenu(
      {
        kind: "project",
        coordinate: "[host:Host A].[project:tom-product]",
        pinKey: '["project","single","[\\"a\\",\\"p\\"]"]',
        name: "tom-product",
        projectIds: ['["a","p"]', '["b","q"]'],
        enabled: true,
        anchor: { x: 20, y: 20 },
      },
      true,
      false,
      [],
      "a",
    );
    await view.click("移除项目…");
    await view.click("移除项目");
    expect(view.container.textContent).toContain("连接已断开");
    expect(view.button("强制移除")).toBeNull();
    await view.click("移除项目");
    expect(removeA).toHaveBeenCalledTimes(1);
    expect(removeB).toHaveBeenCalledTimes(2);
    expect(removeB).toHaveBeenLastCalledWith("q", undefined);
    expect(view.onClose).toHaveBeenCalled();
  });

  it("项目菜单底部显示颜色标记色板，点击颜色写入项目键并在选择后关闭菜单", async () => {
    configureEntryMarks(undefined);
    const aliases = ['["project","single","repo-tom"]'];
    const view = renderMenu({ ...projectTarget, aliases });
    expect(view.container.textContent).toContain("颜色标记");
    expect(view.button("标记为蓝色")).not.toBeNull();
    expect(view.button("清除颜色标记")).not.toBeNull();
    await view.click("标记为蓝色");
    expect(getEntryMarkColor(projectEntryMarkKeys(projectTarget.pinKey, aliases))).toBe("blue");
    expect(view.onClose).toHaveBeenCalledTimes(1);
    await view.click("清除颜色标记");
    expect(getEntryMarkColor(projectEntryMarkKeys(projectTarget.pinKey, aliases))).toBeUndefined();
  });

  it("工作区菜单显示颜色标记色板，点击颜色按工作区键写入", async () => {
    configureEntryMarks(undefined);
    const view = renderMenu(workspaceTarget);
    await view.click("标记为绿色");
    expect(getEntryMarkColor([workspaceEntryMarkKey("host-a", "ws-1")])).toBe("green");
  });

  it("会话菜单显示颜色标记色板，点击颜色按会话键写入", async () => {
    configureEntryMarks(undefined);
    const view = renderMenu(sessionTarget);
    await view.click("标记为橙色");
    expect(getEntryMarkColor([sessionEntryMarkKey("host-a", "agent-1")])).toBe("orange");
  });

  it("分组等其他菜单不显示颜色标记色板", () => {
    configureEntryMarks(undefined);
    const view = renderMenu(groupTarget);
    expect(view.button("标记为蓝色")).toBeNull();
    expect(view.container.textContent).not.toContain("颜色标记");
  });

  it("打开菜单时色板反映已保存颜色，并在其他视图修改后同步选中态", async () => {
    configureEntryMarks(undefined);
    const key = [workspaceEntryMarkKey("host-a", "ws-1")];
    await setEntryMark(key, "green");
    const view = renderMenu(workspaceTarget);
    expect(view.button("标记为绿色")?.getAttribute("aria-selected")).toBe("true");
    expect(view.button("标记为蓝色")?.getAttribute("aria-selected")).toBeNull();

    await act(async () => {
      await setEntryMark(key, "coral");
    });
    expect(view.button("标记为珊瑚红")?.getAttribute("aria-selected")).toBe("true");
    expect(view.button("标记为绿色")?.getAttribute("aria-selected")).toBeNull();
  });
});

describe("navigationMarkKeys", () => {
  it("按目标类型计算标记键：项目含历史别名，工作区与会话为单个键，其他为空", () => {
    expect(navigationMarkKeys(null)).toEqual([]);
    expect(navigationMarkKeys(workspaceTarget)).toEqual([workspaceEntryMarkKey("host-a", "ws-1")]);
    expect(navigationMarkKeys(sessionTarget)).toEqual([sessionEntryMarkKey("host-a", "agent-1")]);
    expect(navigationMarkKeys(groupTarget)).toEqual([]);
    expect(
      navigationMarkKeys({
        kind: "group-tools",
        name: "管理分组",
        enabled: true,
        anchor: { x: 0, y: 0 },
      }),
    ).toEqual([]);

    const single = '["project","single","old"]';
    const aliased: NavigationMenuTarget = {
      ...projectTarget,
      originalName: "repo-tom",
      aliases: [projectTarget.pinKey, single],
    };
    expect(navigationMarkKeys(aliased)).toEqual(
      projectEntryMarkKeys(aliased.pinKey, aliased.aliases),
    );
    expect(navigationMarkKeys(projectTarget)).toEqual(projectEntryMarkKeys(projectTarget.pinKey));
  });
});

it("会话标题与提交校验共用 UTF-16 上限", () => {
  const target = { kind: "session" } as NavigationMenuTarget;
  expect(renameMaxLength(target, "rename")).toBe(200);
  for (const length of [199, 200, 201]) {
    const value = "a".repeat(length - 2) + "🙂";
    expect(isRenameDraftValid(target, "rename", value)).toBe(length <= 200);
    expect(renameValidationMessage(target, "rename", value) === "").toBe(length <= 200);
  }
});

it("粘贴超长标题保留原文并显示限制，修正后允许提交", async () => {
  const view = renderMenu(sessionTarget);
  await view.click("重命名…");
  const title = "a".repeat(199) + "🙂";
  await view.change(title);
  expect(view.container.querySelector("input")?.value).toBe(title);
  expect(view.container.textContent).toContain("200");
  expect(view.button("保存")?.disabled).toBe(true);
  await view.change(title.slice(1));
  await view.click("保存");
  expect(view.client.rpc.mock.calls[0]![1].title).toBe(title.slice(1));
});
