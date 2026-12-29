// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { KnowledgeSpaceEntry } from "./knowledge-space";
import { initializePersonalAI } from "../../shared/workbench/ai";
import { registerWorkbench } from "./register";
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("react-native", () => {
  const block = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return {
    Platform: { OS: "web" },
    View: block,
    ScrollView: block,
    Text: block,
    Pressable: ({ children, onPress, disabled, accessibilityLabel }: any) =>
      createElement(
        "button",
        { onClick: onPress, disabled, "aria-label": accessibilityLabel },
        children,
      ),
    TextInput: ({ value, onChangeText, accessibilityLabel }: any) =>
      createElement("input", {
        value,
        "aria-label": accessibilityLabel,
        onChange: () => {},
        onInput: (event: any) => onChangeText(event.currentTarget.value),
      }),
  };
});
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: () => null,
}));
vi.mock("../i18n", () => ({ tr: (value: string) => value, useLocale: () => "zh" }));
let root: ReturnType<typeof createRoot> | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.innerHTML = "";
});
const props = {
  theme: { colors: {} },
  host: { id: "local", label: "Local" },
  layout: { compact: false, platform: "web" },
  params: {},
  navigation: { openWorkspace: vi.fn(), openAgent: vi.fn() },
} as unknown as PluginScreenProps;
async function render(node: ReactNode) {
  if (!root) {
    const element = document.createElement("main");
    document.body.append(element);
    root = createRoot(element);
  }
  await act(async () => root!.render(node));
}
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === text || button.getAttribute("aria-label") === text,
  );
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
}
it("opens the existing native workspace without another conversation UI or a new agent", async () => {
  const navigation = { openWorkspace: vi.fn(), openAgent: vi.fn() };
  const rpc = vi.fn(async () => ({
    initialized: true,
    serverId: "local",
    workspaceId: "existing",
  }));
  await render(
    <KnowledgeSpaceEntry {...props} navigation={navigation} client={{ rpc } as never} />,
  );
  expect(rpc).toHaveBeenCalledExactlyOnceWith(initializePersonalAI, {});
  expect(navigation.openWorkspace).toHaveBeenCalledExactlyOnceWith({
    serverId: "local",
    workspaceId: "existing",
  });
  expect(navigation.openAgent).not.toHaveBeenCalled();
  expect(document.querySelector("input")).toBeNull();
});
it("leaves failed or missing workspaces recoverable and retries only on user action", async () => {
  const navigation = { openWorkspace: vi.fn(), openAgent: vi.fn() };
  const rpc = vi
    .fn()
    .mockRejectedValueOnce(new Error("Existing data retained"))
    .mockResolvedValue({ serverId: "local", workspaceId: "existing" });
  await render(
    <KnowledgeSpaceEntry {...props} navigation={navigation} client={{ rpc } as never} />,
  );
  expect(document.body.textContent).toContain("Existing data retained");
  expect(navigation.openWorkspace).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(1);
  await click("重试");
  expect(navigation.openWorkspace).toHaveBeenCalledOnce();
});
it("does not navigate after the user leaves during initialization", async () => {
  const navigation = { openWorkspace: vi.fn(), openAgent: vi.fn() };
  let resolve!: (value: unknown) => void;
  const rpc = vi.fn(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await render(
    <KnowledgeSpaceEntry {...props} navigation={navigation} client={{ rpc } as never} />,
  );
  await act(async () => root!.unmount());
  root = undefined;
  await act(async () => resolve({ serverId: "local", workspaceId: "existing" }));
  expect(navigation.openWorkspace).not.toHaveBeenCalled();
});
it("registers the workbench screen without a sidebar header or context panel", async () => {
  const addSidebarHeaderItem = vi.fn(() => () => {}),
    addScreen = vi.fn(() => () => {}),
    addWorkspacePanel = vi.fn(() => () => {});
  const dispose = registerWorkbench({
    addSidebarHeaderItem,
    addWorkspacePanel,
    addScreen,
    addTheme: () => () => {},
  } as never);
  expect(addSidebarHeaderItem).not.toHaveBeenCalled();
  expect(addScreen).toHaveBeenCalledWith(expect.objectContaining({ id: "workbench" }));
  expect(addWorkspacePanel).not.toHaveBeenCalled();
  await dispose();
});
