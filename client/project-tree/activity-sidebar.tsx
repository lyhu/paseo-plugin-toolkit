import {
  useSettings,
  type PluginScreenProps,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { toolkitSettings } from "../../shared/settings/plugin";
import { BotsSurface } from "../bots/BotsSurface";
import { attachBotSidebar } from "../bots/sidebar-state";
import { tooltip } from "../ui/tooltip";
import { tr } from "../i18n";
import { loadDevicePreferences, readDevicePreference, writeDevicePreference } from "./device";

type ActivityViewProps = Pick<PluginSidebarViewProps, "theme" | "layout" | "dismiss">;

export type ActivityContribution = {
  id: string;
  label: string;
  icon: string;
  Component: ComponentType<ActivityViewProps>;
};

type Props = Pick<PluginScreenProps, "theme" | "layout" | "navigation"> & {
  local: PluginScreenProps["host"];
  open: PluginScreenProps["openScreen"];
  dismiss?: ActivityViewProps["dismiss"];
  children: ReactNode;
};

const builtInActivities = [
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
    dismiss,
    local,
    layout: { platform },
    theme: { colors },
  } = props;
  const settings = useSettings(toolkitSettings);
  const enabled = settings.status === "ready" && settings.values.botsEnabled;
  const key = JSON.stringify([local.id, "activity"]);
  const [preferredId, setPreferredId] = useState(() => readDevicePreference(key) ?? "projects");
  const [visited, setVisited] = useState(() => new Set(["projects"]));
  const [contributions, setContributions] = useState<ActivityContribution[]>([]);
  const canCollect = dismiss !== undefined && platform === "web";
  const items = [
    ...(canCollect
      ? contributions.map(({ Component, ...item }) => ({
          ...item,
          render: ({ theme, layout }: Props) => (
            <Component theme={theme} layout={layout} dismiss={dismiss} />
          ),
        }))
      : []),
    ...builtInActivities
      .filter((item) => item.id !== "bots" || enabled)
      .map((item) => ({ ...item, label: tr(item.label) })),
  ];
  const visibleId = items.find((item) => item.id === preferredId)?.id ?? "projects";

  useEffect(() => {
    if (!canCollect || typeof window === "undefined") return;
    let revision = 0;
    const collect = () => {
      const startedAt = ++revision;
      const ids = new Set<string>(builtInActivities.map(({ id }) => id));
      const next: ActivityContribution[] = [];
      let collecting = true;
      window.dispatchEvent(
        new window.CustomEvent("paseo-activities:collect", {
          detail: {
            add(activity: ActivityContribution) {
              if (
                !collecting ||
                typeof activity?.id !== "string" ||
                !activity.id ||
                ids.has(activity.id) ||
                typeof activity.label !== "string" ||
                typeof activity.icon !== "string" ||
                typeof activity.Component !== "function"
              )
                return;
              ids.add(activity.id);
              next.push(activity);
            },
          },
        }),
      );
      collecting = false;
      if (startedAt !== revision) return;
      setContributions(next);
      setVisited((previous) => new Set([...previous].filter((id) => ids.has(id))));
    };
    window.addEventListener("paseo-activities:changed", collect);
    collect();
    return () => window.removeEventListener("paseo-activities:changed", collect);
  }, [canCollect]);

  useEffect(() => {
    if (!enabled) return;
    return attachBotSidebar(local.id);
  }, [enabled, local.id]);
  useEffect(() => {
    let cancelled = false;
    void loadDevicePreferences([key])
      .then(() => {
        if (!cancelled) setPreferredId(readDevicePreference(key) ?? "projects");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]);
  useEffect(() => {
    if (settings.status === "ready" && !enabled && preferredId === "bots") {
      setPreferredId("projects");
      writeDevicePreference(key, "projects");
    }
    setVisited((previous) =>
      previous.has(visibleId) ? previous : new Set(previous).add(visibleId),
    );
  }, [visibleId, preferredId, enabled, key, settings.status]);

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
          const selected = item.id === visibleId;
          const { label } = item;
          return (
            <Pressable
              key={item.id}
              testID={"activity-" + item.id}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              {...tooltip(label, "bottom")}
              onPress={() => {
                if (
                  item.id === preferredId ||
                  (selected && (!canCollect || preferredId === "bots"))
                )
                  return;
                setPreferredId(item.id);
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
        item.id === visibleId || visited.has(item.id) ? (
          <View
            key={item.id}
            testID={"view-" + item.id}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: item.id === visibleId ? "flex" : "none",
            }}
          >
            {item.render(props)}
          </View>
        ) : null,
      )}
    </View>
  );
}
