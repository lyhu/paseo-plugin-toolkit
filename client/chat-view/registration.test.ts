import * as React from "react";
// @ts-expect-error 仓库未安装 @types/react-dom，仅测试使用服务端渲染。
import { renderToStaticMarkup } from "react-dom/server";
import * as JSX from "react/jsx-runtime";
import * as zod from "zod";
import * as Plugin from "@getpaseo/plugin";
// @ts-expect-error react-native-web 未附带类型声明，仅测试用作 react-native 的 Web 实现。
import * as ReactNative from "react-native-web";
import { expect, it, vi } from "vitest";
import { join, resolve } from "node:path";
import { chatViewSettings } from "../../shared/settings/plugin";
import { projectTreeSettings } from "../../shared/project-tree/contracts";
import { sessionTitleSettings } from "../../shared/session-title/contracts";
import { TOOLKIT_VERSION } from "../../shared/core/version";
import { pathToFileURL, fileURLToPath } from "node:url";

const defaultPaseoSource = resolve(fileURLToPath(new URL("../../", import.meta.url)), "../paseo");

// Compiling the plugin through Paseo's own pipeline takes seconds and varies with host load.
it("loads sticky questions and sent-message protection while preserving native user messages", async () => {
  const paseoSource = process.env.PASEO_SOURCE_DIR ?? defaultPaseoSource;
  const { compilePlugin } = await import(
    pathToFileURL(join(paseoSource, "packages/server/src/server/plugins/compiler.ts")).href
  );
  const { clientBundle } = await compilePlugin({
    client: new URL("../../index.client.tsx", import.meta.url).pathname,
    server: new URL("../../index.server.ts", import.meta.url).pathname,
  });
  const save = vi.fn(async () => true);
  const saveProjectTree = vi.fn(async () => true);
  // 本用例验证显式关闭后的开关切换，固定关闭紧凑活动与提示词增强以隔离默认值变化；
  // 机器人默认关闭，这里显式开启以覆盖其注册与卸载。
  const savedValues = {
    ...chatViewSettings.schema.parse({}),
    compactEnabled: false,
    enhanceEnabled: false,
    botsEnabled: true,
  };
  const enabledValues = { ...savedValues };
  const switches: Array<{
    disabled: boolean;
    label: string;
    value: boolean;
    onValueChange: (value: boolean) => void;
  }> = [];
  const selections: Array<{ disabled: boolean; label: string }> = [];
  const actions: Array<{ label: string; onPress(): void }> = [];
  const container = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  const modules: Record<string, unknown> = {
    react: React,
    "@tanstack/react-query": {
      useQuery: () => ({ data: undefined, isPending: false, isError: false }),
      useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
      useQueryClient: () => ({ setQueryData: vi.fn() }),
    },
    zod,
    "@getpaseo/plugin": Plugin,
    "@getpaseo/plugin/client/ui": {
      useToast: () => ({ show: vi.fn(), error: vi.fn() }),
      SettingsSection: container,
      SettingsCard: container,
      SettingsRow: container,
      SettingsAction: (props: { label: string; onPress(): void }) => {
        actions.push(props);
        return null;
      },
      SettingsSelect: (props: { disabled: boolean; label: string }) => {
        selections.push(props);
        return null;
      },
      SettingsSwitch: (props: (typeof switches)[number]) => {
        switches.push(props);
        return React.createElement("span", null, props.label);
      },
    },
    "react/jsx-runtime": JSX,
    "react-native": ReactNative,
    "@getpaseo/plugin/client": {
      defineTranslations: () => ({ message: (key: string) => key }),
      useSettings: (definition: { id: string }) => {
        if (definition.id === projectTreeSettings.id) {
          return {
            status: "ready",
            values: projectTreeSettings.schema.parse({ enabled: false }),
            revision: "tree-revision",
            saving: false,
            saveError: null,
            save: saveProjectTree,
          };
        }
        if (definition.id === sessionTitleSettings.id) {
          return {
            status: "ready",
            values: sessionTitleSettings.schema.parse({ enabled: false }),
            revision: "title-revision",
            saving: false,
            saveError: null,
            save: vi.fn(),
          };
        }
        return {
          status: "ready",
          values: savedValues,
          revision: "saved-revision",
          saving: false,
          saveError: null,
          save,
        };
      },
      useRpc: () => async () => ({
        ok: false,
        message: "未调用",
        latencyMs: 0,
        endpoint: "",
      }),
      usePaseo: () => {
        throw new Error("Registration must not call a React hook");
      },
    },
    "@getpaseo/plugin/client/react-native": {
      Icon: () => null,
      copyText: vi.fn(async () => {}),
    },
  };
  const factory = (0, eval)(clientBundle!);
  const exports = factory((name: string) => {
    if (!(name in modules)) throw new Error(`Unsupported runtime module: ${name}`);
    return modules[name];
  });
  const remove = vi.fn();
  const release = vi.fn(async () => {});
  const unsubscribe = vi.fn();
  const addTimelineTransformer = vi.fn(() => vi.fn());
  const addTimelineRenderer = vi.fn((_renderer: { kind: string }) => vi.fn());
  const addFilePanel = vi.fn(() => vi.fn());
  const addComposerPill = vi.fn((pill) => {
    expect(typeof pill.button.icon).toBe("function");
    return { remove, update: vi.fn() };
  });
  const quickRemove = vi.fn();
  const quickPills = vi.fn((_pill: unknown) => ({ remove: quickRemove, update: vi.fn() }));
  const archivePills = vi.fn((_pill: unknown) => ({ remove: vi.fn(), update: vi.fn() }));
  const removeSettings = vi.fn();
  const addSettingsScreen = vi.fn(
    (_entry: { id: string; title: string; icon: string; Component: (props: any) => any }) =>
      removeSettings,
  );
  const addSlashCommand = vi.fn((_command: { description: string }) => vi.fn());
  const removeComposerItem = vi.fn();
  const removeBotQuestions = vi.fn();
  const addComposerItem = vi.fn((item: { id: string; Component: unknown }) =>
    item.id === "bot-quick-questions" ? removeBotQuestions : removeComposerItem,
  );
  const cleanup = exports.default({
    addScreen: vi.fn(() => vi.fn()),
    addFilePanel,
    addSidebarHeaderItem: vi.fn(() => vi.fn()),
    addWorkspacePanel: vi.fn(() => vi.fn()),
    addHeaderButton: vi.fn(() => ({ remove: vi.fn(), update: vi.fn() })),
    addCommandCenterItem: vi.fn(() => vi.fn()),
    openSettings: vi.fn(),
    addSettingsScreen,
    rpc: vi.fn(async () => ({
      status: "ready",
      values: enabledValues,
      revision: "1",
    })),
    paseo: {
      agents: {
        subscribe: () => unsubscribe,
        list: async () => ({
          entries: [
            { agent: { id: "active", workspaceId: "workspace", archivedAt: null } },
            { agent: { id: "archived", workspaceId: "workspace", archivedAt: "2026-10-06" } },
          ],
          subscription: {
            release,
            subscribe: vi.fn((observer) =>
              observer.snapshot({
                entries: [{ agent: { id: "active", workspaceId: "workspace", archivedAt: null } }],
                pageInfo: { nextCursor: null },
              }),
            ),
          },
          pageInfo: { nextCursor: null },
        }),
      },
    },
    addTimelineTransformer,
    addTimelineRenderer,
    addComposerPill: (pill: { id: string }) =>
      pill.id.startsWith("quick-questions-")
        ? quickPills(pill)
        : pill.id.startsWith("session-archive-")
          ? archivePills(pill)
          : addComposerPill(pill),
    addSlashCommand,
    addComposerItem,
  });
  const flushAsync = () => new Promise<void>((resolve) => setImmediate(resolve));
  // Markdown 查找预览、归档新建等受开关控制的贡献点在设置下发后才挂载。
  await flushAsync();
  await flushAsync();
  expect(addFilePanel).toHaveBeenCalledWith(
    expect.objectContaining({ id: "markdown-find", title: "Markdown 查找预览" }),
  );
  expect(archivePills).toHaveBeenCalledWith(
    expect.objectContaining({
      agentId: "active",
      button: expect.objectContaining({ label: "归档新建" }),
    }),
  );
  expect(addComposerPill).toHaveBeenCalledTimes(1);
  expect(addComposerPill.mock.calls[0]![0].agentId).toBe("active");
  // 输入框旁不再有分支入口；分支会话的平铺渲染器始终注册。
  expect(addTimelineRenderer).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "branch-message", version: 1 }),
  );
  expect(addTimelineRenderer).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "branch-marker", version: 1 }),
  );
  expect(addTimelineTransformer).toHaveBeenCalledWith(expect.objectContaining({ id: "proposals" }));
  expect(addTimelineRenderer).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "interaction-reference" }),
  );
  expect(addSettingsScreen).toHaveBeenCalledTimes(1);
  expect(addSettingsScreen).toHaveBeenCalledWith(
    expect.objectContaining({ id: "toolkit-settings", title: "Toolkit 设置", icon: "Settings" }),
  );
  expect(clientBundle).not.toContain("对话增强");
  expect(clientBundle).not.toContain("复制回答");
  const settingsRegistration = addSettingsScreen.mock.calls[0]![0];
  const page = settingsRegistration.Component({});
  const SettingsPage = settingsRegistration.Component;
  const markup = renderToStaticMarkup(
    React.createElement(SettingsPage, {
      theme: { colors: { foreground: "white", foregroundMuted: "gray", statusDanger: "red" } },
      host: { id: "host", label: "Local" },
      layout: { compact: false },
    }),
  );
  expect(markup).toContain(`Toolkit v${TOOLKIT_VERSION}`);
  expect(markup).toContain("概览");
  expect(markup).toContain("全部功能的状态与快捷开关");

  // 渲染对话与输入 Tab
  const chatMarkup = renderToStaticMarkup(
    React.createElement(SettingsPage, {
      theme: { colors: { foreground: "white", foregroundMuted: "gray", statusDanger: "red" } },
      host: { id: "host", label: "Local" },
      layout: { compact: false },
      initialTab: "conversation",
    }),
  );
  expect(chatMarkup).toContain("吸顶提问");
  expect(chatMarkup).toContain("只读消息保护");
  expect(chatMarkup).toContain("运行中边框");
  expect(chatMarkup).toContain("主机印章");
  expect(chatMarkup).toContain("Markdown 查找预览");
  expect(chatMarkup).not.toContain("紧凑活动总开关");
  expect(chatMarkup).not.toContain("Mermaid 交互图表");

  for (const platform of ["ios", "android"]) {
    const start = switches.length;
    renderToStaticMarkup(
      React.createElement(SettingsPage, {
        theme: { colors: { foreground: "white", foregroundMuted: "gray", statusDanger: "red" } },
        host: { id: "host", label: "Local" },
        layout: { compact: true, platform },
        initialTab: "conversation",
      }),
    );
    expect(
      switches
        .slice(start)
        .filter((item) => item.disabled)
        .map((item) => item.label),
    ).toEqual([
      "吸顶提问",
      "只读消息保护",
      "运行中边框",
      "主机印章",
      "输入框预测",
      "归档新建",
      "Fork对话（过渡）",
    ]);
  }

  const defaults = chatViewSettings.schema.parse({});
  expect(defaults.language).toBe("zh-CN");
  expect(defaults.compactEnabled).toBe(true);
  expect(defaults.enhanceEnabled).toBe(true);
  expect(quickPills).toHaveBeenCalledTimes(1);
  page.props.onSettingsChange({ ...enabledValues, quickQuestionsEnabled: false });
  expect(quickRemove).toHaveBeenCalledTimes(1);
  expect(removeBotQuestions).toHaveBeenCalledOnce();
  page.props.onSettingsChange(enabledValues);
  expect(quickPills).toHaveBeenCalledTimes(2);
  // 快捷提问固定排在吸顶提问之前：重新启用时吸顶 pill 撤下后按顺序重新挂回。
  expect(remove).toHaveBeenCalledOnce();
  expect(addComposerPill).toHaveBeenCalledTimes(2);
  page.props.onSettingsChange({ ...enabledValues, stickyEnabled: false });
  expect(remove).toHaveBeenCalledTimes(2);
  page.props.onSettingsChange({ ...enabledValues, stickyEnabled: false });
  expect(remove).toHaveBeenCalledTimes(2);
  page.props.onSettingsChange(enabledValues);
  expect(addComposerPill).toHaveBeenCalledTimes(3);
  page.props.onSettingsChange({ ...enabledValues, enhanceEnabled: true });
  await flushAsync();
  expect(addComposerPill).toHaveBeenCalledTimes(3);
  expect(addComposerItem).toHaveBeenCalledWith({
    id: "enhance-prompt",
    Component: expect.any(Function),
  });
  expect(addComposerItem).toHaveBeenCalledWith({
    id: "bot-quick-questions",
    Component: expect.any(Function),
  });
  expect(addSlashCommand).toHaveBeenCalledTimes(3);
  expect(addSlashCommand).toHaveBeenCalledWith(expect.objectContaining({ name: "learn" }));
  expect(addSlashCommand).toHaveBeenCalledWith(expect.objectContaining({ name: "session-title" }));
  const removedItemsBefore = removeComposerItem.mock.calls.length;
  const addedItemsBefore = addComposerItem.mock.calls.length;
  page.props.onSettingsChange({ ...enabledValues, enhanceEnabled: false });
  await flushAsync();
  // 提示词增强的输入框项常驻，开关只切换其内部可见性，不重复注册或卸载。
  expect(removeComposerItem).toHaveBeenCalledTimes(removedItemsBefore);
  expect(addComposerItem).toHaveBeenCalledTimes(addedItemsBefore);
  expect(addComposerPill).toHaveBeenCalledTimes(3);
  // Everything registered in the old language is registered again in the new one: the settings
  // screen's title, the composer pill and the slash command.
  const pillsBefore = addComposerPill.mock.calls.length;
  const commandsBefore = addSlashCommand.mock.calls.length;
  page.props.onSettingsChange({ ...enabledValues, language: "en-US" });
  await flushAsync();
  expect(addFilePanel).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: "markdown-find", title: "Markdown find preview" }),
  );
  const englishWorkbench = renderToStaticMarkup(
    React.createElement(SettingsPage, {
      theme: { colors: { foreground: "white", foregroundMuted: "gray", statusDanger: "red" } },
      host: { id: "host", label: "Local" },
      layout: { compact: true, platform: "web" },
      initialTab: "workbench",
    }),
  );
  expect(englishWorkbench).toContain("classic sidebar");
  expect(englishWorkbench).not.toContain("建议仅在");
  expect(addSettingsScreen).toHaveBeenCalledTimes(2);
  expect(addSettingsScreen.mock.calls.slice(1).map(([entry]) => entry.title)).toEqual([
    "Toolkit Settings",
  ]);
  expect(removeSettings).toHaveBeenCalledTimes(1);
  expect(addComposerPill.mock.calls.slice(pillsBefore).map(([pill]) => pill.button.title)).toEqual([
    "Sticky Questions",
  ]);
  expect(
    addSlashCommand.mock.calls.slice(commandsBefore).map(([command]) => command.description),
  ).toEqual(["Generate a title from the conversation"]);
  // 分支会话的渲染器先于机器人注册，按 kind 定位机器人首个渲染器。
  const botRenderer = addTimelineRenderer.mock.calls.findIndex(
    ([renderer]) => (renderer as { kind: string }).kind === "proposal",
  );
  const removeBots = addTimelineRenderer.mock.results[botRenderer]!.value;
  page.props.onSettingsChange({ ...enabledValues, language: "en-US", botsEnabled: false });
  await flushAsync();
  expect(removeBots).toHaveBeenCalledOnce();
  page.props.onSettingsChange({ ...enabledValues, language: "en-US", botsEnabled: true });
  await flushAsync();
  expect(addTimelineRenderer.mock.results.length).toBeGreaterThan(6);
  await cleanup();
  // 分支渲染器始终注册，只在整体卸载时释放。
  for (const index of [0, 1]) {
    const kind = (addTimelineRenderer.mock.calls[index]![0] as { kind: string }).kind;
    expect(kind.startsWith("branch-")).toBe(true);
    expect(addTimelineRenderer.mock.results[index]!.value).toHaveBeenCalledOnce();
  }
  // sticky remounted behind re-enabled quick questions, removed on disable, removed again for the
  // new language, then removed once more on cleanup. The composer item was already released when
  // enhancement was disabled.
  expect(remove).toHaveBeenCalledTimes(4);
  expect(removeSettings).toHaveBeenCalledTimes(2);
  expect(unsubscribe).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
}, 30_000);
