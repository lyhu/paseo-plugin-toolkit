import type { PluginCleanup } from "@getpaseo/plugin";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect, type ReactNode } from "react";
import { View } from "react-native";
import { z } from "zod";
import { BotsSurface } from "./BotsSurface";
import { BOT_SCREENS, clearScreenNavigationState, resolveBotScreen } from "./screen-navigation";
import { clearChatActivity } from "./chat-activity";
import { clearCommandCache } from "./chat/Composer";
import { clearOutboxState } from "./chat/session/outbox";
import { resetSessionListStore } from "./chat/session-list-store";
import { clearTimelineCache } from "./chat/timeline-cache";
import { clearReconcileRefresh } from "./data";
import { stopSpeaking } from "./speech";
import { NativeConnectCard } from "./chat/stream/ConnectCard";
import { ProposalCard } from "./chat/stream/ProposalCard";
import { RoutineRunCard } from "./chat/stream/RoutineRunCard";
import { InteractionCard } from "./chat/stream/InteractionCard";
import { InteractionRecovery } from "./chat/stream/InteractionRecovery";
import {
  INTERACTION_CARD,
  InteractionIdSchema,
  InteractionSchema,
  interactionIdOf,
} from "../../shared/bots/interaction";
import { HandoffCard } from "./chat/stream/HandoffCard";
import { HANDOFF_CARD, HandoffCardSchema } from "../../shared/bots/handoff";
import { requestIntent } from "./intent";
import { RoutinesScreen } from "./RoutinesScreen";
import { BackBar } from "./library/parts";
import { useTypeScale } from "../ui/typography";
import { I18nProvider, MESSAGES, useI18n, translate } from "./i18n";
import { installTooltips } from "../ui/tooltip";
import { appSignIns } from "../../shared/bots/apps";
import { BOT_LABEL } from "../../shared/bots/bot";
import { proposalIdOf } from "../../shared/bots/proposals";
import { APP_SIGN_IN_CARD, AppSignInSchema } from "../../shared/bots/rpc/apps";
import { helloRpc } from "../../shared/bots/rpc/core";
import { ROUTINE_RUN_CARD, RoutineRunCardSchema } from "../../shared/bots/rpc/routines";
import { LEARN_COMMAND, learnPrompt } from "../../shared/bots/skills";

/** The plugin's screen, under the id of the sidebar item it replaced so saved links still open it. */
const BOTS_SCREEN = "bots";

function BotsPage(props: {
  props: PluginScreenProps;
  title: string;
  onBack(): void;
  children: ReactNode;
}) {
  // 外壳自带语言上下文，BackBar 文案也能拿到宿主语言。
  return (
    <I18nProvider>
      <BotsPageContent {...props} />
    </I18nProvider>
  );
}

function BotsPageContent({
  props,
  title,
  onBack,
  children,
}: {
  props: PluginScreenProps;
  title: string;
  onBack(): void;
  children: ReactNode;
}) {
  useTypeScale();
  const { locale } = useI18n();
  return (
    <View style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}>
      <BackBar
        colors={props.theme.colors}
        title={translate(locale, title)}
        backLabel={translate(locale, "Back to Bots")}
        onBack={onBack}
      />
      {children}
    </View>
  );
}

/** 屏幕标题统一取自宿主的 screens.* 消息目录。 */
function registerBotScreen(client: PluginClientContext, definition: (typeof BOT_SCREENS)[number]) {
  const { id, titleKey } = definition;
  function BotScreenPage(props: PluginScreenProps) {
    const screen = resolveBotScreen(id, props.params);
    return (
      <BotsSurface
        key={`${props.host.id}:${screen}`}
        {...props}
        screen={screen}
        openScreen={(input) => client.openScreen(input)}
      />
    );
  }
  return client.addScreen({
    id,
    title: (params) =>
      resolveBotScreen(id, params) === "bots"
        ? MESSAGES.message("screens.bots")
        : params.title || MESSAGES.message(titleKey),
    Component: BotScreenPage,
  });
}

/** 时间线卡片用 I18nProvider 包一层，宿主渲染时也能拿到语言。 */
function localized(node: ReactNode) {
  return <I18nProvider>{node}</I18nProvider>;
}

export default function contribute(client: PluginClientContext) {
  // Hands the daemon side its Paseo API so bot routines can run.
  void client.rpc(helloRpc, {}).catch(() => {});
  const cleanups: PluginCleanup[] = [installTooltips()];
  for (const screen of BOT_SCREENS) {
    cleanups.push(registerBotScreen(client, screen));
  }
  const backToBots = () => client.openScreen({ screenId: BOTS_SCREEN });
  // Existing open tabs/bookmarks from the removed settings page return to Bots.
  function PreviousSettingsRoute() {
    useEffect(() => {
      void backToBots();
    }, []);
    return null;
  }
  cleanups.push(
    client.addScreen({
      id: "bot-preferences",
      title: MESSAGES.message("screens.bots"),
      Component: PreviousSettingsRoute,
    }),
  );
  cleanups.push(
    client.addScreen({
      id: "bot-routines",
      title: MESSAGES.message("screens.routines"),
      Component: (props) => (
        <BotsPage props={props} title="Routines" onBack={backToBots}>
          <RoutinesScreen {...props} openScreen={(input) => client.openScreen(input)} />
        </BotsPage>
      ),
    }),
  );
  cleanups.push(
    client.addCommandCenterItem({
      id: "open-bots",
      title: MESSAGES.message("command.openBots"),
      icon: "Bot",
      keywords: ["bot", "assistant", "persona", "机器人", "助手"],
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: BOTS_SCREEN });
      },
    }),
  );
  cleanups.push(
    client.addCommandCenterItem({
      id: "new-bot",
      title: MESSAGES.message("command.newBot"),
      icon: "Plus",
      keywords: ["bot", "create", "assistant", "机器人", "新建", "助手"],
      context: "global",
      onSelect({ openScreen }) {
        requestIntent({ kind: "new-bot" });
        openScreen({ screenId: BOTS_SCREEN });
      },
    }),
  );
  // Bot chats opened in Paseo's own agent view get the same /learn and skill cards.
  cleanups.push(
    client.addSlashCommand({
      ...LEARN_COMMAND,
      context: "agent",
      async onSubmit({ agent, args, paseo }) {
        if (!agent.labels[BOT_LABEL]) throw new Error("/learn works in bot chats.");
        await paseo.agents.ref(agent.id).send(learnPrompt(args));
      },
    }),
  );
  cleanups.push(
    client.addTimelineTransformer({
      id: "proposals",
      query: { itemType: "tool_call" },
      transform({ item }) {
        const proposalId = proposalIdOf(item);
        return proposalId
          ? { items: [{ type: "plugin", kind: "proposal", version: 1, data: { proposalId } }] }
          : undefined;
      },
    }),
  );
  cleanups.push(
    client.addTimelineRenderer({
      kind: "proposal",
      version: 1,
      schema: z.object({ proposalId: z.string() }),
      Component: ({ item, theme, layout }) =>
        localized(
          <ProposalCard
            colors={theme.colors}
            compact={layout.compact}
            proposalId={item.data.proposalId}
          />,
        ),
    }),
  );
  // A bot's request to connect an app, in Paseo's view too.
  cleanups.push(
    client.addTimelineTransformer({
      id: "app-sign-ins",
      query: { itemType: "tool_call" },
      transform({ item }) {
        const signIns = appSignIns(item);
        return signIns.length
          ? { items: signIns.map((data) => ({ type: "plugin", ...APP_SIGN_IN_CARD, data })) }
          : undefined;
      },
    }),
  );
  cleanups.push(
    client.addTimelineRenderer({
      ...APP_SIGN_IN_CARD,
      schema: AppSignInSchema,
      Component: ({ item, agentId, timestamp, theme }) =>
        localized(
          <NativeConnectCard
            colors={theme.colors}
            signIn={item.data}
            since={timestamp.getTime()}
            agentId={agentId}
          />,
        ),
    }),
  );
  // A routine's results chat opened in Paseo's view shows its run cards too (no navigation there).
  cleanups.push(
    client.addTimelineRenderer({
      ...ROUTINE_RUN_CARD,
      schema: RoutineRunCardSchema,
      Component: ({ item, theme }) =>
        localized(<RoutineRunCard colors={theme.colors} card={item.data} />),
    }),
  );
  cleanups.push(
    client.addTimelineRenderer({
      ...INTERACTION_CARD,
      schema: InteractionSchema,
      Component: ({ item, theme, layout }) =>
        localized(
          <InteractionCard colors={theme.colors} compact={layout.compact} initial={item.data} />,
        ),
    }),
  );
  cleanups.push(
    client.addTimelineTransformer({
      id: "interactive-card-recovery",
      query: { itemType: "tool_call" },
      transform({ item }) {
        const id = interactionIdOf(item);
        return id
          ? { items: [{ type: "plugin", kind: "interaction-reference", version: 1, data: { id } }] }
          : undefined;
      },
    }),
  );
  cleanups.push(
    client.addTimelineRenderer({
      kind: "interaction-reference",
      version: 1,
      schema: z.object({ id: InteractionIdSchema }),
      Component: ({ item, agentId }) =>
        localized(<InteractionRecovery id={item.data.id} agentId={agentId} />),
    }),
  );
  cleanups.push(
    client.addTimelineRenderer({
      ...HANDOFF_CARD,
      schema: HandoffCardSchema,
      Component: ({ item, theme, layout }) =>
        localized(
          <HandoffCard
            colors={theme.colors}
            compact={layout.compact}
            card={item.data}
            onOpenChat={(botId, chatId) =>
              client.openScreen({ screenId: "bot-chat", params: { botId, chatId } })
            }
          />,
        ),
    }),
  );
  return async () => {
    await Promise.all(cleanups.map((remove) => remove()));
    // 关闭 Bots 或插件卸载时释放内存缓存、在途定时器与语音播放。
    clearReconcileRefresh();
    clearOutboxState();
    clearTimelineCache();
    clearCommandCache();
    clearScreenNavigationState();
    clearChatActivity();
    resetSessionListStore();
    stopSpeaking();
  };
}
