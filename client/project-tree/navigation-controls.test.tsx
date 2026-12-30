// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { NavigationControls, type NavigationControlsProps } from "./navigation-controls";
import { navigationPalette, interactionStyle } from "../ui/sidebar/style";
import { clearFilters } from "./navigation-search";
import { defaultNavigationOptions } from "./navigation-sort";

vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: () => null,
  Shortcut: () => null,
  ProviderIcon: () => null,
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
        "aria-checked": accessibilityState?.checked,
        "aria-selected": accessibilityState?.selected,
        "aria-expanded": accessibilityState?.expanded,
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  const View = ({ children }: any) => React.createElement("div", null, children);
  const ScrollView = ({ children }: any) => React.createElement("div", null, children);
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const Modal = ({ visible, children }: any) =>
    visible ? React.createElement("div", { "data-modal": "true" }, children) : null;
  const TextInput = React.forwardRef(({ value, onChangeText, accessibilityLabel }: any, ref: any) =>
    React.createElement("input", {
      ref,
      "aria-label": accessibilityLabel,
      value: value ?? "",
      onChange: (e: any) => onChangeText?.(e.target.value),
    }),
  );
  return {
    Platform: { OS: "web" },
    Pressable,
    View,
    ScrollView,
    Text,
    TextInput,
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
    accent: "#09f",
  },
} as any;

async function renderControls(overrides: Partial<NavigationControlsProps> = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const props: NavigationControlsProps = {
    theme,
    totalProjects: 7,
    syncing: false,
    filters: clearFilters(),
    options: defaultNavigationOptions(),
    counts: { permission: 1, running: 3, error: 1, starting: 0, finished: 0, idle: 2 },
    hosts: [{ id: "a", label: "170", online: true }],
    groups: [{ id: "core", label: "核心" }],
    providers: ["claude", "codex"],
    hasActiveTarget: true,
    allCollapsed: false,
    liveStripVisible: false,
    liveStripCount: 2,
    onToggleLiveStrip: vi.fn(),
    onResetAll: vi.fn(),
    onManageGroups: vi.fn(),
    onLocateActive: vi.fn(),
    onChangeFilters: vi.fn(),
    onClearFiltersKeepMode: vi.fn(),
    onChangeOptions: vi.fn(),
    onToggleAll: vi.fn(),
    ...overrides,
  };
  const render = async (next: Partial<NavigationControlsProps> = {}) => {
    Object.assign(props, next);
    await act(async () => root.render(<NavigationControls {...props} />));
  };
  await render();
  const button = (label: string) =>
    container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  const click = async (label: string) => {
    const target = button(label);
    expect(target, `Expected button "${label}"`).not.toBeNull();
    await act(async () => target!.click());
  };
  const dispose = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return { container, props, render, button, click, dispose };
}

describe("NavigationControls", () => {
  it("搜索栏右侧提供全部折叠、筛选与排序三个按钮，下方常驻四种浏览方式页签，不再显示状态快捷筛选", async () => {
    const { container, props, render, button, click, dispose } = await renderControls();
    expect(button("全部折叠")).not.toBeNull();
    expect(button("筛选")).not.toBeNull();
    expect(button("排序与视图")).not.toBeNull();
    for (const label of ["项目", "Host", "名称", "分组"]) expect(button(label)).not.toBeNull();
    expect(button("项目")!.getAttribute("aria-selected")).toBe("true");
    expect(button("运行中 3")).toBeNull();
    await click("全部折叠");
    expect(props.onToggleAll).toHaveBeenCalledTimes(1);
    await render({ allCollapsed: true, syncing: true });
    expect(button("全部展开")).not.toBeNull();
    expect(container.textContent).toContain("已发现 7 项目 · 同步中");
    await dispose();
  });

  it("顶部栏的实时状态开关明确反映显示状态并触发切换", async () => {
    const { props, render, button, click, dispose } = await renderControls();
    expect(button("显示实时状态")?.getAttribute("aria-expanded")).toBe("false");
    await click("显示实时状态");
    expect(props.onToggleLiveStrip).toHaveBeenCalledTimes(1);
    await render({ liveStripVisible: true });
    expect(button("隐藏实时状态")?.getAttribute("aria-expanded")).toBe("true");
    await click("隐藏实时状态");
    expect(props.onToggleLiveStrip).toHaveBeenCalledTimes(2);
    await dispose();
  });

  it("顶部栏在现有图标旁提供可切换的未读筛选，并反映开启状态", async () => {
    const { container, props, render, button, click, dispose } = await renderControls();
    const unread = button("仅显示未读会话");
    expect(unread).not.toBeNull();
    expect(button("显示实时状态")?.previousElementSibling).toBe(unread);
    expect(button("管理分组")?.previousElementSibling).toBe(button("显示实时状态"));
    expect(button("定位当前")?.previousElementSibling).toBe(button("管理分组"));

    await click("仅显示未读会话");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ unreadOnly: true }),
    );

    await render({ filters: { ...clearFilters(), unreadOnly: true } });
    expect(button("显示全部会话")?.getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("仅未读");
    await click("显示全部会话");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ unreadOnly: false }),
    );

    await click("筛选");
    await click("清除筛选");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ unreadOnly: false }),
    );
    await dispose();
  });

  it("筛选菜单按状态、Provider、Host、分组、在线多选，并可清除筛选", async () => {
    const { container, props, render, button, click, dispose } = await renderControls();
    await click("筛选");
    const modal = container.querySelector("[data-modal]")!;
    expect(modal.textContent).toMatch(/状态[\s\S]*Provider[\s\S]*Host[\s\S]*分组[\s\S]*在线/);
    await click("运行中");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ states: ["running"] }),
    );
    await render({ filters: { ...clearFilters(), states: ["running"] } });
    expect(button("运行中")?.getAttribute("aria-checked")).toBe("true");
    await click("待确认");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ states: ["running", "permission"] }),
    );
    await click("Codex");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ providers: ["codex"] }),
    );
    await click("清除筛选");
    expect(props.onChangeFilters).toHaveBeenLastCalledWith(
      expect.objectContaining({ states: [], providers: [], hosts: [] }),
    );
    // 已选条件摘要与清除入口。
    expect(container.textContent).toContain("运行中");
    await click("关闭菜单");
    expect(container.querySelector("[data-modal]")).toBeNull();
    await click("清除");
    expect(props.onClearFiltersKeepMode).toHaveBeenCalled();
    await dispose();
  });

  it("浏览方式页签切换视图，选中页签再次点按不触发", async () => {
    const { props, click, button, dispose } = await renderControls();
    await click("项目");
    expect(props.onChangeOptions).not.toHaveBeenCalled();
    await click("分组");
    expect(props.onChangeOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "group" }),
    );
    // 排序菜单里不再重复浏览方式
    await click("排序与视图");
    expect(button("浏览方式")).toBeNull();
    expect(document.body.textContent).not.toContain("浏览方式");
    await dispose();
  });

  it("排序与视图菜单切换工作区与会话排序及「搜索包含已归档」", async () => {
    const { props, click, dispose } = await renderControls();
    await click("排序与视图");
    await click("名称 A→Z");
    expect(props.onChangeOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceSort: "name-asc" }),
    );
    await click("标题 Z→A");
    expect(props.onChangeOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionSort: "name-desc" }),
    );
    await click("搜索包含已归档");
    expect(props.onChangeOptions).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeArchived: true }),
    );
    await dispose();
  });
});

it("uses distinct, theme-aware accents for status and selection", () => {
  const dark = navigationPalette("#161920");
  expect(navigationPalette("rgb(22, 25, 32)")).toEqual(dark);
  expect(dark).toMatchObject({
    permission: "#ffc363",
    running: "#90bbff",
    error: "#ff908b",
    selected: "#21334c",
  });
  expect(navigationPalette("#fff")).toMatchObject({
    permission: "#956003",
    running: "#245cb6",
    error: "#ba3740",
    selected: "#e5eeff",
  });
});

it("distinguishes hover, selected hover, press and disabled states without moving rows", () => {
  for (const surface of ["#17191f", "#fff"]) {
    const palette = navigationPalette(surface);
    const hover = { hovered: true, pressed: false };
    expect(interactionStyle(hover, palette.hover)).toEqual({ backgroundColor: palette.hover });
    expect(palette.hover).not.toBe(palette.selected);
    expect(palette.hover).not.toBe(palette.selectedHover);
    expect(interactionStyle(hover, palette.hover, true)).toBeUndefined();
    expect(interactionStyle({ pressed: false }, palette.hover)).toBeUndefined();
    expect(interactionStyle({ pressed: true }, palette.hover)).toMatchObject({ opacity: 0.78 });
  }
});
