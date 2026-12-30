import { Platform } from "react-native";
import type { Document, Element, Window } from "../web/dom-types";

/**
 * 宿主草稿输入框旁「导入 Agent」pill 的定位与注入辅助：快捷提问与输入框预测都把自己的按钮
 * 挂在这枚 pill 旁边，选择器与工作区解析规则只在这里维护一份。
 */

declare const document: Document;
declare const window: Window;

const IMPORT_PILL = '[data-testid="composer-import-agent-pill"]';
const DECK_PREFIX = "workspace-deck-entry-";
const DECK_ENTRY = `[data-testid^="${DECK_PREFIX}"]`;

function isWeb(): boolean {
  return Platform.OS === "web" && typeof document !== "undefined";
}

export function visibleImportPill(): Element | undefined {
  if (!isWeb()) return undefined;
  const pills = document.body.querySelectorAll(IMPORT_PILL);
  for (let index = 0; index < pills.length; index += 1) {
    const pill = pills[index];
    if (pill && isVisible(pill)) return pill;
  }
  return undefined;
}

export function workspaceIdFor(pill: Element): string {
  const entry = pill.closest(DECK_ENTRY);
  if (!entry || !isWeb()) return "";
  const testId = entry.getAttribute("data-testid") ?? "";
  if (!testId.startsWith(DECK_PREFIX)) return "";
  const separator = testId.indexOf(":", DECK_PREFIX.length);
  return separator === -1 ? "" : testId.slice(separator + 1);
}

function isVisible(element: Element): boolean {
  if (!element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

export function labelElement(pill: Element): Element | undefined {
  const nodes = pill.querySelectorAll("*");
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (!node) continue;
    if ((node.textContent ?? "").trim() && !node.querySelector("*")) return node;
  }
  return undefined;
}

export function createIcon(paths: string[], size: number): Element {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const definition of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", definition);
    svg.appendChild(path);
  }
  return svg;
}

export function mix(color: string, tint: string, tintPercent: number): string {
  return `color-mix(in srgb, ${color} ${100 - tintPercent}%, ${tint} ${tintPercent}%)`;
}

export function stopEvent(event: unknown) {
  const candidate = event as { preventDefault?(): void; stopPropagation?(): void };
  candidate.preventDefault?.();
  candidate.stopPropagation?.();
}
