// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindSwitches, type FeatureSnapshot } from "../features";
import { navigationSummary, WorkbenchTab } from "./workbench-tab";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};

const device = vi.hoisted(() => ({
  trial: false,
  hoverCard: true,
  writeHoverCardEnabled: vi.fn(),
  resetNavigationDevicePreferences: vi.fn(),
}));

vi.mock("../../platform/i18n", () => ({
  tr: (key: string, params?: Record<string, string>) =>
    params ? key.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? "") : key,
}));
vi.mock("../../project-tree/navigation-device", () => ({
  subscribeNavigationDevice: () => () => {},
  resetNavigationDevicePreferences: device.resetNavigationDevicePreferences,
  readNavigationOptions: () => ({
    mode: "project",
    workspaceSort: "recent-desc",
    sessionSort: "recent-desc",
    includeArchived: false,
  }),
}));
vi.mock("../components", () => ({
  Section: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  InlineError: () => null,
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  SettingsCard: "div",
  SettingsSwitch: ({
    testID,
    value,
    disabled,
    onValueChange,
  }: {
    testID: string;
    value: boolean;
    disabled?: boolean;
    onValueChange: (next: boolean) => void;
  }) =>
    createElement("input", {
      type: "checkbox",
      "data-testid": testID,
      checked: value,
      disabled,
      onChange: () => onValueChange(!value),
    }),
  SettingsAction: ({
    testID,
    disabled,
    onPress,
  }: {
    testID: string;
    disabled?: boolean;
    onPress: () => void;
  }) => createElement("button", { "data-testid": testID, disabled, onClick: onPress }),
  SettingsRow: ({ label, children }: { label: string; children?: ReactNode }) => (
    <div>
      <label>{label}</label>
      {children}
    </div>
  ),
}));
vi.mock("react-native", () => ({
  View: "div",
  Text: "span",
  StyleSheet: { hairlineWidth: 1 },
  TextInput: ({
    value,
    editable,
    onChangeText,
    onBlur,
  }: {
    value: string;
    editable: boolean;
    onChangeText: (v: string) => void;
    onBlur: () => void;
  }) =>
    createElement("input", {
      disabled: !editable,
      value,
      onChange: (e) => onChangeText(e.currentTarget.value),
      onBlur,
    }),
}));

const theme = {
  colors: {
    foreground: "#111",
    foregroundMuted: "#666",
    border: "#ddd",
    surface1: "#fff",
    surface2: "#eee",
    statusDanger: "#dc2626",
  },
} as never;

function baseProps(enabled = true, platform: FeatureSnapshot["platform"] = "web") {
  return {
    theme,
    confirm: vi.fn(),
    switchProps: bindSwitches(
      {
        toolkit: null,
        sessionTitle: null,
        projectTree: { enabled },
        device: { sidebar: device.trial, hoverCard: device.hoverCard, activitySync: true },
        platform,
        modelConfigured: null,
        failed: { toolkit: false, projectTree: false, sessionTitle: false },
      },
      { toolkit: false, projectTree: false, sessionTitle: false },
      (meta, next) => {
        if (meta.id === "hoverCard") device.writeHoverCardEnabled("h1", next);
      },
    ),
    hostId: "h1",
    viewName: "初始名称",
    saving: false,
    onUpdate: vi.fn(),
  };
}

async function mount(element: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("main");
  const root = createRoot(node);
  await act(async () => root.render(element));
  return { node, root };
}

const byTestId = (node: Element, id: string) =>
  node.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | HTMLButtonElement;

describe("WorkbenchTab", () => {
  beforeEach(() => {
    device.trial = false;
    device.hoverCard = true;
    vi.clearAllMocks();
  });

  it("视图名称输入框跟随 viewName 属性同步", async () => {
    const props = baseProps();
    const { node, root } = await mount(<WorkbenchTab {...props} />);
    expect(node.querySelector("label")?.textContent).toBe("视图名称");
    expect((node.querySelector("input:not([type])") as HTMLInputElement).value).toBe("初始名称");
    await act(async () => root.render(<WorkbenchTab {...props} viewName="远端新名称" />));
    expect((node.querySelector("input:not([type])") as HTMLInputElement).value).toBe("远端新名称");
    await act(async () => root.unmount());
  });

  it("悬停摘要卡片依赖新版侧栏：侧栏关闭时禁用", async () => {
    const { node, root } = await mount(<WorkbenchTab {...baseProps()} />);
    expect(byTestId(node, "switch-sidebar").disabled).toBe(false);
    expect(byTestId(node, "switch-hoverCard").disabled).toBe(true);
    await act(async () => root.unmount());

    device.trial = true;
    const second = await mount(<WorkbenchTab {...baseProps()} />);
    const hover = byTestId(second.node, "switch-hoverCard");
    expect(hover.disabled).toBe(false);
    await act(async () => hover.click());
    expect(device.writeHoverCardEnabled).toHaveBeenCalledWith("h1", false);
    await act(async () => second.root.unmount());
  });

  it("工作台关闭时禁用本设备侧栏开关与重置", async () => {
    device.trial = true;
    const { node, root } = await mount(<WorkbenchTab {...baseProps(false)} />);
    expect(byTestId(node, "switch-sidebar").disabled).toBe(true);
    expect(byTestId(node, "switch-hoverCard").disabled).toBe(true);
    expect(byTestId(node, "reset-navigation").disabled).toBe(true);
    await act(async () => root.unmount());
  });

  it("恢复默认需二次确认", async () => {
    const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { node, root } = await mount(<WorkbenchTab {...baseProps()} confirm={confirm} />);
    await act(async () => byTestId(node, "reset-navigation").click());
    expect(device.resetNavigationDevicePreferences).not.toHaveBeenCalled();
    await act(async () => byTestId(node, "reset-navigation").click());
    expect(device.resetNavigationDevicePreferences).toHaveBeenCalledWith("h1");
    await act(async () => root.unmount());
  });

  it.each(["ios", "android"] as const)("%s 禁用悬停卡片", async (platform) => {
    device.trial = true;
    const { node, root } = await mount(<WorkbenchTab {...baseProps(true, platform)} />);
    expect(byTestId(node, "switch-hoverCard").disabled).toBe(true);
    await act(async () => root.unmount());
  });
  it("导航偏好摘要", () => {
    expect(
      navigationSummary({
        mode: "group",
        workspaceSort: "name-asc",
        sessionSort: "recent-desc",
        includeArchived: true,
      } as never),
    ).toBe("分组视图 · 工作区 名称 A→Z · 会话 最近优先 · 搜索含归档");
  });
});
