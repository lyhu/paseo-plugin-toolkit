// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toolkitSettings } from "../../shared/settings/plugin";
import { projectTreeSettings } from "../../shared/project-tree/contracts";
import { sessionTitleSettings } from "../../shared/session-title/contracts";
import { botSettings, DEFAULT_BOT_DEFAULTS } from "../../shared/bots/bot";
import { ToolkitSettingsScreen } from "./index";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(el: Element): { render(node: ReactNode): void; unmount(): void };
};
const confirm = vi.fn(),
  rpc = vi.fn(),
  copy = vi.fn(),
  applied = vi.fn();
const initial = toolkitSettings.schema.parse({ botsEnabled: true });
const model = { baseUrl: "https://private.example", model: "private-model", apiKey: "private-key" };
const bots = {
  ...botSettings.schema.parse({}),
  defaults: { ...DEFAULT_BOT_DEFAULTS, provider: "private-provider" },
};
vi.mock("../ui/native", () => ({ confirmDialog: (input: unknown) => confirm(input) }));
vi.mock("../bots/NewBotDefaults", () => ({
  NewBotDefaults: ({ onChange }: { onChange: (patch: object) => void }) => (
    <button data-testid="contact" onClick={() => onChange({ contactBots: "off" })} />
  ),
}));
vi.mock("../bots/i18n", () => ({
  I18nProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../platform/i18n", () => ({
  useLocale: () => "zh-CN",
  currentLocale: () => "zh-CN",
  tr: (s: string) => s,
}));
vi.mock("../models/settings", () => ({ ModelConfiguration: () => null }));
vi.mock("../ui/primitives", () => ({
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../project-tree/device", () => ({
  loadDevicePreferences: async () => {},
  readDevicePreference: () => null,
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: { defaultModel: model } }) }));
vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => [],
  useSettings: ({ id }: { id: string }) => ({
    status: "ready",
    revision: id + "-1",
    values: {
      [toolkitSettings.id]: initial,
      [projectTreeSettings.id]: projectTreeSettings.schema.parse({}),
      [sessionTitleSettings.id]: sessionTitleSettings.schema.parse({}),
      bots,
    }[id],
  }),
  useRpc:
    ({ name }: { name: string }) =>
    (input: unknown) =>
      rpc(name, input),
}));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@getpaseo/plugin/client/react-native", () => ({ Icon: () => null }));
vi.mock("@getpaseo/plugin/client/ui", () => {
  const box = ({ children }: { children: ReactNode }) => children;
  return {
    SettingsSection: box,
    SettingsCard: box,
    SettingsRow: box,
    SettingsSelect: () => null,
    SettingsAction: ({ testID, onPress }: { testID: string; onPress: () => void }) => (
      <button data-testid={testID} onClick={onPress} />
    ),
    SettingsSwitch: ({
      testID,
      onValueChange,
    }: {
      testID: string;
      onValueChange: (value: boolean) => void;
    }) => <button data-testid={testID} onClick={() => onValueChange(false)} />,
    useToast: () => ({ show: vi.fn(), error: vi.fn() }),
    copyText: (value: string) => copy(value),
  };
});
let root: ReturnType<typeof createRoot>;
let node: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  node = document.createElement("div");
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
});
async function mount(initialTab: "overview" | "bots" | "general") {
  const props = {
    theme: { colors: {} },
    host: { id: "local", label: "Local" },
    layout: { platform: "web" },
  } as Parameters<typeof ToolkitSettingsScreen>[0];
  await act(async () =>
    root.render(
      <ToolkitSettingsScreen {...props} initialTab={initialTab} onSettingsChange={applied} />,
    ),
  );
}
async function click(id: string) {
  const target = node.querySelector<HTMLElement>('[data-testid="' + id + '"]');
  expect(target).toBeTruthy();
  await act(async () => target!.click());
}
it("只在确认后重新加载或重置目标文档，并分发宿主确认的默认值", async () => {
  await mount("general");
  confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValue(true);
  await click("reload-projectTree");
  await click("reset-toolkit");
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({
    status: "ready",
    revision: "tree",
    values: projectTreeSettings.schema.parse({}),
  });
  await click("reload-projectTree");
  expect(rpc).toHaveBeenCalledWith("settings.project-tree.read", {});
  expect(applied).not.toHaveBeenCalled();
  const values = toolkitSettings.schema.parse({});
  rpc.mockResolvedValueOnce({ status: "saved", revision: "new", values });
  await click("reset-toolkit");
  expect(rpc).toHaveBeenLastCalledWith("settings.chat-view-display.reset", {
    revision: "chat-view-display-1",
  });
  expect(applied).toHaveBeenCalledWith(values);
});
it("诊断仅包含状态和版本，不复制模型或机器人配置", async () => {
  await mount("general");
  await click("copy-diagnostics");
  const text = copy.mock.calls[0]![0];
  expect(text).toContain("Model configured: yes");
  expect(text).toContain("bots=enabled");
  expect(text).not.toContain("private");
});
it.each(["overview", "bots"] as const)("%s 关闭机器人可取消，确认后才写入", async (tab) => {
  await mount(tab);
  confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  rpc.mockImplementation(async (name) =>
    name === "settings.bots.read"
      ? { status: "ready", revision: "1", values: bots }
      : { status: "saved", revision: "2", values: { ...initial, botsEnabled: false } },
  );
  async function toggle() {
    if (tab === "bots") return click("switch-bots");
    const control = node.querySelector<HTMLElement>(
      '[data-testid="feature-row-bots"] [role="switch"]',
    )!;
    await act(async () => control.click());
  }
  await toggle();
  expect(confirm).toHaveBeenCalledOnce();
  expect(rpc.mock.calls.some(([name]) => name.endsWith(".write"))).toBe(false);
  await toggle();
  expect(rpc).toHaveBeenCalledWith("settings.chat-view-display.write", {
    revision: "chat-view-display-1",
    values: { ...initial, botsEnabled: false },
  });
});
it("机器人默认值遇到冲突时保留另一端更新的 Provider", async () => {
  await mount("bots");
  const other = { ...bots, defaults: { ...bots.defaults, provider: "updated" } };
  rpc
    .mockResolvedValueOnce({ status: "conflict", error: "冲突" })
    .mockResolvedValueOnce({ status: "ready", revision: "2", values: other })
    .mockImplementation(async (_, input) => ({ ...input, status: "saved", revision: "3" }));
  await click("contact");
  expect(rpc).toHaveBeenLastCalledWith("settings.bots.write", {
    revision: "2",
    values: { ...other, defaults: { ...other.defaults, contactBots: "off" } },
  });
});

it("机器人默认值保存失败时状态栏和分区同步提示，重试后恢复", async () => {
  await mount("bots");
  rpc
    .mockResolvedValueOnce({ status: "invalid", error: "无效值" })
    .mockResolvedValueOnce({ status: "saved", revision: "2", values: bots });
  await click("contact");
  expect(node.textContent).toContain("无效值");
  expect(node.textContent).toContain("设置操作失败");
  const retry = Array.from(node.querySelectorAll<HTMLElement>('[role="button"]')).find(
    (button) => button.textContent === "重试",
  );
  await act(async () => retry!.click());
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(node.textContent).not.toContain("无效值");
  expect(node.textContent).toContain("设置已同步");
});
