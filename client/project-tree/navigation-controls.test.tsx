// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { NavigationControls, navigationPalette, interactionStyle } from "./navigation-controls";
import { clearFilters } from "./navigation-search";

vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: () => null }));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({ children, onPress, disabled, accessibilityLabel }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        disabled,
        "aria-label": accessibilityLabel,
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  const View = ({ children }: any) => React.createElement("div", null, children);
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const TextInput = React.forwardRef(({ value, onChangeText, accessibilityLabel }: any, ref: any) =>
    React.createElement("input", {
      ref,
      "aria-label": accessibilityLabel,
      value: value ?? "",
      onChange: (e: any) => onChangeText?.(e.target.value),
    }),
  );
  return { Platform: { OS: "web" }, Pressable, View, Text, TextInput };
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

describe("NavigationControls", () => {
  it("renders all-projects button, mode tabs, state pills and compact selector", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const onSelectMode = vi.fn();
    const onChangeFilters = vi.fn();

    await act(async () => {
      root.render(
        <NavigationControls
          theme={theme}
          totalProjects={7}
          syncing={false}
          mode="project"
          filters={clearFilters()}
          counts={{ permission: 1, running: 3, error: 1, starting: 0, finished: 0, idle: 2 }}
          hosts={[{ id: "a", label: "170", online: true }]}
          groups={[{ id: "core", label: "核心" }]}
          filterOpen={false}
          compactWidth={false}
          hasActiveTarget={true}
          onResetAll={vi.fn()}
          onLocateActive={vi.fn()}
          onSelectMode={onSelectMode}
          onChangeFilters={onChangeFilters}
          onClearFiltersKeepMode={vi.fn()}
          onToggleFilterOpen={vi.fn()}
        />,
      );
    });

    const hostBtn = container.querySelector('button[aria-label="Host"]') as HTMLButtonElement;
    expect(hostBtn).not.toBeNull();
    await act(async () => hostBtn.click());
    expect(onSelectMode).toHaveBeenCalledWith("host");

    const runningBtn = container.querySelector(
      'button[aria-label="运行中 3"]',
    ) as HTMLButtonElement;
    expect(runningBtn).not.toBeNull();
    await act(async () => runningBtn.click());
    expect(onChangeFilters).toHaveBeenCalledWith(expect.objectContaining({ state: "running" }));

    // 紧凑布局下收成单一浏览方式选择器
    await act(async () => {
      root.render(
        <NavigationControls
          theme={theme}
          totalProjects={7}
          syncing={true}
          mode="project"
          filters={clearFilters()}
          counts={{ permission: 0, running: 0, error: 0, starting: 0, finished: 0, idle: 0 }}
          hosts={[]}
          groups={[]}
          filterOpen={false}
          compactWidth={true}
          hasActiveTarget={false}
          onResetAll={vi.fn()}
          onLocateActive={vi.fn()}
          onSelectMode={onSelectMode}
          onChangeFilters={onChangeFilters}
          onClearFiltersKeepMode={vi.fn()}
          onToggleFilterOpen={vi.fn()}
        />,
      );
    });

    expect(container.querySelector('button[aria-label="运行中 0"]')).toBeNull();
    expect(container.textContent).toContain("已发现 7 项目 · 同步中");
    const switcher = container.querySelector(
      'button[aria-label="切换浏览方式"]',
    ) as HTMLButtonElement;
    expect(switcher).not.toBeNull();
    await act(async () => switcher.click());
    expect(onSelectMode).toHaveBeenCalledWith("host");

    await act(async () => root.unmount());
    container.remove();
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
