import { useSettings, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { chatViewSettings } from "../../shared/chat-view/settings";
import { BotsSurface } from "../bots/BotsSurface";
import { attachBotSidebar } from "../bots/sidebar-state";
import { tooltip } from "../bots/ui/Tooltip";
import { tr } from "../i18n";
import { loadDevicePreferences, readDevicePreference, writeDevicePreference } from "./device";

type Props = Pick<PluginScreenProps, "theme" | "layout" | "navigation"> & {
  local: PluginScreenProps["host"];
  open: PluginScreenProps["openScreen"];
  children: ReactNode;
};

const activities = [
  {
    id: "bots",
    label: "机器人",
    icon: "Bot",
    render: ({ local, open, theme, layout, navigation }: Props) => (
      <BotsSurface
        sidebarOnly
        host={local}
        layout={layout}
        theme={theme}
        navigation={navigation}
        params={{}}
        openScreen={open}
      />
    ),
  },
  { id: "projects", label: "项目", icon: "FolderTree", render: ({ children }: Props) => children },
] as const;

export function ActivitySidebar(props: Props) {
  const {
    local,
    theme: { colors },
  } = props;
  const settings = useSettings(chatViewSettings);
  const enabled = settings.status === "ready" && settings.values.botsEnabled;
  const key = JSON.stringify([local.id, "activity"]);
  const [current, setCurrent] = useState(() => readDevicePreference(key) ?? "projects");
  const [visited, setVisited] = useState(() => new Set(["projects"]));
  const items = activities.filter((item) => item.id !== "bots" || enabled);
  const active = items.find((item) => item.id === current)?.id ?? "projects";

  useEffect(() => {
    if (!enabled) return;
    return attachBotSidebar(local.id);
  }, [enabled, local.id]);
  useEffect(() => {
    let cancelled = false;
    void loadDevicePreferences([key])
      .then(() => {
        if (!cancelled) setCurrent(readDevicePreference(key) ?? "projects");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]);
  useEffect(() => {
    if (settings.status === "ready" && !enabled && current === "bots") {
      setCurrent("projects");
      writeDevicePreference(key, "projects");
    }
    setVisited((previous) => (previous.has(active) ? previous : new Set(previous).add(active)));
  }, [active, current, enabled, key, settings.status]);

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row", backgroundColor: colors.surface0 }}>
      <ScrollView
        accessibilityRole="tablist"
        showsVerticalScrollIndicator={false}
        style={{
          width: 48,
          flexGrow: 0,
          flexShrink: 0,
          borderRightWidth: 1,
          borderRightColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        {items.map((item) => {
          const selected = item.id === active;
          const label = tr(item.label);
          return (
            <Pressable
              key={item.id}
              testID={"activity-" + item.id}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              {...tooltip(label, "bottom")}
              onPress={() => {
                if (selected) return;
                setCurrent(item.id);
                writeDevicePreference(key, item.id);
              }}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                borderLeftWidth: 2,
                borderLeftColor: selected ? colors.accent : "transparent",
                backgroundColor: pressed || hovered ? colors.surface2 : "transparent",
              })}
            >
              <Icon
                name={item.icon}
                size={22}
                color={selected ? colors.foreground : colors.foregroundMuted}
              />
            </Pressable>
          );
        })}
      </ScrollView>
      {items.map((item) =>
        item.id === active || visited.has(item.id) ? (
          <View
            key={item.id}
            testID={"view-" + item.id}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: item.id === active ? "flex" : "none",
            }}
          >
            {item.render(props)}
          </View>
        ) : null,
      )}
    </View>
  );
}
