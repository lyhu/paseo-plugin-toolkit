// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { toolkitSettings } from "../../../shared/settings/plugin";
import type { FeatureMeta, FeatureSnapshot } from "../features";
import { BotsTab } from "./bots-tab";
import { OverviewTab } from "./overview-tab";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};

const diagnostics = vi.hoisted(() => vi.fn());
vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => [{ serverId: "h", status: "online" }],
  useRpc: () => diagnostics,
}));
vi.mock("../../platform/i18n", () => ({
  tr: (key: string, params?: Record<string, string | number>) =>
    params ? key.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? "")) : key,
}));
vi.mock("../components", () => ({
  Section: ({ children }: { children?: ReactNode }) => <section>{children}</section>,
  InlineError: ({ message }: { message: string | null }) =>
    message ? <p data-testid="error">{message}</p> : null,
  NoteRow: ({ text }: { text: string }) => <p data-testid="note">{text}</p>,
  FeatureRow: ({
    meta,
    status,
    value,
    disabled,
    hint,
    onToggle,
    onOpen,
  }: {
    meta: FeatureMeta;
    status: string;
    value: boolean;
    disabled: boolean;
    hint?: string;
    onToggle(next: boolean): void;
    onOpen(): void;
  }) => (
    <div data-testid={`row-${meta.id}`} data-status={status} data-hint={hint ?? ""}>
      <input
        type="checkbox"
        data-testid={`toggle-${meta.id}`}
        checked={value}
        disabled={disabled}
        onChange={() => onToggle(!value)}
      />
      <button data-testid={`open-${meta.id}`} onClick={onOpen} />
    </div>
  ),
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
    onValueChange(next: boolean): void;
  }) =>
    createElement("input", {
      type: "checkbox",
      "data-testid": testID,
      checked: value,
      disabled,
      onChange: () => onValueChange(!value),
    }),
  SettingsAction: ({ testID, hint, onPress }: { testID: string; hint?: string; onPress(): void }) =>
    createElement("button", { "data-testid": testID, title: hint, onClick: onPress }),
}));
vi.mock("react-native", () => ({
  TextInput: ({ onChangeText }: { onChangeText: (text: string) => void }) => (
    <input type="search" onInput={(e) => onChangeText(e.currentTarget.value)} />
  ),
  View: "div",
  Text: "span",
  StyleSheet: { hairlineWidth: 1 },
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress(): void }) =>
    createElement("button", { onClick: onPress, "data-chip": "" }, children),
}));

const theme = {
  colors: { foreground: "#111", foregroundMuted: "#666", border: "#ddd", surface2: "#eee" },
} as never;

function snapshot(overrides: Partial<FeatureSnapshot> = {}): FeatureSnapshot {
  return {
    toolkit: toolkitSettings.schema.parse({}),
    projectTree: { enabled: true },
    sessionTitle: { enabled: true },
    device: { sidebar: false, hoverCard: true, activitySync: true },
    modelConfigured: true,
    platform: "web",
    failed: { toolkit: false, projectTree: false, sessionTitle: false },
    ...overrides,
  };
}

async function mount(element: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("main");
  const root = createRoot(node);
  await act(async () => root.render(element));
  return { node, root };
}

const query = (node: Element, id: string) =>
  node.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;

const idleBusy = { toolkit: false, projectTree: false, sessionTitle: false };

describe("OverviewTab", () => {
  it("按功能标题和描述搜索", async () => {
    const { node, root } = await mount(
      <OverviewTab
        theme={theme}
        snapshot={snapshot()}
        busy={idleBusy}
        onToggle={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    const input = node.querySelector<HTMLInputElement>("input[type=search]")!;
    for (const term of ["机器人", "例程"]) {
      await act(async () => {
        input.value = term;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(query(node, "row-bots")).not.toBeNull();
      expect(query(node, "row-compact")).toBeNull();
    }
    await act(async () => root.unmount());
  });
  it("内联切换开关并按依赖锁定行", async () => {
    const onToggle = vi.fn();
    const onOpen = vi.fn();
    const { node, root } = await mount(
      <OverviewTab
        theme={theme}
        snapshot={snapshot()}
        busy={idleBusy}
        onToggle={onToggle}
        onOpen={onOpen}
      />,
    );
    await act(async () => query(node, "toggle-bots")!.click());
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: "bots" }), true);

    const hover = query(node, "row-hoverCard")!;
    expect(hover.dataset.status).toBe("blocked");
    expect(hover.dataset.hint).toBe("需先启用「新版侧栏」");
    expect(query(node, "toggle-hoverCard")!.disabled).toBe(true);

    await act(async () => (query(node, "open-enhance") as unknown as HTMLButtonElement).click());
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "enhance" }));
    await act(async () => root.unmount());
  });

  it("保存中只锁定同一文档的开关", async () => {
    const { node, root } = await mount(
      <OverviewTab
        theme={theme}
        snapshot={snapshot()}
        busy={{ ...idleBusy, toolkit: true }}
        onToggle={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(query(node, "toggle-compact")!.disabled).toBe(true);
    expect(query(node, "toggle-workbench")!.disabled).toBe(false);
    await act(async () => root.unmount());
  });

  it("「需要处理」筛选只显示需配置或读取失败的功能", async () => {
    const { node, root } = await mount(
      <OverviewTab
        theme={theme}
        snapshot={snapshot({ modelConfigured: false })}
        busy={idleBusy}
        onToggle={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    const chips = node.querySelectorAll("[data-chip]");
    expect(chips[1]!.textContent).toBe("需要处理 3");
    await act(async () => (chips[1] as HTMLButtonElement).click());
    const rows = [...node.querySelectorAll("[data-testid^='row-']")].map((row) =>
      row.getAttribute("data-testid"),
    );
    expect(rows).toEqual(["row-enhance", "row-composerPrediction", "row-sessionTitle"]);
    await act(async () => root.unmount());
  });
});

describe("BotsTab", () => {
  it("关闭状态显示默认关闭说明且不渲染默认值区", async () => {
    const onToggle = vi.fn();
    const { node, root } = await mount(
      <BotsTab
        hostId="h"
        theme={theme}
        enabled={false}
        saving={false}
        error={null}
        stats={null}
        onToggle={onToggle}
        defaults={<div data-testid="defaults" />}
      />,
    );
    expect(query(node, "note")!.textContent).toContain("机器人默认关闭");
    expect(query(node, "defaults")).toBeNull();
    expect(query(node, "open-bots")).toBeNull();
    expect(query(node, "check-bots")).toBeNull();
    await act(async () => query(node, "switch-bots")!.click());
    expect(onToggle).toHaveBeenCalledWith(true);
    await act(async () => root.unmount());
  });

  it("启用状态显示概况、打开入口与默认值区", async () => {
    const onToggle = vi.fn();
    const onOpenBots = vi.fn();
    const onOpenPending = vi.fn();
    const { node, root } = await mount(
      <BotsTab
        hostId="h"
        theme={theme}
        enabled
        saving={false}
        error="保存失败"
        stats={{ bots: 2, routines: 1, teams: 0 }}
        onToggle={onToggle}
        onOpenBots={onOpenBots}
        onOpenPending={onOpenPending}
        defaults={<div data-testid="defaults" />}
      />,
    );
    const open = query(node, "open-bots")!;
    expect(open.title).toBe("2 个机器人 · 1 个启用中的例程 · 0 个团队");
    await act(async () => open.click());
    expect(onOpenBots).toHaveBeenCalledOnce();
    const check = query(node, "check-bots")!;
    expect(diagnostics).not.toHaveBeenCalled();
    expect(check.title).toContain("状态未知");
    diagnostics.mockRejectedValueOnce(new Error("PRIVATE_COMMAND"));
    await act(async () => check.click());
    expect(check.title).toContain("读取失败");
    expect(check.title).not.toContain("PRIVATE_COMMAND");
    diagnostics.mockResolvedValueOnce({ approvals: 2, migration: true, scheduler: true });
    await act(async () => check.click());
    expect(check.title).toContain("2 项待审批");
    expect(check.title).toContain("迁移");
    await act(async () => query(node, "open-bot-inbox")!.click());
    expect(onOpenPending).toHaveBeenCalledOnce();
    diagnostics.mockResolvedValueOnce({ approvals: 0, migration: false, scheduler: true });
    await act(async () => check.click());
    expect(check.title).toContain("已恢复");
    expect(query(node, "open-bot-inbox")).toBeNull();
    expect(query(node, "defaults")).not.toBeNull();
    expect(query(node, "error")!.textContent).toBe("保存失败");
    await act(async () => query(node, "switch-bots")!.click());
    expect(onToggle).toHaveBeenCalledWith(false);
    await act(async () => root.unmount());
  });
});
