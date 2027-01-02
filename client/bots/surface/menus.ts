import type { PluginOpenScreenInput, PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import type { QueryClient } from "@tanstack/react-query";
import type { RefObject } from "react";
import type { View, LayoutRectangle } from "react-native";
import { displayTitle } from "../../../shared/bots/chat";
import { botEntryMarkKey, sessionEntryMarkKey } from "../../../shared/entry-marks/contracts";
import {
  presetFromBot,
  type Bot,
  type BotGroup,
  type BotListUi,
  type BotSettingsValues,
} from "../../../shared/bots/bot";
import { moveKey } from "../../../shared/bots/sidebar";
import { chatTranscript } from "../../../shared/bots/transcript";
import { botMenuEntries, chatMenuEntries } from "../BotDialogs";
import type { ChatMenuContext, MenuSource, Selection } from "../BotSidebar";
import type { BotHost } from "../data";
import type { SectionId } from "../panel/BotPanel";
import { confirmDialog, errorText } from "../../ui/native";
import { measureAnchor, type MenuEntry, type MenuSpec } from "../ui/Menu";
import type { Translate } from "../../../shared/bots/translate";
import { fullTimeline } from "../chat/session/timeline";
import type { PaseoAgent } from "../../platform/paseo/types";
import type { SurfaceAction, SurfacePanel } from "./state";
import { unarchiveBotChat } from "../chat-directory";
import { showArchiveUndo } from "../chat/session-list-store";
import {
  deleteBotMessage,
  offerCleanup,
  type BotDataActions,
  type BotDataSummary,
} from "./delete-bot";

// 暂停 Bot 时可选地停掉它正在运行的会话。
// 暂停本身只拦新活（例程、委派、完成通知）；已经在跑的回合要用户明确同意才停，
// 因为停止会打断进行中的工作。纯函数，便于脱离 React 单测。

/** 界面已加载的会话里，哪些还在运行。 */
export function runningChats(chats: readonly PaseoAgent[]): PaseoAgent[] {
  return chats.filter(
    (chat) => !chat.archivedAt && (chat.status === "running" || chat.status === "initializing"),
  );
}

export function pauseStopMessage(name: string, count: number, tr: Translate): string {
  return tr(
    '"{{name}}" is paused: routines, requests from other bots and handoff notices wait until you resume it. {{count}} of its chats are still running. Stop them too?',
    { name, count },
  );
}

/** 逐个停止，单个失败不影响其他会话；返回成功与失败的数量。 */
export async function stopChats(
  chats: readonly PaseoAgent[],
  stop: (agentId: string) => Promise<void>,
): Promise<{ stopped: number; failed: number }> {
  const results = await Promise.allSettled(chats.map((chat) => stop(chat.id)));
  const failed = results.filter((result) => result.status === "rejected").length;
  return { stopped: results.length - failed, failed };
}

/** 按 bot.id 维护删除流程防重入锁，避免慢盘读取或超时期间多次点击弹出多重确认框。 */
const deletingBots = new Set<string>();

/** 菜单只用到 host 的 key/online/api。 */
export type SurfaceMenuHost = Pick<BotHost, "key" | "online" | "api">;

interface SurfaceToast {
  show(message: string, options?: { variant?: "success" | "error" }): void;
  error(message: string): void;
}

/**
 * 菜单工厂的显式依赖。所有 React 状态与 RPC 都由 BotsSurface 注入，
 * 工厂本身不捕获闭包外的状态，因此可以在测试里用假对象直接调用。
 */
export interface SurfaceMenuDeps {
  menu: { open(spec: MenuSpec): void };
  queryClient: Pick<QueryClient, "getQueryData" | "invalidateQueries">;
  dispatch(action: SurfaceAction): void;
  resolveHost(hostId: string | null): SurfaceMenuHost;
  navigation: PluginScreenProps["navigation"];
  listUi: BotListUi;
  archivedCount: number;
  openScreen?: (input: PluginOpenScreenInput) => void;
  toast: SurfaceToast;
  updateUi(mutate: (current: BotListUi) => BotListUi): void;
  /** 返回是否写入成功；失败时由实现方自行提示错误。 */
  updateBot(botId: string, patch: Partial<Bot>): Promise<boolean>;
  flush(): Promise<unknown>;
  commit(mutate: (values: BotSettingsValues) => BotSettingsValues): Promise<boolean>;
  select(next: Selection, panel?: SurfacePanel): void;
  openPanel(bot: Bot, section: SectionId | null): void;
  duplicate(bot: Bot): Promise<void>;
  /** 返回 false 表示设置没有写入，Bot 仍在。 */
  removeBot(bot: Bot): Promise<boolean | void>;
  /** 删除前的影响说明与删除后的本机数据清理；缺省时只显示原来的确认框。 */
  botData?: BotDataActions;
  /** 停止一个会话；缺省时暂停 Bot 不提供「一并停止运行中的会话」。 */
  stopChat?(api: NonNullable<SurfaceMenuHost["api"]>, agentId: string): Promise<void>;
  /** 可选读取最新会话列表；缺省时从 queryClient 快照读取。 */
  getChats?(botId: string, hostKey: string): readonly PaseoAgent[] | undefined;
  deleteTeam(group: BotGroup): Promise<boolean>;
  moveBot(bot: Bot, delta: -1 | 1): (() => void) | undefined;
  copy(text: string, done: string): void;
  /** 聊天头部的 bot 菜单没有自己的锚点，挂在这个 pane 的右上角。 */
  paneRef: RefObject<View | null>;
  selectionRef: { current: string };
  selectionKey: string;
  selection: Selection | null;
  /** 翻译函数；缺省为恒等，保持英文原样，方便测试与无 Provider 场景。 */
  tr?: Translate;
  canEditChatTitle(bot: Bot): boolean;
  onGenerateChatTitle(bot: Bot, chat: PaseoAgent): Promise<void>;
  onRenameChat(bot: Bot, chat: PaseoAgent): void;
}

// 缺省没有 Provider 时保持英文，但仍替换 {{name}} 占位符，方便测试与无 Provider 场景。
const identity: Translate = (source, values) =>
  values
    ? source.replace(/\{\{\s*-?\s*([^},\s]+)[^}]*\}\}/g, (match, name: string) =>
        values[name] === undefined ? match : String(values[name]),
      )
    : source;

export interface SurfaceMenus {
  openBotMenu(bot: Bot, anchor: LayoutRectangle, source: MenuSource, chat?: PaseoAgent): void;
  openTeamMenu(group: BotGroup, anchor: LayoutRectangle): void;
  openChatMenu(
    bot: Bot,
    chat: PaseoAgent,
    anchor: LayoutRectangle,
    source: MenuSource,
    context: ChatMenuContext,
  ): void;
  openDisplayMenu(anchor: LayoutRectangle): void;
  openBotMenuFromPane(bot: Bot, chat?: PaseoAgent): void;
  /** 会话行快捷操作：置顶 / 取消置顶。 */
  toggleChatPin(bot: Bot, chat: PaseoAgent, pinned: boolean): void;
  /** 会话行快捷操作：直接归档会话，右侧会话列表顶部随即提供几秒「撤销归档」。 */
  archiveChat(bot: Bot, chat: PaseoAgent, pinned: boolean): Promise<void>;
}

/** 构造五个菜单工厂。调用方每次渲染重建，保持与原来的内联闭包一致。 */
export function createSurfaceMenus(deps: SurfaceMenuDeps): SurfaceMenus {
  const {
    menu,
    queryClient,
    dispatch,
    resolveHost,
    navigation,
    listUi,
    archivedCount,
    openScreen,
    toast,
    updateUi,
    updateBot,
    flush,
    commit,
    openPanel,
    duplicate,
    removeBot,
    deleteTeam,
    moveBot,
    copy,
    paneRef,
    selectionRef,
    selectionKey,
    selection,
    tr = identity,
  } = deps;

  /**
   * 「生成标题 / 重命名…」两项。会话菜单里标题就是会话，省略宾语；
   * 从聊天头部打开的 Bot 菜单里它们作用于当前会话而非 Bot，写明「会话」并单独成组。
   */
  const chatTitleEntries = (bot: Bot, chat: PaseoAgent, inBotMenu: boolean): MenuEntry[] => {
    const titleActionsDisabled = !resolveHost(bot.hostId).online || !deps.canEditChatTitle(bot);
    const entries: MenuEntry[] = [
      {
        label: inBotMenu ? tr("Generate chat title") : tr("Generate title"),
        icon: "Sparkles",
        disabled: titleActionsDisabled,
        pendingLabel: tr("Generating chat title..."),
        onSelect: () => deps.onGenerateChatTitle(bot, chat),
      },
      {
        label: inBotMenu ? tr("Rename chat…") : tr("Rename…"),
        icon: "Pencil",
        disabled: titleActionsDisabled || !chat.workspaceId,
        onSelect: () => deps.onRenameChat(bot, chat),
      },
    ];
    return inBotMenu ? [...entries, { kind: "separator" }] : entries;
  };

  const openBotMenu = (
    bot: Bot,
    anchor: LayoutRectangle,
    source: MenuSource,
    chat?: PaseoAgent,
  ) => {
    const botHost = resolveHost(bot.hostId);
    const chats =
      deps.getChats?.(bot.id, botHost.key) ??
      queryClient.getQueryData<PaseoAgent[]>(["paseo-bots", "chats", botHost.key, bot.id]) ??
      [];
    const workspaceId = chats.find((item) => item.workspaceId)?.workspaceId;
    const openWorkspace = navigation?.openWorkspace;
    menu.open({
      anchor,
      align: source === "kebab" ? "end" : "start",
      width: 220,
      title: tr("Bot actions"),
      heading: bot.name,
      colorMark: { keys: [botEntryMarkKey(botHost.key, bot.id)] },
      entries: botMenuEntries(
        {
          bot,
          titleActions: chat ? chatTitleEntries(bot, chat, true) : undefined,
          onOpenInPaseo:
            openWorkspace && workspaceId && botHost.online
              ? () => openWorkspace({ workspaceId, serverId: botHost.key })
              : undefined,
          onOpenSettings: () => openPanel(bot, "identity"),
          onTogglePin: () => void updateBot(bot.id, { pinned: !bot.pinned }),
          onMoveUp: moveBot(bot, -1),
          onMoveDown: moveBot(bot, 1),
          onRename: () => dispatch({ type: "OPEN_RENAME", bot }),
          onDuplicate: () =>
            duplicate(bot).catch((error: unknown) =>
              toast.error(tr("Couldn't duplicate: {{error}}", { error: errorText(error) })),
            ),
          onExport: () => dispatch({ type: "OPEN_EXPORT", bot }),
          onCopyId: () => copy(bot.id, tr("Bot ID copied")),
          onSaveAsPreset: () =>
            void flush()
              .then(() =>
                commit((values) => ({
                  ...values,
                  presets: [
                    ...(values.presets ?? []),
                    presetFromBot(values.bots.find((entry) => entry.id === bot.id) ?? bot),
                  ],
                })),
              )
              .then(
                (saved) =>
                  saved &&
                  toast.show(
                    tr("Saved {{name}} as a preset. It's under New bot.", { name: bot.name }),
                    { variant: "success" },
                  ),
              ),
          onToggleArchive: () => void updateBot(bot.id, { archived: !bot.archived }),
          onTogglePause: async () => {
            const pausing = !bot.paused;
            // 写入失败时 commit 已自行弹出错误提示，这里必须中止，避免误弹停止会话确认。
            const saved = await updateBot(bot.id, { paused: pausing });
            if (!saved || !pausing) return;
            // 在保存成功后重新读取主机与会话快照，避免使用打开菜单时的过期闭包。
            const latestHost = resolveHost(bot.hostId);
            const latestChats =
              deps.getChats?.(bot.id, latestHost.key) ??
              queryClient.getQueryData<PaseoAgent[]>([
                "paseo-bots",
                "chats",
                latestHost.key,
                bot.id,
              ]) ??
              [];
            const running = runningChats(latestChats);
            const api = latestHost.api;
            const stopChat = deps.stopChat;
            if (!running.length || !api || !latestHost.online || !stopChat) return;
            const stop = await confirmDialog({
              title: tr("Stop running chats?"),
              message: pauseStopMessage(bot.name, running.length, tr),
              confirmLabel: tr("Stop them"),
              cancelLabel: tr("Let them finish"),
              destructive: true,
            });
            if (!stop) return;
            const { stopped, failed } = await stopChats(running, (id) => stopChat(api, id));
            if (failed)
              toast.error(
                tr("Stopped {{stopped}} chats; {{failed}} couldn't be stopped.", {
                  stopped,
                  failed,
                }),
              );
            else
              toast.show(tr("Stopped {{count}} chats.", { count: stopped }), {
                variant: "success",
              });
            void queryClient.invalidateQueries({
              queryKey: ["paseo-bots", "chats", latestHost.key, bot.id],
            });
          },
          onDelete: async () => {
            if (deletingBots.has(bot.id)) return;
            deletingBots.add(bot.id);
            try {
              // 远程 Bot 的 summary 返回 null（不提供清理）；本机读取失败则记为 undefined，
              // 删除后由 offerCleanup 重新 summarize，不能把失败当成「没有本机数据」。
              let data: BotDataSummary | null | undefined = null;
              if (deps.botData) {
                try {
                  data = await deps.botData.summary(bot.id, bot.hostId);
                } catch {
                  data = undefined;
                }
              }
              const confirmed = await confirmDialog({
                title: tr("Delete bot?"),
                message: deleteBotMessage(bot.name, data ?? null, tr),
                confirmLabel: tr("Delete"),
                cancelLabel: tr("Cancel"),
                destructive: true,
              });
              if (!confirmed) return;
              if ((await removeBot(bot)) === false) return;
              if (!deps.botData) return;
              await offerCleanup(
                bot,
                { botData: deps.botData, confirm: confirmDialog, toast, errorText, tr },
                data,
              );
            } finally {
              deletingBots.delete(bot.id);
            }
          },
        },
        tr,
      ),
    });
  };

  const openTeamMenu = (group: BotGroup, anchor: LayoutRectangle) =>
    menu.open({
      anchor,
      align: "end",
      width: 200,
      title: tr("Team actions"),
      entries: [
        {
          label: tr("Edit team…"),
          icon: "Pencil",
          onSelect: () => dispatch({ type: "EDIT_TEAM", team: group }),
        },
        {
          label: tr("Open team map"),
          icon: "Network",
          onSelect: () => dispatch({ type: "OPEN_TEAM_MAP" }),
        },
        { kind: "separator" },
        {
          label: tr("Delete team…"),
          icon: "Trash2",
          destructive: true,
          onSelect: () => void deleteTeam(group),
        },
      ],
    });

  const unpinChat = (chatId: string) => (current: BotListUi) => ({
    ...current,
    pinnedChats: current.pinnedChats.filter((pin) => pin.chatId !== chatId),
  });

  const toggleChatPin = (bot: Bot, chat: PaseoAgent, pinned: boolean) =>
    updateUi((current) =>
      pinned
        ? unpinChat(chat.id)(current)
        : {
            ...current,
            pinnedChats: [...current.pinnedChats, { botId: bot.id, chatId: chat.id }],
          },
    );

  const refreshBotChats = (hostKey: string, botId: string) =>
    queryClient.invalidateQueries({ queryKey: ["paseo-bots", "chats", hostKey, botId] });

  /** 撤销归档：取消归档并恢复归档前的置顶。 */
  const unarchiveChat = async (bot: Bot, chat: PaseoAgent, pinned: boolean) => {
    const botHost = resolveHost(bot.hostId);
    if (!botHost.api) throw new Error(tr("Host is not connected"));
    try {
      await unarchiveBotChat(botHost.api, chat.id);
    } finally {
      await refreshBotChats(botHost.key, bot.id);
    }
    if (pinned)
      updateUi((current) =>
        current.pinnedChats.some((pin) => pin.chatId === chat.id)
          ? current
          : {
              ...current,
              pinnedChats: [...current.pinnedChats, { botId: bot.id, chatId: chat.id }],
            },
      );
  };

  // 归档不再二次确认：误操作可在右侧会话列表顶部「撤销归档」。
  const archiveChat = async (bot: Bot, chat: PaseoAgent, pinned: boolean) => {
    const botHost = resolveHost(bot.hostId);
    if (!botHost.api) {
      toast.error(tr("Host is not connected"));
      return;
    }
    try {
      await botHost.api.agents.ref(chat.id).archive();
      if (selection?.chatId === chat.id && selectionRef.current === selectionKey)
        dispatch({ type: "SET_SELECTION", selection: { botId: bot.id, chatId: null } });
      if (pinned) updateUi(unpinChat(chat.id));
      showArchiveUndo({
        hostKey: botHost.key,
        botId: bot.id,
        chatId: chat.id,
        title: chat.title ?? null,
        undo: () => unarchiveChat(bot, chat, pinned),
      });
      await refreshBotChats(botHost.key, bot.id);
    } catch (error) {
      toast.error(tr("Failed to archive chat: {{error}}", { error: errorText(error) }));
    }
  };

  const openChatMenu = (
    bot: Bot,
    chat: PaseoAgent,
    anchor: LayoutRectangle,
    source: MenuSource,
    context: ChatMenuContext,
  ) => {
    const botHost = resolveHost(bot.hostId);
    const move = (delta: -1 | 1) => {
      const order = moveKey(context.siblings, chat.id, delta);
      return order
        ? () =>
            updateUi((current) => ({
              ...current,
              chatOrder: { ...current.chatOrder, [bot.id]: order },
            }))
        : undefined;
    };
    const openAgent = navigation?.openAgent;
    menu.open({
      anchor,
      align: source === "kebab" ? "end" : "start",
      width: 220,
      title: tr("Chat actions"),
      heading: displayTitle(chat.title),
      colorMark: { keys: [sessionEntryMarkKey(botHost.key, chat.id)] },
      entries: chatMenuEntries(
        {
          titleActions: chatTitleEntries(bot, chat, false),
          pinned: context.pinned,
          onCopyPath: () =>
            chat.cwd
              ? copy(chat.cwd, tr("Path copied"))
              : toast.error(tr("Chat path not available")),
          onCopyId: () => copy(chat.id, tr("Chat ID copied")),
          onCopyTranscript: async () => {
            if (!botHost.api) {
              toast.error(tr("Host is not connected"));
              return;
            }
            try {
              const entries = await fullTimeline(botHost.api, chat.id);
              await copyText(
                chatTranscript({
                  title: displayTitle(chat.title),
                  botName: bot.name,
                  entries,
                  exportedAt: new Date(),
                }),
              );
              toast.show(tr("Transcript copied"), { variant: "success" });
            } catch (error) {
              toast.error(
                tr("Couldn't copy the transcript: {{error}}", { error: errorText(error) }),
              );
            }
          },
          onTogglePin: () => toggleChatPin(bot, chat, context.pinned),
          move:
            context.pinned || listUi.chatSort !== "manual" ? null : { up: move(-1), down: move(1) },
          onOpenInPaseo:
            openAgent && botHost.online
              ? () => openAgent({ agentId: chat.id, serverId: botHost.key })
              : undefined,
          onArchive: () => archiveChat(bot, chat, context.pinned),
        },
        tr,
      ),
    });
  };

  const openDisplayMenu = (anchor: LayoutRectangle) => {
    menu.open({
      anchor,
      align: "end",
      width: 232,
      title: tr("Bots"),
      entries: [
        {
          label: tr("Archived bots"),
          trailing: listUi.showArchived
            ? tr("Shown")
            : archivedCount
              ? tr("Hidden ({{count}})", { count: archivedCount })
              : tr("Hidden"),
          onSelect: () =>
            updateUi((current) => ({ ...current, showArchived: !current.showArchived })),
        },
        {
          label: tr("Chat order"),
          trailing: listUi.chatSort === "manual" ? tr("Manual") : tr("Last activity"),
          onSelect: () =>
            updateUi((current) => ({
              ...current,
              chatSort: current.chatSort === "manual" ? "activity" : "manual",
            })),
        },
        ...(openScreen
          ? [
              { kind: "separator" as const },
              {
                label: tr("Manage routines"),
                icon: "Clock",
                onSelect: () => openScreen({ screenId: "bot-routines" }),
              },
            ]
          : []),
      ],
    });
  };

  const openBotMenuFromPane = (bot: Bot, chat?: PaseoAgent) =>
    void measureAnchor(paneRef).then((rect) =>
      openBotMenu(
        bot,
        rect
          ? { x: rect.x + rect.width - 44, y: rect.y, width: 36, height: 36 }
          : { x: 0, y: 0, width: 0, height: 0 },
        "kebab",
        chat,
      ),
    );

  return {
    openBotMenu,
    openTeamMenu,
    openChatMenu,
    openDisplayMenu,
    openBotMenuFromPane,
    toggleChatPin,
    archiveChat,
  };
}
