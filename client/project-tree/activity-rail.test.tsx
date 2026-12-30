// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
// @ts-expect-error 仓库未安装 @types/react-dom。
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActivityRail, type ActivityRailItem } from "./activity-rail";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: ({ name }: { name: string }) => {
    if (name === "Broken") throw new Error("图标渲染失败");
    return name === "Unknown" ? null : <i data-icon={name} />;
  },
}));

const theme = {
  colors: {
    surface0: "#111111",
    surface1: "#222222",
    surface2: "#333333",
    border: "#444444",
    foreground: "#ffffff",
    foregroundMuted: "#aaaaaa",
    accent: "#6699ff",
    accentForeground: "#000000",
    statusSuccess: "#33bb55",
    statusWarning: "#eeaa33",
    statusDanger: "#ff4444",
  },
};
const items: ActivityRailItem[] = [
  { id: "projects", label: "项目", icon: "FolderTree" },
  { id: "extension.board", label: "扩展", icon: "LayoutList" },
  { id: "bots", label: "机器人", icon: "Bot" },
];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const caughtError = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  caughtError.mockClear();
  root = createRoot(container, { onCaughtError: caughtError });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const tab = (id: string) => container.querySelector<HTMLElement>(`[data-testid="activity-${id}"]`)!;
const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(
    (row) => row.getAttribute("aria-label") === label,
  )!;
const context = (id: string) =>
  act(async () => {
    tab(id).dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 25, clientY: 30 }),
    );
  });
const click = (node: HTMLElement) => act(async () => node.click());

async function render(overrides: Partial<ComponentProps<typeof ActivityRail>> = {}) {
  const props: ComponentProps<typeof ActivityRail> = {
    items,
    visibleIds: ["projects", "extension.board"],
    selectedId: "projects",
    theme,
    editable: true,
    onSelect: vi.fn(),
    onToggle: vi.fn(),
    onMove: vi.fn(),
    onReset: vi.fn(),
    ...overrides,
  };
  await act(async () => root.render(<ActivityRail {...props} />));
  return props;
}

it("保留普通点击，按可见顺序渲染并更新扩展标题、提示及角标", async () => {
  const extension = {
    ...items[1],
    label: "任务",
    tooltip: "查看任务",
    badge: { count: 104, tone: "danger" } as const,
  };
  const props = await render({
    items: [items[0], extension, items[2]],
    visibleIds: ["extension.board", "projects"],
  });
  const entry = tab("extension.board");
  const tabs = [...container.querySelectorAll("[role=tablist] [role=tab]")];
  expect(tabs).toEqual([entry, tab("projects")]);
  expect(tab("projects").getAttribute("aria-selected")).toBe("true");
  expect(entry.getAttribute("aria-label")).toBe("任务");
  expect(entry.getAttribute("data-pb-tip")).toBe("查看任务");
  expect(entry.textContent).toBe("99+");
  expect(getComputedStyle(entry.lastElementChild!).backgroundColor).toBe("rgb(255, 68, 68)");
  await click(entry);
  expect(props.onSelect).toHaveBeenCalledWith("extension.board", { navigate: true });

  await render({
    ...props,
    items: [
      items[0],
      {
        ...extension,
        label: "运行",
        tooltip: undefined,
        icon: "Unknown",
        badge: { tone: "success" },
      },
      items[2],
    ],
  });
  expect(tab("extension.board")).toBe(entry);
  expect(entry.getAttribute("aria-label")).toBe("运行");
  expect(entry.getAttribute("data-pb-tip")).toBe("运行");
  expect(entry.textContent).toBe("");
  expect(getComputedStyle(entry.lastElementChild!).backgroundColor).toBe("rgb(51, 187, 85)");
  await click(entry);
  expect(props.onSelect).toHaveBeenCalledTimes(2);
});

it("图标渲染失败时保留页签，更换图标后恢复显示", async () => {
  const props = await render({ items: [items[0], { ...items[1], icon: "Broken" }] });
  const entry = tab("extension.board");
  expect(caughtError).toHaveBeenCalledOnce();
  expect(entry.textContent).toBe("扩");
  await click(entry);
  expect(props.onSelect).toHaveBeenCalledExactlyOnceWith("extension.board", { navigate: true });

  await render({ ...props, items });
  expect(tab("extension.board")).toBe(entry);
  expect(entry.querySelector('[data-icon="LayoutList"]')).not.toBeNull();
});

it("拖动只在可编辑的可见页签之间排序", async () => {
  const props = await render();
  const source = tab("projects");
  const target = tab("extension.board");
  expect(source.draggable).toBe(true);
  expect(target.draggable).toBe(true);
  expect(tab("bots")).toBeNull();
  await act(async () => {
    source.firstElementChild!.dispatchEvent(new Event("dragstart", { bubbles: true }));
    expect(
      target.dispatchEvent(new MouseEvent("dragover", { bubbles: true, cancelable: true })),
    ).toBe(false);
    expect(target.style.outline).toContain("2px");
    target.dispatchEvent(new MouseEvent("drop", { bubbles: true, cancelable: true }));
  });
  expect(target.style.outline).toBe("");
  expect(props.onMove).toHaveBeenCalledExactlyOnceWith("projects", "extension.board");
  expect(props.onSelect).not.toHaveBeenCalled();

  await render({ ...props, editable: false });
  expect(source.draggable).toBe(false);
  await context("projects");
  expect(document.querySelector("[role=menu]")).toBeNull();
  await click(source);
  expect(props.onSelect).toHaveBeenCalledExactlyOnceWith("projects", { navigate: true });
});

it("右键及键盘可通过菜单排序、切换显隐和重置", async () => {
  const props = await render();
  await act(async () => {
    tab("extension.board").focus();
    tab("extension.board").dispatchEvent(
      new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }),
    );
  });
  expect(menuItem("下移").getAttribute("aria-disabled")).toBe("true");
  await click(menuItem("上移"));
  expect(props.onMove).toHaveBeenCalledExactlyOnceWith("extension.board", "projects");

  await context("projects");
  expect(menuItem("项目").querySelector('[data-icon="Check"]')).not.toBeNull();
  expect(menuItem("机器人").querySelector('[data-icon="Check"]')).toBeNull();
  await click(menuItem("扩展"));
  expect(props.onToggle).toHaveBeenCalledExactlyOnceWith("extension.board");
  await render({ ...props, visibleIds: ["projects"] });
  expect(menuItem("项目").getAttribute("aria-disabled")).toBe("true");
  await click(menuItem("项目"));
  expect(props.onToggle).toHaveBeenCalledTimes(1);
  await click(menuItem("机器人"));
  expect(props.onToggle).toHaveBeenLastCalledWith("bots");
  await click(menuItem("重置活动栏布局"));
  expect(props.onReset).toHaveBeenCalledTimes(1);
  expect(document.querySelector("[role=menu]")).toBeNull();
});

it("扩展菜单操作排在公共操作前，抛出或拒绝时活动栏仍可使用", async () => {
  const throws = vi.fn(() => {
    throw new Error("同步失败");
  });
  const rejects = vi.fn(async () => {
    throw new Error("异步失败");
  });
  const props = await render({
    items: [
      items[0],
      {
        ...items[1],
        menu: [
          { id: "reset", title: "同步操作", run: throws },
          { id: "next", title: "异步操作", run: rejects },
        ],
      },
      items[2],
    ],
  });
  await context("extension.board");
  expect(document.querySelector("[role=menuitem]")).toBe(menuItem("同步操作"));
  await click(menuItem("同步操作"));
  expect(throws).toHaveBeenCalledTimes(1);
  expect(document.querySelector("[role=menu]")).toBeNull();
  await context("extension.board");
  await click(menuItem("异步操作"));
  expect(rejects).toHaveBeenCalledTimes(1);
  await click(tab("projects"));
  expect(props.onSelect).toHaveBeenCalledExactlyOnceWith("projects", { navigate: true });
  expect(props.onReset).not.toHaveBeenCalled();
});

it("按住 Alt 点击或在右键菜单选择「仅切换导航」时只切换左侧", async () => {
  const onSelectOnly = vi.fn();
  const props = await render({ onSelectOnly });
  await act(async () => {
    for (const type of ["mousedown", "mouseup", "click"]) {
      tab("extension.board").dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, altKey: true }),
      );
    }
  });
  expect(props.onSelect).toHaveBeenCalledExactlyOnceWith("extension.board", { navigate: false });

  await context("extension.board");
  await click(menuItem("仅切换导航"));
  expect(onSelectOnly).toHaveBeenCalledExactlyOnceWith("extension.board");
  expect(document.querySelector("[role=menu]")).toBeNull();

  // 当前页签和未提供回调时不显示该菜单项。
  await context("projects");
  expect(menuItem("仅切换导航")).toBeUndefined();
  await act(async () =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
  );
  await render({ ...props, onSelectOnly: undefined });
  await context("extension.board");
  expect(menuItem("仅切换导航")).toBeUndefined();
});
