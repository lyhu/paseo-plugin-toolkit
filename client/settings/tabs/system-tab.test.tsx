// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { SystemTab } from "./system-tab";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};

vi.mock("../../i18n", () => ({ tr: (key: string) => key }));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  SettingsCard: "div",
  SettingsSection: "div",
  SettingsSwitch: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange(value: boolean): void;
  }) => <button onClick={() => onValueChange(!value)}>{label}</button>,
}));
vi.mock("react-native", () => ({
  View: "div",
}));

describe("SystemTab", () => {
  it("toggles bots and quick questions settings", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const updateChat = vi.fn();
    const node = document.createElement("main");
    const root = createRoot(node);
    await act(async () => {
      root.render(
        <SystemTab
          theme={{ colors: {} } as never}
          host={{ id: "h1", label: "Local" } as never}
          chatSettings={{ botsEnabled: true, quickQuestionsEnabled: true, saving: false }}
          onUpdateChatSettings={updateChat}
        />,
      );
    });
    const bots = [...node.querySelectorAll("button")].find(
      (button) => button.textContent === "启用机器人 [Host]",
    );
    await act(async () => bots!.click());
    expect(updateChat).toHaveBeenCalledExactlyOnceWith({ botsEnabled: false });
    await act(async () => root.unmount());
  });
});
