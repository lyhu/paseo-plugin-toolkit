import { View } from "react-native";
import { entryMarkColorMeta, type EntryMarkColor } from "../../shared/entry-marks/contracts";

/**
 * 覆盖在条目上的颜色边框：绝对定位、不占布局、不拦截点击，避免标记出现/消失时行高跳动。
 * 颜色相同时不会拦截底层按钮事件，边框仅作视觉提醒。使用 1px 细线，避免比行本身的边框更抢眼。
 */
export function EntryColorBorder({
  color,
  radius = 8,
}: {
  color?: EntryMarkColor | null;
  radius?: number;
}) {
  const meta = entryMarkColorMeta(color);
  if (!meta) return null;
  return (
    <View
      pointerEvents="none"
      testID="entry-color-border"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        borderRadius: radius,
        borderWidth: 1,
        borderColor: meta.hex,
      }}
    />
  );
}
