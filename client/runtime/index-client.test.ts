import { afterEach, expect, it, vi } from "vitest";
import { chatViewSettings } from "../../shared/settings/plugin";

const mocks = vi.hoisted(() => {
  const events: string[] = [];
  let settingsCallback: ((values: unknown) => void) | undefined;
  let localeCallback: (() => void) | undefined;
  const unsubscribeLocale = vi.fn(() => {
    events.push("unsubscribe-locale");
    localeCallback = undefined;
  });
  const removeTooltips = vi.fn(() => {
    events.push("remove-tooltips");
  });
  const installTooltips = vi.fn(() => {
    events.push("install-tooltips");
    return removeTooltips;
  });
  const featuresCleanup = vi.fn(() => {
    events.push("features-cleanup");
  });
  const unobserveAgents = vi.fn(() => {
    events.push("unobserve-agents");
  });
  const botsDisposeImpl = { current: () => Promise.resolve() };
  const registerBots = vi.fn(() => {
    events.push("bots-register");
    return () => {
      events.push("bots-dispose-start");
      return botsDisposeImpl.current().then(() => {
        events.push("bots-dispose-end");
      });
    };
  });
  const settingsRemoveImpl = { current: (): void | Promise<void> => undefined };
  let settingsSeq = 0;
  const addSettingsScreen = vi.fn(() => {
    const id = ++settingsSeq;
    events.push(`settings-add-${id}`);
    return () => {
      events.push(`settings-remove-start-${id}`);
      const res = settingsRemoveImpl.current();
      if (res && typeof res.then === "function") {
        return res.then(() => {
          events.push(`settings-remove-end-${id}`);
        });
      }
      events.push(`settings-remove-end-${id}`);
    };
  });
  return {
    events,
    getSettingsCallback: () => settingsCallback,
    setSettingsCallback: (cb: ((values: unknown) => void) | undefined) => {
      settingsCallback = cb;
    },
    getLocaleCallback: () => localeCallback,
    setLocaleCallback: (cb: (() => void) | undefined) => {
      localeCallback = cb;
    },
    unsubscribeLocale,
    removeTooltips,
    installTooltips,
    featuresCleanup,
    unobserveAgents,
    botsDisposeImpl,
    registerBots,
    settingsRemoveImpl,
    addSettingsScreen,
    reset() {
      events.length = 0;
      settingsCallback = undefined;
      localeCallback = undefined;
      settingsSeq = 0;
      botsDisposeImpl.current = () => Promise.resolve();
      settingsRemoveImpl.current = () => undefined;
      vi.clearAllMocks();
    },
  };
});

vi.mock("react-native", () => ({ Platform: { OS: "web" }, View: () => null }));
vi.mock("../compact/register", () => ({
  createCompactActivity: () => ({ apply: vi.fn(), dispose: vi.fn() }),
}));
vi.mock("../chat-view/sticky", () => ({
  createStickyDomain: () => ({
    settingKey: "stickyEnabled",
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  }),
}));
vi.mock("../prompt-enhancement", () => ({
  createEnhanceDomain: () => ({
    settingKey: "enhanceEnabled",
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  }),
}));
vi.mock("../chat-view/readonly", () => ({
  createReadonlyDomain: () => ({
    settingKey: "readonlyMessagesEnabled",
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  }),
}));
vi.mock("../ui/tooltip", () => ({ installTooltips: mocks.installTooltips }));
vi.mock("../platform/paseo/agent-directory", () => ({
  observeAgents: vi.fn(() => mocks.unobserveAgents),
}));
vi.mock("../project-tree/register", () => ({
  registerProjectTree: vi.fn(() => ({
    applySettings: vi.fn(),
    dispose: () => {
      mocks.events.push("project-tree-dispose");
    },
  })),
}));
vi.mock("../quick-questions/register", () => ({
  registerQuickQuestions: vi.fn(() => ({
    setEnabled: vi.fn(),
    dispose: () => {
      mocks.events.push("quick-questions-dispose");
    },
  })),
}));
vi.mock("../session-title/register", () => ({
  registerSessionTitle: vi.fn(() => ({
    setEnabled: vi.fn(),
    dispose: () => {
      mocks.events.push("session-title-dispose");
    },
  })),
}));
vi.mock("../markdown-find/register", () => ({
  registerMarkdownFindPanel: vi.fn(() => vi.fn()),
}));
vi.mock("../branch-chat/reply-dom", () => ({
  createReplyBranch: vi.fn(() => ({
    setEnabled: vi.fn(),
    dispose: () => {
      mocks.events.push("reply-branch-dispose");
    },
  })),
}));
vi.mock("../branch-chat/register", () => ({
  registerBranchChat: vi.fn(() => ({
    dispose: () => {
      mocks.events.push("branch-chat-dispose");
    },
  })),
}));
vi.mock("../running-border/register", () => ({
  registerRunningBorder: vi.fn(() => vi.fn()),
}));
vi.mock("../host-seal/register", () => ({
  registerHostSeal: vi.fn(() => vi.fn()),
}));
vi.mock("../dsh-plan-mode", () => ({
  registerDshPlanModeDefaultOff: vi.fn(() => vi.fn()),
}));
vi.mock("../bots/register", () => ({
  default: mocks.registerBots,
}));
vi.mock("../settings", () => ({
  ToolkitSettingsScreen: () => null,
}));
vi.mock("../platform/i18n", () => ({
  tr: (text: string) => text,
  subscribeLocale: vi.fn((cb: () => void) => {
    mocks.setLocaleCallback(cb);
    return mocks.unsubscribeLocale;
  }),
}));
vi.mock("./feature-controller", async () => {
  const actual =
    await vi.importActual<typeof import("./feature-controller")>("./feature-controller");
  return {
    ...actual,
    createFeatureController: vi.fn(
      (_client: unknown, onSettingsChange: (values: unknown) => void) => {
        mocks.setSettingsCallback(onSettingsChange);
        return {
          apply: onSettingsChange,
          registerAgent: vi.fn(),
          unregisterAgent: vi.fn(),
          cleanup: mocks.featuresCleanup,
        };
      },
    ),
  };
});

import contribute from "../../index.client";

afterEach(() => {
  mocks.reset();
});

it("全局安装 Tooltip，即使 botsEnabled 为 false 也保持生效直至总 dispose", async () => {
  const dispose = contribute({
    paseo: {},
    addSettingsScreen: mocks.addSettingsScreen,
  } as never);
  const defaults = chatViewSettings.schema.parse({});
  mocks.getSettingsCallback()?.({ ...defaults, botsEnabled: false });

  expect(mocks.installTooltips).toHaveBeenCalledOnce();
  expect(mocks.registerBots).not.toHaveBeenCalled();
  expect(mocks.removeTooltips).not.toHaveBeenCalled();

  await dispose();
  expect(mocks.removeTooltips).toHaveBeenCalledOnce();
});

it("串行化异步 botsEnabled 切换与语言变更重建设置页，并在 dispose 时最先阻断重入", async () => {
  let releaseBotsDispose!: () => void;
  mocks.botsDisposeImpl.current = () =>
    new Promise<void>((resolve) => {
      releaseBotsDispose = resolve;
    });

  const dispose = contribute({
    paseo: {},
    addSettingsScreen: mocks.addSettingsScreen,
  } as never);
  const defaults = chatViewSettings.schema.parse({});

  // 启动 Bots
  mocks.getSettingsCallback()?.({ ...defaults, botsEnabled: true });
  expect(mocks.registerBots).toHaveBeenCalledTimes(1);

  // 关闭 Bots（挂起中），紧接着重新开启 Bots 与切换语言重建设置页
  mocks.getSettingsCallback()?.({ ...defaults, botsEnabled: false });
  mocks.getSettingsCallback()?.({ ...defaults, botsEnabled: true });
  const localeTrigger = mocks.getLocaleCallback();
  localeTrigger?.();

  // 在第一次 disposeBots 尚未完成前，绝不能启动第二次 registerBots 或重建设置页
  expect(mocks.events).toEqual([
    "install-tooltips",
    "settings-add-1",
    "bots-register",
    "bots-dispose-start",
  ]);

  releaseBotsDispose();
  await new Promise((resolve) => setTimeout(resolve, 0));

  // 严格按照 FIFO 顺序完成：dispose-end -> bots-register -> settings-remove-1 -> settings-add-2
  expect(mocks.events).toEqual([
    "install-tooltips",
    "settings-add-1",
    "bots-register",
    "bots-dispose-start",
    "bots-dispose-end",
    "bots-register",
    "settings-remove-start-1",
    "settings-remove-end-1",
    "settings-add-2",
  ]);

  // 再次挂起 disposeBots，然后触发总 dispose，验证最先同步 unsubscribeLocale 且等待清理完成
  let releaseFinalBots!: () => void;
  mocks.botsDisposeImpl.current = () =>
    new Promise<void>((resolve) => {
      releaseFinalBots = resolve;
    });
  mocks.getSettingsCallback()?.({ ...defaults, botsEnabled: false });
  mocks.events.length = 0;

  const disposePromise = dispose();
  // 总 dispose 同步调用了 unsubscribeLocale / unobserveAgents / features.cleanup
  expect(mocks.events).toEqual(["unsubscribe-locale", "unobserve-agents", "features-cleanup"]);
  // 此时尝试重入触发语言变更或重新打开 Bots，必须被忽略
  localeTrigger?.();
  mocks.getSettingsCallback()?.({ ...defaults, botsEnabled: true });

  releaseFinalBots();
  await disposePromise;

  expect(mocks.events).toEqual([
    "unsubscribe-locale",
    "unobserve-agents",
    "features-cleanup",
    "bots-dispose-end",
    "session-title-dispose",
    "branch-chat-dispose",
    "reply-branch-dispose",
    "settings-remove-start-2",
    "settings-remove-end-2",
    "project-tree-dispose",
    "quick-questions-dispose",
    "remove-tooltips",
  ]);
  expect(mocks.registerBots).toHaveBeenCalledTimes(2);
  expect(mocks.addSettingsScreen).toHaveBeenCalledTimes(2);
});

it("按 Toolkit 开关挂载 / 卸载 Markdown 查找预览、运行中边框、主机印章与会话标题贡献点", async () => {
  const { registerMarkdownFindPanel } = await import("../markdown-find/register");
  const { registerRunningBorder } = await import("../running-border/register");
  const { registerHostSeal } = await import("../host-seal/register");
  const { registerSessionTitle } = await import("../session-title/register");
  const { registerBranchChat } = await import("../branch-chat/register");
  const { createReplyBranch } = await import("../branch-chat/reply-dom");
  const dispose = contribute({
    paseo: {},
    addSettingsScreen: mocks.addSettingsScreen,
  } as never);
  // 设置下发前不挂载任何受开关控制的贡献点。
  expect(registerMarkdownFindPanel).not.toHaveBeenCalled();
  expect(registerRunningBorder).not.toHaveBeenCalled();
  expect(registerHostSeal).not.toHaveBeenCalled();

  const defaults = chatViewSettings.schema.parse({});
  mocks.getSettingsCallback()?.(defaults);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(registerMarkdownFindPanel).toHaveBeenCalledOnce();
  expect(registerRunningBorder).toHaveBeenCalledOnce();
  expect(registerHostSeal).toHaveBeenCalledOnce();
  const titles = vi.mocked(registerSessionTitle).mock.results[0]!.value as {
    setEnabled: ReturnType<typeof vi.fn>;
  };
  expect(titles.setEnabled).toHaveBeenLastCalledWith({ sessionList: true, archiveNew: true });
  expect(registerBranchChat).toHaveBeenCalledOnce();
  const replyBranch = vi.mocked(createReplyBranch).mock.results[0]!.value as {
    setEnabled: ReturnType<typeof vi.fn>;
  };
  expect(replyBranch.setEnabled).toHaveBeenLastCalledWith(true);
  // 机器人默认关闭。
  expect(mocks.registerBots).not.toHaveBeenCalled();

  const removeMarkdown = vi.mocked(registerMarkdownFindPanel).mock.results[0]!.value as () => void;
  const removeBorder = vi.mocked(registerRunningBorder).mock.results[0]!.value as () => void;
  const removeSeal = vi.mocked(registerHostSeal).mock.results[0]!.value as () => void;
  mocks.getSettingsCallback()?.({
    ...defaults,
    markdownFindEnabled: false,
    runningBorderEnabled: false,
    hostSealEnabled: false,
    sessionListEnabled: false,
    archiveNewEnabled: false,
    branchFromReplyEnabled: false,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(removeMarkdown).toHaveBeenCalledOnce();
  expect(removeBorder).toHaveBeenCalledOnce();
  expect(removeSeal).toHaveBeenCalledOnce();
  expect(titles.setEnabled).toHaveBeenLastCalledWith({ sessionList: false, archiveNew: false });
  // 关闭 A2 只移除回复旁按钮，平铺渲染器保持注册。
  expect(replyBranch.setEnabled).toHaveBeenLastCalledWith(false);

  await dispose();
  expect(registerMarkdownFindPanel).toHaveBeenCalledOnce();
});

it("语言切换注销回执失败时重挂设置，随后卸载异常仍清理其余资源", async () => {
  const dispose = contribute({ paseo: {}, addSettingsScreen: mocks.addSettingsScreen } as never);
  mocks.settingsRemoveImpl.current = () => Promise.reject(new Error("注销失败"));
  mocks.getLocaleCallback()?.();
  await new Promise((r) => setTimeout(r, 5));
  expect(mocks.addSettingsScreen).toHaveBeenCalledTimes(2);
  await expect(dispose()).rejects.toThrow();
  expect(mocks.removeTooltips).toHaveBeenCalledOnce();
  expect(mocks.events).toContain("quick-questions-dispose");
});
