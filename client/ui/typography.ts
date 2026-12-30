import { useMemo } from "react";
import { Platform } from "react-native";
import { getHostSettingsSnapshot, useHostSettingsRaw } from "../platform/paseo/host-prefs";

// Paseo scales its UI from the user's Appearance settings (interface, content and
// code sizes), but the plugin theme only carries colours. This reads from the
// shared `host-prefs` store so every surface stays in sync with one poll.

const native = Platform.OS !== "web";
/** Paseo's authored UI base size; every UI size scales from it (appearance/apply.ts). */
const AUTHORED_UI_BASE = 14;

export interface TypeScale {
  ui: number;
  content: number;
  code: number;
}

const DEFAULTS: TypeScale = { ui: native ? 15 : 14, content: native ? 16 : 15, code: 12 };
let lastRaw: string | null = null;
let current: TypeScale = DEFAULTS;

/** Paseo's numeric parsing (hooks/use-settings/storage.ts): numbers or numeric strings, floored, clamped. */
function readNumber(value: unknown, min: number, max: number): number | undefined {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number)) return undefined;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

function parse(raw: string | null | undefined): TypeScale {
  if (!raw) return DEFAULTS;
  try {
    const stored = JSON.parse(raw) as Record<string, unknown>;
    // Older versions stored `uiFontSize` on a 16pt scale; Paseo converts it to the 14pt base.
    const legacy = readNumber(stored.uiFontSize, 11, 24);
    const ui =
      readNumber(stored.uiBaseFontSize, 10, 21) ??
      (legacy !== undefined
        ? Math.min(21, Math.max(10, Math.round((14 * legacy) / 16)))
        : DEFAULTS.ui);
    // A missing content size follows the interface size when one was stored.
    const hasUi = stored.uiBaseFontSize !== undefined || legacy !== undefined;
    return {
      ui,
      content: readNumber(stored.contentFontSize, 10, 21) ?? (hasUi ? ui : DEFAULTS.content),
      code: readNumber(stored.codeFontSize, 9, 22) ?? DEFAULTS.code,
    };
  } catch {
    return DEFAULTS;
  }
}

function syncCurrent(raw: string | null): TypeScale {
  if (raw !== lastRaw) {
    lastRaw = raw;
    current = parse(raw);
  }
  return current;
}

// 初始化时先与当前已知快照对齐。
syncCurrent(getHostSettingsSnapshot());

/** Interface text scaled like Paseo's ramp: `ui(14)` is the base size. */
export function ui(size: number): number {
  return Math.round((size * current.ui) / AUTHORED_UI_BASE);
}

/** Chat message text (Paseo's "content" size) and its line height. */
export function content(): number {
  return current.content;
}

export function contentLine(): number {
  return Math.round(current.content * 1.4);
}

export function code(): number {
  return current.code;
}

export function codeLine(): number {
  return Math.round(current.code * 1.45);
}

/**
 * 订阅宿主字号设置；多实例共享单一轮询，任一字段变化时返回新的版本号触发重渲染。
 */
export function useTypeScale(): number {
  const raw = useHostSettingsRaw();
  const scale = useMemo(() => syncCurrent(raw), [raw]);
  // 编码为稳定数字签名：只要 ui/content/code 任一变化即触发依赖更新。
  return scale.ui * 10_000 + scale.content * 100 + scale.code;
}
