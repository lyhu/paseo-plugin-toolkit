import {
  useSettings,
  type PluginOpenScreenInput,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { useQueries } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { chatViewSettings } from "../../shared/chat-view/settings";
import { botSettings, DEFAULT_BOT_LIST_UI } from "../../shared/bots/bot";
import { displayTitle } from "../../shared/bots/chat";
import { orderChats } from "../../shared/bots/sidebar";
import { botChatQuery, useChatInvalidation, useHostResolver, type LocalHost } from "../bots/data";
import { chatScreen } from "../bots/screen-navigation";
import { tr } from "../i18n";
import { splitRatio } from "./bot-split";

export interface BotRow {
  key: string;
  label: string;
  open?: () => void;
  nested?: boolean;
}

export function useBotRows(
  local: LocalHost,
  open: (input: PluginOpenScreenInput) => void,
  enabled = true,
) {
  const settings = useSettings(botSettings);
  const resolve = useHostResolver(local);
  const toolkit = useSettings(chatViewSettings);
  const active = enabled && toolkit.status === "ready" && toolkit.values.botsEnabled;
  useChatInvalidation(local, active);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const values = settings.status === "ready" ? settings.values : null;
  const ui = values?.ui ?? DEFAULT_BOT_LIST_UI;
  const bots = active
    ? (values?.bots ?? [])
        .filter((bot) => ui.showArchived || !bot.archived)
        .sort((a, b) => Number(b.pinned) - Number(a.pinned))
    : [];
  const hosts = bots.map((bot) => resolve(bot.hostId));
  const results = useQueries({ queries: bots.map((bot, i) => botChatQuery(hosts[i]!, bot.id)) });
  const rows: BotRow[] = [
    { key: "home", label: tr("机器人对话"), open: () => open({ screenId: "bots" }) },
  ];
  if (!bots.length)
    rows.push({
      key: "empty",
      label: settings.status === "loading" ? "…" : tr(values ? "暂无机器人" : "对话加载失败"),
    });
  bots.forEach((bot, i) => {
    const collapsed = closed.has(bot.id);
    rows.push({
      key: bot.id,
      label: (collapsed ? "› " : "⌄ ") + bot.name,
      open: () =>
        setClosed((previous) => {
          const next = new Set(previous);
          if (next.has(bot.id)) next.delete(bot.id);
          else next.add(bot.id);
          return next;
        }),
    });
    if (collapsed) return;
    const result = results[i]!;
    const chats = orderChats(result.data ?? [], ui.chatSort, ui.chatOrder[bot.id]);
    const pins = new Map(
      ui.pinnedChats.filter((pin) => pin.botId === bot.id).map((pin, index) => [pin.chatId, index]),
    );
    if (pins.size)
      chats.sort((a, b) => (pins.get(a.id) ?? pins.size) - (pins.get(b.id) ?? pins.size));
    const select = (chatId: string | null) => open(chatScreen({ botId: bot.id, chatId }, bot.name));
    if (!chats.length) {
      const status = !hosts[i]!.online
        ? tr("离线")
        : result.isError
          ? tr("对话加载失败")
          : result.isPending
            ? "…"
            : null;
      rows.push({
        key: bot.id + "/empty",
        nested: true,
        label: status ?? tr("新建对话"),
        open: status ? undefined : () => select(null),
      });
    }
    for (const chat of chats) {
      rows.push({
        key: bot.id + "/" + chat.id,
        nested: true,
        label: displayTitle(chat.title),
        open: () => select(chat.id),
      });
    }
  });
  return active ? rows : undefined;
}

export function BotNavigation({
  local,
  open,
  theme,
  children,
}: {
  local: LocalHost;
  open(input: PluginOpenScreenInput): void;
  theme: PluginSidebarViewProps["theme"];
  children: ReactNode;
}) {
  const rows = useBotRows(local, open);
  const { colors } = theme;
  const [height, setHeight] = useState(0);
  const [ratio, setRatio] = useState(1 / 3);
  const start = useRef(0);
  const available = Math.max(0, height - 12);
  const top = splitRatio(available * ratio, available) * available;
  if (!rows) return <>{children}</>;
  return (
    <View
      style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
    >
      <ScrollView
        style={{ height: top, flexGrow: 0, flexShrink: 0 }}
        contentContainerStyle={{ padding: 8 }}
      >
        {rows.map((row) => (
          <Pressable
            key={row.key}
            disabled={!row.open}
            onPress={row.open}
            accessibilityRole={row.open ? "button" : undefined}
            style={({ pressed }) => ({
              paddingLeft: row.nested ? 26 : 8,
              paddingVertical: 6,
              backgroundColor: pressed ? colors.surface2 : undefined,
            })}
          >
            <Text
              numberOfLines={1}
              style={{
                color: row.open ? colors.foreground : colors.foregroundMuted,
                fontWeight: row.nested ? "400" : "600",
              }}
            >
              {row.label}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <View
        testID="bot-project-divider"
        accessibilityLabel={tr("调整机器人与项目区域高度")}
        style={{
          height: 12,
          justifyContent: "center",
          ...({ cursor: "row-resize", touchAction: "none" } as object),
        }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={(e) => {
          start.current = top - e.nativeEvent.pageY;
        }}
        onResponderMove={(e) =>
          setRatio(splitRatio(start.current + e.nativeEvent.pageY, available))
        }
      >
        <View style={{ height: 1, backgroundColor: colors.foregroundMuted }} />
      </View>
      <View style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>{children}</View>
    </View>
  );
}
