import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text } from "react-native";
import {
  ActivityPanel,
  registerActivityTab,
  type ActivityViewProps,
} from "../../client/activity-tabs/sdk";

const entries = ["检查构建结果", "复核变更记录", "更新发布说明"];

function Checklist({ theme }: ActivityViewProps) {
  const [query, setQuery] = useState("");
  const matches = entries.filter((entry) => entry.includes(query.trim()));

  return (
    <ActivityPanel
      theme={theme}
      title="巡检清单"
      toolbar={
        <Pressable accessibilityRole="button" onPress={() => setQuery("")}>
          <Text style={{ color: theme.colors.accent }}>清空搜索</Text>
        </Pressable>
      }
      search={{
        value: query,
        onChangeText: setQuery,
        accessibilityLabel: "搜索清单",
        placeholder: "搜索清单",
      }}
    >
      <ScrollView contentContainerStyle={{ paddingHorizontal: 12, gap: 8 }}>
        {(matches.length ? matches : ["无匹配项"]).map((entry) => (
          <Text key={entry} style={{ color: theme.colors.foreground }}>
            {entry}
          </Text>
        ))}
      </ScrollView>
    </ActivityPanel>
  );
}

export default function contribute(client: PluginClientContext) {
  const tab = registerActivityTab("activity-tab-example", {
    id: "checklist",
    title: "巡检清单",
    icon: "ListChecks",
    tooltip: "查看待巡检项目",
    badge: { count: entries.length, tone: "info" },
    Component: Checklist,
    menu: [
      {
        id: "clear-reminder",
        title: "清除巡检提醒",
        run: () => tab.update({ badge: undefined, tooltip: "查看巡检清单" }),
      },
    ],
  });

  try {
    const removeOpen = client.addCommandCenterItem({
      id: "open-checklist",
      title: "打开巡检清单",
      icon: "ListChecks",
      context: "global",
      onSelect() {
        tab.activate();
      },
    });

    return () => {
      tab.dispose();
      return removeOpen();
    };
  } catch (error) {
    tab.dispose();
    throw error;
  }
}
