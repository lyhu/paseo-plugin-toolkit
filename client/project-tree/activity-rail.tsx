import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, Component, useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import type { ActivityBadge, ActivityMenuItem } from "../activity-tabs/sdk";
import { tr } from "../i18n";
import { tooltip } from "../ui/tooltip";
import { mountDragReorder } from "../workbench/reorder";
import { eventMenuAnchor, type MenuAnchor } from "./menu-anchor";
import { NavigationDropdown, type DropdownSection } from "./navigation-dropdown";

export type ActivityRailItem = {
  id: string;
  label: string;
  icon: string;
  tooltip?: string;
  badge?: ActivityBadge;
  menu?: readonly ActivityMenuItem[];
};

type Theme = PluginSidebarViewProps["theme"];
type Props = {
  items: readonly ActivityRailItem[];
  visibleIds: readonly string[];
  selectedId: string;
  theme: Theme;
  editable: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
  onMove: (id: string, targetId: string) => void;
  menuFooter?: (item: ActivityRailItem) => ReactNode;
  onReset: () => void;
};

// 只隔离图标渲染，扩展图标异常时仍可通过页签访问面板及菜单。
class ActivityIcon extends Component<{ icon: string; color: string; label: string }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    const { icon, color, label } = this.props;
    return this.state.failed ? (
      <Text style={{ color, fontSize: 14 }}>{Array.from(label)[0]}</Text>
    ) : (
      <Icon name={icon} size={22} color={color} />
    );
  }
}

function RailBadge({ badge, colors }: { badge: ActivityBadge; colors: Theme["colors"] }) {
  const backgroundColor = {
    info: colors.accent,
    success: colors.statusSuccess,
    warning: colors.statusWarning,
    danger: colors.statusDanger,
  }[badge.tone ?? "info"];
  const count = badge.count;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 5,
        right: 4,
        backgroundColor,
        borderColor: colors.surface1,
        borderWidth: 1,
        borderRadius: 8,
        ...(count === undefined
          ? { width: 9, height: 9 }
          : { minWidth: 15, height: 15, alignItems: "center", paddingHorizontal: 2 }),
      }}
    >
      {count !== undefined ? (
        <Text
          style={{
            color:
              badge.tone === undefined || badge.tone === "info"
                ? colors.accentForeground
                : colors.surface0,
            fontSize: 9,
            lineHeight: 13,
            fontWeight: "600",
          }}
        >
          {count > 99 ? "99+" : count}
        </Text>
      ) : null}
    </View>
  );
}

/** 新版侧栏的可编辑活动栏。显隐、排序和选择由调用方保存。 */
export function ActivityRail({
  items,
  visibleIds,
  selectedId,
  theme,
  editable,
  onSelect,
  onToggle,
  onMove,
  onReset,
  menuFooter,
}: Props) {
  const { colors } = theme;
  const canEdit = editable && Platform.OS === "web";
  const rail = useRef<ScrollView>(null);
  const move = useRef(onMove);
  move.current = onMove;
  const order = JSON.stringify(visibleIds);
  const [menu, setMenu] = useState<{ id: string; anchor: MenuAnchor } | null>(null);

  useEffect(() => {
    if (!canEdit || visibleIds.length < 2) return;
    return mountDragReorder(rail.current?.getScrollableNode?.(), {
      itemPrefix: "activity-",
      horizontal: false,
      color: colors.accent,
      onMove: (id, targetId) => move.current(id, targetId),
    });
  }, [canEdit, visibleIds.length, order, colors.accent]);

  const byId = new Map(items.map((item) => [item.id, item]));
  const menuItem = canEdit && menu ? byId.get(menu.id) : undefined;
  useEffect(() => {
    if (menu && !menuItem) setMenu(null);
  }, [menu, menuItem]);
  const visible = new Set(visibleIds);
  const closeMenu = () => setMenu(null);
  const sections: DropdownSection[] = [];
  if (menuItem) {
    const business = menuItem.menu?.map((action) => ({
      key: action.id,
      label: action.title,
      async onPress() {
        closeMenu();
        try {
          await action.run();
        } catch {
          // 单个业务操作失败后，活动栏与其他页签仍可正常使用。
        }
      },
    }));
    if (business?.length) sections.push({ key: "business", items: business });

    const index = visibleIds.indexOf(menuItem.id);
    const directions = [
      { label: "上移", target: visibleIds[index - 1] },
      { label: "下移", target: visibleIds[index + 1] },
    ];
    if (index >= 0 && visibleIds.length > 1) {
      sections.push({
        key: "order",
        items: directions.map(({ label, target }) => ({
          key: label,
          label: tr(label),
          disabled: target === undefined,
          onPress() {
            if (target === undefined) return;
            closeMenu();
            onMove(menuItem.id, target);
          },
        })),
      });
    }
    sections.push(
      {
        key: "visibility",
        title: tr("显示的活动页签"),
        items: items.map(({ id, label }) => {
          const selected = visible.has(id);
          const disabled = selected && visible.size === 1;
          return {
            key: id,
            label,
            selected,
            disabled,
            onPress() {
              if (!disabled) onToggle(id);
            },
          };
        }),
      },
      {
        key: "reset",
        items: [
          {
            key: "reset",
            label: tr("重置活动栏布局"),
            onPress() {
              closeMenu();
              onReset();
            },
          },
        ],
      },
    );
  }

  return (
    <>
      <ScrollView
        ref={rail}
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
        {visibleIds.map((id) => {
          const item = byId.get(id);
          if (!item) return null;
          const selected = id === selectedId;
          const openMenu = (event: { preventDefault(): void }) => {
            event.preventDefault();
            setMenu({ id, anchor: eventMenuAnchor(event) });
          };
          const menuProps = canEdit
            ? {
                "aria-haspopup": "menu",
                "aria-selected": selected,
                onContextMenu: openMenu,
                onKeyDown: (event: { key: string; shiftKey: boolean; preventDefault(): void }) => {
                  if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
                    openMenu(event);
                  }
                },
              }
            : {};
          return (
            <Pressable
              key={id}
              testID={"activity-" + id}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected }}
              {...tooltip(item.tooltip ?? item.label, "bottom")}
              {...menuProps}
              onPress={() => onSelect(id)}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                borderLeftWidth: 2,
                borderLeftColor: selected ? colors.accent : "transparent",
                backgroundColor: pressed || hovered ? colors.surface2 : "transparent",
              })}
            >
              <ActivityIcon
                key={item.icon}
                icon={item.icon}
                label={item.label}
                color={selected ? colors.foreground : colors.foregroundMuted}
              />
              {item.badge ? <RailBadge badge={item.badge} colors={colors} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      {menu && menuItem ? (
        <NavigationDropdown
          anchor={menu.anchor}
          title={menuItem.label}
          sections={sections}
          footer={visible.has(menuItem.id) ? menuFooter?.(menuItem) : undefined}
          theme={theme}
          onClose={closeMenu}
        />
      ) : null}
    </>
  );
}
