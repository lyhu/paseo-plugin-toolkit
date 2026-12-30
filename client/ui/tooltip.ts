import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect } from "react";
import { Platform } from "react-native";
import { nativeTokens } from "./native";
import { ui } from "./typography";
import { installWebTooltips, webTooltipsShown } from "../platform/web";

// 跨领域复用的 Web 共享 DOM Tooltip（参照 Paseo components/ui/tooltip.tsx）：
// 全局只挂载一个气泡节点跟随悬停元素，原生端与窄屏布局下不展示。

type Colors = PluginTheme["colors"];
type Side = "top" | "bottom";

const web = Platform.OS === "web";

interface TooltipExtras {
  /** 主标签下方的辅助文本行，例如上下文用量的 "42% used"。 */
  lines?: string[];
  /** 底部次要 12pt 详情行。 */
  details?: string[];
  /** 显示延迟（毫秒）：图标按钮默认 300ms，上下文指示器可传 0。 */
  delay?: number;
}

/** 为按钮生成 Tooltip 所需的 dataSet 属性，在 Pressable 上与 accessibilityLabel 并列展开。 */
export function tooltip(label: string, side: Side = "top", extras: TooltipExtras = {}): object {
  if (!web) return {};
  const dataSet: Record<string, string> = { pbTip: label, pbTipSide: side };
  if (extras.lines?.length) dataSet.pbTipLines = extras.lines.join("\n");
  if (extras.details?.length) dataSet.pbTipDetails = extras.details.join("\n");
  if (extras.delay !== undefined) dataSet.pbTipDelay = String(extras.delay);
  return { dataSet };
}

/** 当前运行环境是否启用悬停 Tooltip（仅桌面 Web 宽度）。 */
export function tooltipsShown(): boolean {
  return webTooltipsShown();
}

let colors: Colors | null = null;
let installCount = 0;
let uninstallWeb: (() => void) | null = null;

/** 同步共享 Tooltip 的当前主题配色，应在渲染界面处调用。 */
export function useTooltipTheme(theme: Colors): void {
  useEffect(() => {
    colors = theme;
  }, [theme]);
}

function currentAppearance() {
  const theme = colors;
  const tokens = theme ? nativeTokens(theme) : null;
  const dark = tokens?.dark ?? true;
  return {
    borderColor: tokens?.borderAccent ?? "#3a3d42",
    backgroundColor: theme ? (dark ? theme.surface2 : theme.surface0) : "#202225",
    color: theme?.foreground ?? "#e6e6e6",
    mutedColor: theme?.foregroundMuted ?? "#a1a1aa",
    boxShadow: dark ? "0 4px 8px rgba(0, 0, 0, 0.20)" : "0 4px 16px rgba(0, 0, 0, 0.04)",
    fontSize: ui(14),
    detailFontSize: ui(12),
  };
}

/**
 * 安装浏览器共享 Tooltip；原生端返回空操作清理函数。
 * 幂等且引用计数安全：重复安装只绑定一次全局监听，全部清理函数调用后才卸载。
 */
export function installTooltips(): () => void {
  if (installCount === 0) {
    uninstallWeb = installWebTooltips(currentAppearance);
  }
  installCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    installCount -= 1;
    if (installCount === 0 && uninstallWeb) {
      uninstallWeb();
      uninstallWeb = null;
      colors = null;
    }
  };
}
