// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ENTRY_MARK_COLORS } from "../../shared/entry-marks/contracts";
import { EntryColorBorder } from "./EntryColorBorder";
import { ENTRY_COLOR_PALETTE_WIDTH, EntryColorPalette } from "./EntryColorPalette";
import {
  configureEntryMarks,
  getEntryMarkColor,
  resetEntryMarks,
  setEntryMark,
  useEntryMarkColor,
} from "./store";

vi.mock("../platform/i18n", () => ({
  tr: (source: string, values?: Record<string, string>) =>
    values ? source.replace(/\{(\d+)\}/g, (_, index: string) => values[index] ?? "") : source,
}));

vi.mock("react-native", async () => {
  const React = await import("react");
  const View = ({ children, style, testID, pointerEvents }: any) =>
    React.createElement(
      "div",
      {
        "data-testid": testID,
        "data-pointer-events": pointerEvents,
        style: style
          ? {
              ...(typeof style.borderColor === "string"
                ? {
                    borderColor: style.borderColor,
                    borderWidth: style.borderWidth,
                    borderRadius: style.borderRadius,
                  }
                : {}),
              ...(style.flexWrap ? { flexWrap: style.flexWrap } : {}),
            }
          : undefined,
      },
      children,
    );
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const Pressable = ({
    children,
    onPress,
    disabled,
    testID,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
  }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        role: accessibilityRole,
        "data-testid": testID,
        "aria-label": accessibilityLabel,
        "aria-selected": accessibilityState?.selected || undefined,
        "aria-disabled": accessibilityState?.disabled || undefined,
        disabled,
        onClick: disabled ? undefined : onPress,
      },
      typeof children === "function" ? children({ pressed: false }) : children,
    );
  return { View, Text, Pressable };
});

const ui = vi.hoisted(() => ({
  toast: { error: vi.fn(), show: vi.fn() },
}));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    Icon: ({ name }: { name: string }) => React.createElement("span", { "data-icon": name }),
    useToast: () => ui.toast,
  };
});

const colors = {
  foreground: "#eeeeee",
  foregroundMuted: "#999999",
  border: "#333333",
  surface2: "#222222",
};

const KEYS = [JSON.stringify(["session", "h", "a"])];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  resetEntryMarks();
  ui.toast.error.mockClear();
  ui.toast.show.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetEntryMarks();
  vi.restoreAllMocks();
});

describe("EntryColorPalette", () => {
  it("渲染 8 个颜色圆点与清除按钮，未标记时清除禁用", () => {
    act(() => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} />);
    });
    const buttons = container.querySelectorAll("button");
    expect(buttons).toHaveLength(ENTRY_MARK_COLORS.length + 1);
    for (const color of ENTRY_MARK_COLORS) {
      expect(container.querySelector(`[aria-label="标记为${color.label}"]`)).not.toBeNull();
    }
    const clear = container.querySelector('button[aria-label="清除颜色标记"]') as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    expect(container.querySelector('[data-icon="Check"]')).toBeNull();
  });

  it("点击颜色后写入共享存储、显示勾选并触发 onSelected", () => {
    const onSelected = vi.fn();
    act(() => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} onSelected={onSelected} />);
    });
    const pink = container.querySelector('button[aria-label="标记为粉色"]') as HTMLButtonElement;
    act(() => pink.click());

    expect(onSelected).toHaveBeenCalledWith("pink");
    expect(getEntryMarkColor(KEYS)).toBe("pink");
    expect(pink.getAttribute("aria-selected")).toBe("true");
    expect(pink.querySelector('[data-icon="Check"]')).not.toBeNull();

    const clear = container.querySelector('button[aria-label="清除颜色标记"]') as HTMLButtonElement;
    expect(clear.disabled).toBe(false);
    act(() => clear.click());
    expect(onSelected).toHaveBeenLastCalledWith(null);
    expect(getEntryMarkColor(KEYS)).toBeUndefined();
    expect(clear.disabled).toBe(true);
  });

  it("圆点行允许换行，且一行所需宽度能完整放入 220 宽菜单（扣除面板内边距与边框）", () => {
    act(() => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} />);
    });
    const dots = container.querySelector('[data-testid="entry-color-dots"]') as HTMLElement;
    expect(dots).not.toBeNull();
    expect(dots.style.flexWrap).toBe("wrap");
    // 220 宽的菜单面板：左右内边距 6×2 + 边框 1×2，内宽 206；色板一行 201px 不会溢出。
    expect(ENTRY_COLOR_PALETTE_WIDTH).toBeLessThanOrEqual(220 - 6 * 2 - 2);
  });

  it("读取失败时显示读取错误与重试按钮，不复用保存失败文案", async () => {
    let failRead = true;
    const rpc = vi.fn(async (contract: { name: string }) => {
      if (contract.name === "settings.entry-marks.read") {
        if (failRead) {
          failRead = false;
          return { status: "unavailable", error: "读取失败" };
        }
        return { status: "ready", revision: "rev-1", values: { marks: {} } };
      }
      throw new Error(`unexpected rpc ${contract.name}`);
    });
    configureEntryMarks({ rpc: rpc as unknown as PluginClientContext["rpc"] });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    act(() => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} />);
    });
    expect(container.textContent).toContain("读取颜色标记失败，请重试。");
    expect(container.textContent).not.toContain("保存失败，请重试。");
    expect(ui.toast.error).not.toHaveBeenCalled();

    const retry = container.querySelector('button[aria-label="重试"]') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    await act(async () => {
      retry.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("读取颜色标记失败，请重试。");
  });

  it("写入失败时回退颜色、显示失败提示并弹出 toast 错误", async () => {
    const rpc = vi.fn(async (contract: { name: string }) => {
      if (contract.name === "settings.entry-marks.read")
        return { status: "ready", revision: "rev-1", values: { marks: {} } };
      if (contract.name === "settings.entry-marks.write")
        return { status: "invalid", error: "无法保存" };
      throw new Error(`unexpected rpc ${contract.name}`);
    });
    configureEntryMarks({ rpc: rpc as unknown as PluginClientContext["rpc"] });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const onSelected = vi.fn();
    act(() => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} onSelected={onSelected} />);
    });
    const pink = container.querySelector('button[aria-label="标记为粉色"]') as HTMLButtonElement;
    await act(async () => {
      pink.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSelected).toHaveBeenCalledWith("pink");
    expect(ui.toast.error).toHaveBeenCalledWith("保存失败，请重试。");
    expect(console.warn).toHaveBeenCalled();
    expect(getEntryMarkColor(KEYS)).toBeUndefined();
    expect(pink.getAttribute("aria-selected")).toBeNull();
    expect(pink.querySelector('[data-icon="Check"]')).toBeNull();
    expect(container.textContent).toContain("保存失败，请重试。");

    // 卸载后重新挂载（模拟重新打开菜单）时会自动静默刷新，合并远端改动并复位保存失败提示。
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} onSelected={onSelected} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rpc).toHaveBeenCalledWith(
      expect.objectContaining({ name: "settings.entry-marks.read" }),
      {},
    );
    expect(container.textContent).not.toContain("保存失败，请重试。");
  });

  it("挂载时自动拉取远端最新颜色，未配置 RPC 时静默跳过", async () => {
    // 未配置 RPC 时挂载不报错
    await act(async () => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(ui.toast.error).not.toHaveBeenCalled();

    let remoteMarks: Record<string, string> = {};
    const rpc = vi.fn(async (contract: { name: string }) => {
      if (contract.name === "settings.entry-marks.read") {
        return { status: "ready", revision: "rev-2", values: { marks: remoteMarks } };
      }
      throw new Error(`unexpected rpc ${contract.name}`);
    });
    await act(async () => {
      configureEntryMarks({ rpc: rpc as unknown as PluginClientContext["rpc"] });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rpc).toHaveBeenCalledTimes(1);

    // 模拟远端新增标记后重新挂载色板，自动刷新并反映最新选中状态
    remoteMarks = { [KEYS[0]!]: "teal" };
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => {
      root.render(<EntryColorPalette colors={colors} keys={KEYS} />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rpc).toHaveBeenCalledTimes(2);
    const teal = container.querySelector('button[aria-label="标记为青色"]') as HTMLButtonElement;
    expect(teal.getAttribute("aria-selected")).toBe("true");
  });
});

function ColorProbe({
  probeKeys,
  onRender,
}: {
  probeKeys: string[];
  onRender(color: string | undefined): void;
}) {
  const color = useEntryMarkColor(probeKeys);
  onRender(color);
  return <span data-color={color ?? ""} />;
}

describe("useEntryMarkColor", () => {
  it("只订阅单个条目的颜色：其他条目变化时不重渲染本条目", async () => {
    const otherKeys = [JSON.stringify(["session", "h", "b"])];
    let targetRenders = 0;
    let otherRenders = 0;
    act(() => {
      root.render(
        <>
          <ColorProbe
            probeKeys={[...KEYS]}
            onRender={() => {
              targetRenders += 1;
            }}
          />
          <ColorProbe
            probeKeys={otherKeys}
            onRender={() => {
              otherRenders += 1;
            }}
          />
        </>,
      );
    });
    expect(targetRenders).toBe(1);
    expect(otherRenders).toBe(1);

    await act(async () => {
      await setEntryMark(otherKeys, "blue");
    });
    expect(otherRenders).toBe(2);
    expect(targetRenders).toBe(1);

    await act(async () => {
      await setEntryMark(KEYS, "pink");
    });
    expect(targetRenders).toBe(2);
    expect(otherRenders).toBe(2);
  });
});

describe("EntryColorBorder", () => {
  it("有颜色时渲染绝对定位的 1px 彩色圆角边框，无颜色时不渲染", () => {
    const render = (color: "green" | null) => {
      act(() => {
        root.render(<EntryColorBorder color={color} radius={6} />);
      });
    };
    render(null);
    expect(container.querySelector('[data-testid="entry-color-border"]')).toBeNull();

    render("green");
    const border = container.querySelector('[data-testid="entry-color-border"]') as HTMLElement;
    expect(border).not.toBeNull();
    expect(border.dataset.pointerEvents).toBe("none");
    expect(border.style.borderWidth).toBe("1px");
    expect(border.style.borderRadius).toBe("6px");
    expect(border.style.borderColor).not.toBe("");
  });
});
