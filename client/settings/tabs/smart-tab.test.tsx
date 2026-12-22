// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { it, expect, vi } from "vitest";
import { SmartTab } from "./smart-tab";
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};
vi.mock("../../i18n", () => ({ tr: (key: string) => key }));
vi.mock("@getpaseo/plugin/client/react-native", () => ({ Icon: () => null }));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  SettingsCard: "div",
  SettingsSection: "div",
  SettingsSwitch: () => null,
  SettingsRow: "div",
}));
vi.mock("react-native", () => ({
  View: "div",
  Text: "span",
  StyleSheet: { hairlineWidth: 1 },
  Pressable: () => null,
  TextInput: ({
    editable,
    value,
    defaultValue,
    onChangeText,
    onBlur,
  }: {
    editable: boolean;
    value?: string;
    defaultValue?: string;
    onChangeText: (v: string) => void;
    onBlur: () => void;
  }) =>
    createElement("input", {
      disabled: !editable,
      value: value ?? defaultValue ?? "",
      onChange: (e) => onChangeText(e.currentTarget.value),
      onInput: (e) => onChangeText(e.currentTarget.value),
      onBlur,
    }),
}));
it("keeps the shared length editable when automatic naming is off and rejects non-digits", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("main"),
    root = createRoot(node),
    update = vi.fn();
  await act(async () =>
    root.render(
      <SmartTab
        theme={{ colors: {} } as never}
        sessionTitle={{ enabled: false, rounds: 5, maxLength: 30, saving: false }}
        chatSettings={{ enhanceEnabled: false, saving: false }}
        onUpdateSessionTitle={update}
        onUpdateChatSettings={vi.fn()}
        onNavigateTab={vi.fn()}
      />,
    ),
  );
  const [rounds, length] = node.querySelectorAll("input");
  expect(rounds!.disabled).toBe(true);
  expect(length!.disabled).toBe(false);
  const setInputValue = (input: HTMLInputElement, next: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  await act(async () => {
    setInputValue(length!, "12abc");
    length!.dispatchEvent(new Event("focusout", { bubbles: true }));
  });
  expect(update).not.toHaveBeenCalled();
  expect(length!.value).toBe("30");
  await act(async () => {
    setInputValue(length!, "20");
    length!.dispatchEvent(new Event("focusout", { bubbles: true }));
  });
  expect(update).toHaveBeenCalledWith({ maxLength: 20 });
  await act(async () => root.unmount());
});
