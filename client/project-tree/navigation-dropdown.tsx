import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { tr } from "../platform/i18n";

export interface DropdownAnchor {
  x: number;
  y: number;
}

export interface DropdownItem {
  key: string;
  label: string;
  selected?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  meta?: string | number;
  onPress(): void;
}

export interface DropdownSection {
  key: string;
  title?: string;
  items: DropdownItem[];
}

/**
 * 搜索栏右侧按钮的下拉菜单：分区标题 + 勾选项。多选项点按后保持打开，
 * 便于连续勾选；点击遮罩或「关闭菜单」收起。
 */
export function NavigationDropdown({
  anchor,
  title,
  sections,
  footer,
  theme,
  width = 248,
  onClose,
}: {
  anchor: DropdownAnchor | null;
  title: string;
  sections: DropdownSection[];
  footer?: ReactNode;
  theme: PluginSurfaceProps["theme"];
  width?: number;
  onClose(): void;
}) {
  const window = useWindowDimensions();
  if (!anchor) return null;
  const colors = theme.colors;
  const popupWidth = Math.min(width, window.width - 16);
  const left = Math.max(8, Math.min(anchor.x - popupWidth + 16, window.width - popupWidth - 8));
  const top = Math.max(8, Math.min(anchor.y + 14, window.height - 160));
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("关闭菜单")}
          onPress={onClose}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          accessibilityRole="menu"
          accessibilityLabel={title}
          style={{
            position: "absolute",
            left,
            top,
            width: popupWidth,
            maxHeight: window.height - top - 8,
            padding: 6,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            elevation: 8,
            boxShadow: "0 6px 24px rgba(0,0,0,0.22)",
          }}
        >
          <ScrollView style={{ maxHeight: Math.max(80, window.height - top - 20) }}>
            <View style={{ gap: 1 }}>
              {sections.map((section, index) => (
                <View key={section.key} style={{ gap: 1 }}>
                  {index > 0 ? (
                    <View
                      style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }}
                    />
                  ) : null}
                  {section.title ? (
                    <Text
                      style={{
                        color: colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: "600",
                        paddingHorizontal: 8,
                        paddingTop: 4,
                        paddingBottom: 2,
                      }}
                    >
                      {section.title}
                    </Text>
                  ) : null}
                  {section.items.map((item) => (
                    <Pressable
                      key={item.key}
                      accessibilityRole="menuitem"
                      accessibilityLabel={item.label}
                      accessibilityState={{
                        checked: Boolean(item.selected),
                        disabled: item.disabled,
                      }}
                      disabled={item.disabled}
                      onPress={item.onPress}
                      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        minHeight: 30,
                        paddingHorizontal: 8,
                        borderRadius: 6,
                        opacity: item.disabled ? 0.45 : 1,
                        backgroundColor: pressed || hovered ? colors.surface2 : "transparent",
                      })}
                    >
                      <View style={{ width: 14, alignItems: "center" }}>
                        {item.selected ? (
                          <Icon name="Check" size={14} color={colors.foreground} />
                        ) : null}
                      </View>
                      {item.icon ?? null}
                      <Text
                        numberOfLines={1}
                        style={{ flex: 1, color: colors.foreground, fontSize: 13 }}
                      >
                        {item.label}
                      </Text>
                      {item.meta !== undefined ? (
                        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                          {item.meta}
                        </Text>
                      ) : null}
                    </Pressable>
                  ))}
                </View>
              ))}
              {footer ? (
                <>
                  <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }} />
                  {footer}
                </>
              ) : null}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
