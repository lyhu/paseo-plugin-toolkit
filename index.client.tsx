import { tr } from "./client/i18n";
import { subscribeLocale } from "./client/chat-view/locale";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { registerQuickQuestions } from "./client/quick-questions/register";
import { registerChatView } from "./client/chat-view/register";
import { registerProjectTree } from "./client/project-tree/register";
import { registerSessionTitle } from "./client/session-title/register";
import { ToolkitSettingsScreen } from "./client/settings";
import registerBots from "./client/bots/register";

export default function contribute(client: PluginClientContext) {
  const removeProjectTree = registerProjectTree(client);
  const questions = registerQuickQuestions(client);
  let disposeBots: ReturnType<typeof registerBots> | undefined;
  const chat = registerChatView(client, (values) => {
    questions.setEnabled(values.quickQuestionsEnabled);
    if (values.botsEnabled) disposeBots ??= registerBots(client);
    else {
      void disposeBots?.();
      disposeBots = undefined;
    }
  });

  const SettingsComponent = (props: PluginSurfaceProps) => (
    <ToolkitSettingsScreen {...props} onSettingsChange={chat.apply} />
  );

  const addSettings = () =>
    client.addSettingsScreen({
      id: "toolkit-settings",
      title: tr("Toolkit 设置"),
      icon: "Settings",
      Component: SettingsComponent,
    });

  let removeSettings = addSettings();
  const unsubscribeLocale = subscribeLocale(() => {
    void removeSettings();
    removeSettings = addSettings();
  });

  const removeTitles = registerSessionTitle(client);

  return async () => {
    await chat.dispose();
    await disposeBots?.();
    await removeTitles();
    unsubscribeLocale();
    await removeSettings();
    await removeProjectTree();
    await questions.dispose();
  };
}
