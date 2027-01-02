import { useEffect } from "react";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { ENTRY_MARK_COLORS, type EntryMarkColor } from "../../shared/entry-marks/contracts";
import { tr } from "../platform/i18n";
import {
  getEntryMarksSnapshot,
  refreshEntryMarks,
  setEntryMark,
  useEntryMarkColor,
  useEntryMarks,
} from "./store";

/** 单个颜色圆点与清除按钮的直径。 */
export const ENTRY_COLOR_DOT_SIZE = 16;
/** 圆点之间的水平 / 垂直间距。 */
export const ENTRY_COLOR_DOT_GAP = 5;

const HORIZONTAL_PADDING = 8;
const CLEAR_MARGIN_LEFT = 1;

/**
 * 色板一行完整排布所需的最小宽度：8 个颜色圆点 + 清除按钮 + 间距 + 左右内边距。
 * 容器内宽不足这个值时，圆点行会换行而不是被裁切；菜单宽度应至少为其加上面板内边距。
 */
export const ENTRY_COLOR_PALETTE_WIDTH =
  ENTRY_MARK_COLORS.length * ENTRY_COLOR_DOT_SIZE +
  ENTRY_MARK_COLORS.length * ENTRY_COLOR_DOT_GAP +
  ENTRY_COLOR_DOT_SIZE +
  CLEAR_MARGIN_LEFT +
  HORIZONTAL_PADDING * 2;

export interface EntryColorPaletteColors {
  foreground: string;
  foregroundMuted: string;
  border: string;
  surface2: string;
}

export interface EntryColorPaletteProps {
  colors: EntryColorPaletteColors;
  /** 条目键列表：当前主键在前，项目历史别名在后。 */
  keys: readonly string[];
  /** 是否在顶部渲染分隔线；当挂载在已自带分隔线的容器页脚（如 NavigationDropdown）时可设为 false。 */
  divider?: boolean;
  /** 选择颜色（`null` 为清除）后触发，通常用于关闭菜单。 */
  onSelected?: (color: EntryMarkColor | null) => void;
}

/**
 * 快捷菜单底部的颜色标记调色板：一行浅色圆点，当前颜色带勾选标记，末尾为清除按钮。
 * 挂载时若配置了 RPC 且未处于读取失败态，会静默刷新一次以合并远端改动并清除过期保存报错。
 * 选择后立即更新共享存储并乐观显示边框；菜单是否关闭由调用方决定。
 * 容器过窄时圆点自动换行；读取失败与保存失败分别显示对应提示，读取失败可直接重试。
 */
export function EntryColorPalette({
  colors,
  keys,
  divider = true,
  onSelected,
}: EntryColorPaletteProps) {
  const toast = useToast();
  const current = useEntryMarkColor(keys);
  // 区分写入失败（已回退，可重新选色）与读取失败（可重试读取）。
  const { saveFailed, loadFailed } = useEntryMarks();
  useEffect(() => {
    // 处于读取失败态时保留重试按钮给用户手动触发，避免每次打开菜单重复报错；
    // 未配置 RPC 时 refreshEntryMarks 会静默跳过。
    if (!getEntryMarksSnapshot().loadFailed) {
      void refreshEntryMarks();
    }
  }, []);
  const pick = (color: EntryMarkColor | null) => {
    // 先通知调用方（通常关闭菜单）保持即时反馈；写入失败时颜色会回退并通过 toast 与内联提示告知。
    onSelected?.(color);
    void setEntryMark(keys, color).then((saved) => {
      if (!saved) toast.error(tr("保存失败，请重试。"));
    });
  };
  return (
    <View testID="entry-color-palette" style={{ paddingTop: divider ? 4 : 2 }}>
      {divider ? (
        <View
          style={{
            height: 1,
            marginHorizontal: 4,
            marginBottom: 6,
            backgroundColor: colors.border,
          }}
        />
      ) : null}
      <Text
        style={{
          paddingHorizontal: HORIZONTAL_PADDING,
          paddingBottom: 4,
          color: colors.foregroundMuted,
          fontSize: 11,
        }}
      >
        {tr("颜色标记")}
      </Text>
      <View
        testID="entry-color-dots"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: ENTRY_COLOR_DOT_GAP,
          paddingHorizontal: HORIZONTAL_PADDING,
          paddingBottom: 4,
        }}
      >
        {ENTRY_MARK_COLORS.map((color) => {
          const selected = current === color.id;
          return (
            <Pressable
              key={color.id}
              testID={`entry-color-${color.id}`}
              accessibilityRole="button"
              accessibilityLabel={tr("标记为{0}", { "0": tr(color.label) })}
              accessibilityState={{ selected }}
              onPress={() => pick(color.id)}
              style={({ pressed }) => ({
                width: ENTRY_COLOR_DOT_SIZE,
                height: ENTRY_COLOR_DOT_SIZE,
                borderRadius: ENTRY_COLOR_DOT_SIZE / 2,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: color.hex,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? colors.foreground : color.hex,
                opacity: pressed ? 0.75 : 1,
              })}
            >
              {selected ? <Icon name="Check" size={9} color="#111827" /> : null}
            </Pressable>
          );
        })}
        <Pressable
          testID="entry-color-clear"
          accessibilityRole="button"
          accessibilityLabel={tr("清除颜色标记")}
          accessibilityState={{ disabled: !current }}
          disabled={!current}
          onPress={() => pick(null)}
          style={({ pressed }) => ({
            width: ENTRY_COLOR_DOT_SIZE,
            height: ENTRY_COLOR_DOT_SIZE,
            marginLeft: CLEAR_MARGIN_LEFT,
            borderRadius: ENTRY_COLOR_DOT_SIZE / 2,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.surface2 : "transparent",
            opacity: current ? 1 : 0.35,
          })}
        >
          <Icon name="X" size={9} color={colors.foregroundMuted} />
        </Pressable>
      </View>
      {saveFailed || loadFailed ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: HORIZONTAL_PADDING,
            paddingBottom: 4,
          }}
        >
          <Text accessibilityRole="alert" style={{ color: colors.foreground, fontSize: 11 }}>
            {tr(saveFailed ? "保存失败，请重试。" : "读取颜色标记失败，请重试。")}
          </Text>
          {loadFailed ? (
            <Pressable
              testID="entry-color-retry"
              accessibilityRole="button"
              accessibilityLabel={tr("重试")}
              onPress={() => void refreshEntryMarks()}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{tr("重试")}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
