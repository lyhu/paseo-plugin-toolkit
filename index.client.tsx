import { cleanupAll } from "./shared/core/cleanup";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { observeAgents } from "./client/platform/paseo/agent-directory";
import registerBots from "./client/bots/register";
import { registerBranchChat } from "./client/branch-chat/register";
import { createReplyBranch } from "./client/branch-chat/reply-dom";
import { registerComposerPrediction } from "./client/composer-prediction/register";
import { registerDshPlanModeDefaultOff } from "./client/dsh-plan-mode";
import { subscribeLocale, tr } from "./client/platform/i18n";
import { registerMarkdownFindPanel } from "./client/markdown-find/register";
import { registerProjectTree } from "./client/project-tree/register";
import { registerQuickQuestions } from "./client/quick-questions/register";
import { registerRunningBorder } from "./client/running-border/register";
import { registerHostSeal } from "./client/host-seal/register";
import { registerExplorerRail } from "./client/explorer-rail/register";
import { createFeatureController, createSerialQueue } from "./client/runtime/feature-controller";
import { createToggleRegistration } from "./client/runtime/toggle-registration";
import { registerSessionTitle } from "./client/session-title/register";
import { ToolkitSettingsScreen } from "./client/settings";
import { installTooltips } from "./client/ui/tooltip";
import { configureEntryMarks } from "./client/entry-color/store";

export default function contribute(client: PluginClientContext) {
  // 全局安装 Tooltip：即使 botsEnabled === false，项目侧栏等处仍正常生效。
  const removeTooltips = installTooltips();
  // 条目颜色标记：绑定当前客户端的设置 RPC 并读取初始标记，供三个视图共享。
  const disposeEntryMarks = configureEntryMarks(client);
  const projectTree = registerProjectTree(client);
  // 以下贡献点均由 Toolkit 设置中的开关控制，初始未挂载，等待设置下发。
  const markdownFind = createToggleRegistration(() => registerMarkdownFindPanel(client));
  const runningBorder = createToggleRegistration(() => registerRunningBorder(client));
  const hostSeal = createToggleRegistration(() => registerHostSeal(client));
  const composerPrediction = createToggleRegistration(() => registerComposerPrediction(client));
  // 右侧活动栏读取「会话列表面板」开关决定是否显示「会话」入口。
  let sessionListEnabled = true;
  const explorerRail = createToggleRegistration(() =>
    registerExplorerRail(client, { sessionList: () => sessionListEnabled }),
  );
  const questions = registerQuickQuestions(client);
  const titles = registerSessionTitle(client);
  // 分支对话的时间线渲染器始终注册，保证已有分支始终平铺显示。
  const branch = registerBranchChat(client);
  // 过渡方案 A2：Fork对话（网页 DOM 注入），独立开关，上游回复操作接口可用后移除。
  const replyBranch = createReplyBranch(client);
  const dshPlanModeDefaultOff = createToggleRegistration(() =>
    registerDshPlanModeDefaultOff(client),
  );
  const lifecycleQueue = createSerialQueue();
  let disposed = false;
  let disposeBots: ReturnType<typeof registerBots> | undefined;

  const features = createFeatureController(client, (values) => {
    if (disposed) return;
    questions.setEnabled(values.quickQuestionsEnabled);
    markdownFind.setEnabled(values.markdownFindEnabled);
    runningBorder.setEnabled(values.runningBorderEnabled);
    hostSeal.setEnabled(values.hostSealEnabled);
    composerPrediction.setEnabled(values.composerPredictionEnabled);
    const sessionListChanged = sessionListEnabled !== values.sessionListEnabled;
    sessionListEnabled = values.sessionListEnabled;
    explorerRail.setEnabled(values.explorerRailEnabled);
    if (sessionListChanged) explorerRail.refresh();
    titles.setEnabled({
      sessionList: values.sessionListEnabled,
      archiveNew: values.archiveNewEnabled,
    });
    replyBranch.setEnabled(values.branchFromReplyEnabled);
    dshPlanModeDefaultOff.setEnabled(values.dshPlanModeDefaultOffEnabled);
    lifecycleQueue.enqueue(() => {
      if (disposed) return;
      if (values.botsEnabled) {
        if (!disposeBots) disposeBots = registerBots(client);
        return;
      }
      if (!disposeBots) return;
      const cleanup = disposeBots;
      disposeBots = undefined;
      return cleanup();
    });
  });

  // 复用引用计数共享的 Agent 目录连接分发给各特性域，避免薄壳重复订阅。
  const unobserveAgents = observeAgents(client.paseo, {
    upsert: (agent) => features.registerAgent(agent),
    remove: (id) => features.unregisterAgent(id),
    reset: () => features.resetAgents(),
  });

  const SettingsComponent = (props: PluginSurfaceProps) => (
    <ToolkitSettingsScreen
      {...props}
      onSettingsChange={features.apply}
      onProjectTreeChange={(values) =>
        void projectTree
          .applySettings(values)
          .catch((error) => console.error("工作台设置应用失败", error))
      }
      onOpenScreen={(input) => client.openScreen(input)}
    />
  );

  const addSettings = () =>
    client.addSettingsScreen({
      id: "toolkit-settings",
      title: tr("Toolkit 设置"),
      icon: "Settings",
      Component: SettingsComponent,
    });

  let removeSettings: (() => void | Promise<void>) | undefined = addSettings();
  const unsubscribeLocale = subscribeLocale(() => {
    if (disposed) return;
    // 注册期文案（文件面板标题等）随语言重建。
    markdownFind.refresh();
    runningBorder.refresh();
    hostSeal.refresh();
    composerPrediction.refresh();
    lifecycleQueue.enqueue(async () => {
      if (disposed) return;
      const previous = removeSettings;
      removeSettings = undefined;
      try {
        await previous?.();
      } finally {
        if (!disposed) removeSettings = addSettings();
      }
    });
  });

  return async () => {
    if (disposed) return;
    disposed = true;
    // 最先同步解除语言订阅，阻断后续重入；随后停用事件源并等待串行队列排空。
    await cleanupAll(
      unsubscribeLocale,
      unobserveAgents,
      () => features.cleanup(),
      () => lifecycleQueue.flush(),
      () => disposeBots?.(),
      () => titles.dispose(),
      () => branch.dispose(),
      () => replyBranch.dispose(),
      () => dshPlanModeDefaultOff.dispose(),
      () => removeSettings?.(),
      () => projectTree.dispose(),
      () => markdownFind.dispose(),
      () => runningBorder.dispose(),
      () => hostSeal.dispose(),
      () => composerPrediction.dispose(),
      () => explorerRail.dispose(),
      () => questions.dispose(),
      () => disposeEntryMarks(),
      removeTooltips,
    );
  };
}
