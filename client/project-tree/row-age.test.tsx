// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RowAge } from "./row-age";

vi.mock("react-native", async () => {
  const React = await import("react");
  const passthrough =
    (tag: string) =>
    ({ children, accessibilityLabel }: { children?: unknown; accessibilityLabel?: string }) =>
      React.createElement(tag, { "aria-label": accessibilityLabel }, children as never);
  return {
    Platform: { OS: "web" },
    StyleSheet: { create: <T,>(styles: T) => styles, flatten: (style: unknown) => style },
    Text: passthrough("span"),
    View: passthrough("div"),
    Pressable: passthrough("button"),
    TextInput: passthrough("input"),
    ScrollView: passthrough("div"),
  };
});
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: () => null,
  Shortcut: () => null,
  ProviderIcon: () => null,
}));

afterEach(() => {
  vi.useRealTimers();
});

it("多个行尾时间共用一个分钟时钟，全部卸载后停止调度", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const value = new Date().toISOString();
  await act(async () =>
    root.render(
      <>
        <RowAge value={value} color="gray" label={(age) => `last ${age}`} />
        <RowAge value={value} color="gray" label={(age) => `last ${age}`} />
        <RowAge value="not a date" color="gray" label={(age) => `last ${age}`} />
      </>,
    ),
  );
  expect(container.textContent).toBe("nownow");
  expect(container.querySelector('[aria-label="last now"]')).not.toBeNull();
  expect(vi.getTimerCount()).toBe(1);

  await act(async () => vi.advanceTimersByTime(60_000));
  expect(container.textContent).toBe("1m1m");
  expect(vi.getTimerCount()).toBe(1);

  await act(async () => root.unmount());
  expect(vi.getTimerCount()).toBe(0);
  container.remove();
});
