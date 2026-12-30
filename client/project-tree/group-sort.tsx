import { useEffect, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { tr } from "../platform/i18n";
import { mountDragReorder, reorderIds } from "../workbench/reorder";
import { NavButton, navigationPalette, navMetrics } from "../ui/sidebar/style";

export function GroupSort({
  theme,
  items,
  title,
  editable,
  onClose,
  onSave,
}: {
  theme: PluginSurfaceProps["theme"];
  items: { id: string; name: string }[];
  title: string;
  editable: boolean;
  onClose(): void;
  onSave(ids: string[]): Promise<void>;
}) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);
  const root = useRef<View>(null);
  const [ids, setIds] = useState(() => items.map((item) => item.id));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const pendingRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const itemIdsKey = JSON.stringify(items.map((item) => item.id));
  useEffect(() => {
    setIds((prev) => {
      const incoming = items.map((item) => item.id);
      const present = new Set(incoming);
      const kept = prev.filter((id) => present.has(id));
      const known = new Set(kept);
      const added = incoming.filter((id) => !known.has(id));
      if (added.length === 0 && kept.length === prev.length) return prev;
      return [...kept, ...added];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemIdsKey]);
  const byId = new Map(items.map((item) => [item.id, item.name]));
  const ordered = ids.filter((id) => byId.has(id));
  const orderKey = JSON.stringify(ordered);
  const enabled = editable && !pending;

  useEffect(() => {
    if (Platform.OS !== "web" || !enabled) return;
    return mountDragReorder(root.current, {
      itemPrefix: "group-sort-row:",
      handlePrefix: "group-sort-handle:",
      horizontal: false,
      color: palette.blue,
      indicator: "edge",
      onMove: (source, target, after) =>
        setIds((order) => reorderIds(order, source, target, after)),
    });
  }, [orderKey, enabled, palette.blue]);

  async function save() {
    if (!enabled || pendingRef.current) return;
    pendingRef.current = true;
    setError("");
    setPending(true);
    try {
      await onSave(ordered);
      if (aliveRef.current) onClose();
    } catch (cause) {
      if (aliveRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setPending(false);
      }
    } finally {
      pendingRef.current = false;
    }
  }

  return (
    <View ref={root} style={{ gap: 4 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          backgroundColor: colors.surface1,
          padding: 6,
          borderRadius: 8,
        }}
      >
        <Text style={{ flex: 1, color: colors.foreground, fontWeight: "600" }}>{tr(title)}</Text>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("取消")}
          disabled={pending}
          onPress={onClose}
          style={{ padding: 6 }}
        >
          <Text style={{ color: colors.foreground }}>{tr("取消")}</Text>
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("完成")}
          disabled={!enabled}
          onPress={() => void save()}
          style={{ padding: 6 }}
        >
          <Text style={{ color: palette.blue }}>{tr("完成")}</Text>
        </NavButton>
      </View>
      {ordered.map((id, index) => (
        <View
          key={id}
          testID={"group-sort-row:" + id}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 6,
            minHeight: navMetrics.height.row,
            borderRadius: 6,
          }}
        >
          {Platform.OS === "web" && (
            <View testID={"group-sort-handle:" + id}>
              <Icon name="GripVertical" size={15} color={colors.foregroundMuted} />
            </View>
          )}
          <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground }}>
            {byId.get(id)}
          </Text>
          {([-1, 1] as const).map((direction) => {
            const other = ordered[index + direction];
            const label = tr(direction === -1 ? "上移" : "下移");
            return (
              <NavButton
                key={direction}
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={label + " · " + byId.get(id)}
                disabled={!enabled || !other}
                onPress={() => setIds((order) => reorderIds(order, id, other!, direction === 1))}
                style={{ padding: 6, opacity: enabled && other ? 1 : 0.4 }}
              >
                <Icon
                  name={direction === -1 ? "ArrowUp" : "ArrowDown"}
                  size={15}
                  color={colors.foregroundMuted}
                />
              </NavButton>
            );
          })}
        </View>
      ))}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: palette.error }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
