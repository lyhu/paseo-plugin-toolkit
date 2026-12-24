import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { observeAgents } from "./client/agent-directory";
import registerBots from "./client/bots/register";
import { subscribeLocale, tr } from "./client/i18n";
import { registerMarkdownFindPanel } from "./client/markdown/register";
import { registerProjectTree } from "./client/project-tree/register";
import { registerQuickQuestions } from "./client/quick-questions/register";
import { registerRunningBorder } from "./client/running-border/register";
import { createFeatureController, createSerialQueue } from "./client/runtime/feature-controller";
import { createToggleRegistration } from "./client/runtime/toggle-registration";
import { registerSessionTitle } from "./client/session-title/register";
import { ToolkitSettingsScreen } from "./client/settings";
import { installTooltips } from "./client/ui/tooltip";

function isThenable(value: unknown): value is PromiseLike<void> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as PromiseLike<void>).then === "function"
  );
}

export default function contribute(client: PluginClientContext) {
  // 全局安装 Tooltip：即使 botsEnabled === false，项目侧栏等处仍正常生效。
  const removeTooltips = installTooltips();
  const projectTree = registerProjectTree(client);
  // 以下贡献点均由 Toolkit 设置中的开关控制，初始未挂载，等待设置下发。
  const markdownFind = createToggleRegistration(() => registerMarkdownFindPanel(client));
  const runningBorder = createToggleRegistration(() => registerRunningBorder(client));
  const questions = registerQuickQuestions(client);
  const titles = registerSessionTitle(client);
  const lifecycleQueue = createSerialQueue();
  let disposed = false;
  let disposeBots: ReturnType<typeof registerBots> | undefined;

  const features = createFeatureController(client, (values) => {
    if (disposed) return;
    questions.setEnabled(values.quickQuestionsEnabled);
    markdownFind.setEnabled(values.markdownFindEnabled);
    runningBorder.setEnabled(values.runningBorderEnabled);
    titles.setEnabled({
      sessionList: values.sessionListEnabled,
      archiveNew: values.archiveNewEnabled,
    });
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
    lifecycleQueue.enqueue(() => {
      if (disposed) return;
      const previous = removeSettings;
      removeSettings = undefined;
      const removed = previous?.();
      if (isThenable(removed)) {
        return removed.then(() => {
          if (!disposed) removeSettings = addSettings();
        });
      }
      if (!disposed) removeSettings = addSettings();
    });
  });

  return async () => {
    if (disposed) return;
    disposed = true;
    // 最先同步解除语言订阅，阻断后续重入；随后停用事件源并等待串行队列排空。
    unsubscribeLocale();
    unobserveAgents();
    const pendingFeatures = features.cleanup();
    await lifecycleQueue.flush();
    await pendingFeatures;
    const pendingBots = disposeBots;
    disposeBots = undefined;
    await pendingBots?.();
    await titles.dispose();
    const pendingSettings = removeSettings;
    removeSettings = undefined;
    await pendingSettings?.();
    await projectTree.dispose();
    await markdownFind.dispose();
    await runningBorder.dispose();
    await questions.dispose();
    removeTooltips();
  };
}
