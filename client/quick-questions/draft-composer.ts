import { Platform } from "react-native";
import type { Document, Element, Window, WindowConstructors } from "../chat-view/dom";
import { createComposerAccess, type ComposerAccess } from "../web/composer-bridge";
import { COMPOSER_INPUT_SELECTOR } from "../web/composer-input";

declare const document: Document;
declare const window: Window;

const DRAFT_PILL = '[data-testid="composer-import-agent-pill"]';
/** textarea（旧版本）与富文本编辑器（Paseo 0.23+）。 */
const COMPOSER_INPUT = COMPOSER_INPUT_SELECTOR;
const DECK_ENTRY_PREFIX = "workspace-deck-entry-";
const DECK_ENTRY_SELECTOR = `[data-testid^="${DECK_ENTRY_PREFIX}"]`;
const MAX_ANCESTOR_DEPTH = 8;

/**
 * Resolves the draft composer for this workspace. Prefer the composer next to the visible import
 * pill; fall back to the only visible composer when the pill is hidden (fullscreen composer).
 */
export function findDraftComposerInput(workspaceId: string): Element | undefined {
  const scope = findScope(workspaceId);
  if (!scope) return undefined;
  const pills = Array.from(scope.querySelectorAll(DRAFT_PILL)).filter(isVisible);
  if (pills.length > 1) return undefined;
  return pills[0] ? composerNear(pills[0], scope) : firstVisibleComposer(scope);
}

export function getDraftComposerAccess(workspaceId: string): ComposerAccess | undefined {
  return createComposerAccess(findDraftComposerInput(workspaceId));
}

export type ComposerPlatform = "web" | "ios" | "android";
export type EditTarget = "composer" | "editor";

/**
 * Editing lands in the host composer only where that composer exists as DOM. Native clients expose
 * no such seam, and an unresolved web composer is equally unreachable, so both fall back to the
 * popover editor.
 */
export function resolveEditTarget(input: {
  platform: ComposerPlatform;
  write(): boolean;
}): EditTarget {
  if (input.platform !== "web") return "editor";
  return input.write() ? "composer" : "editor";
}

/**
 * Sends a question through the draft composer. The host exposes no draft submit API, so the
 * composer receives the same Enter key event a user would produce; the host reads the live
 * draft (textarea value, or the rich text editor's state on Paseo 0.23+) when it submits.
 */
export function sendDraftComposer(workspaceId: string, text: string): boolean {
  const input = findDraftComposerInput(workspaceId);
  if (!input) return false;
  const view = window as unknown as WindowConstructors;
  if (!view.KeyboardEvent) return false;
  const access = createComposerAccess(input);
  if (
    !access?.write(text) ||
    access.read() !== text ||
    findDraftComposerInput(workspaceId) !== input
  )
    return false;
  input.dispatchEvent(
    new view.KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
}

function findScope(workspaceId: string): Element | undefined {
  if (Platform.OS !== "web" || typeof document === "undefined") return undefined;
  if (!workspaceId) return undefined;
  const suffix = `:${workspaceId}`;
  const entries = document.body.querySelectorAll(DECK_ENTRY_SELECTOR);
  if (entries.length) {
    const matches = Array.from(entries).filter((entry) =>
      entry.getAttribute("data-testid")?.endsWith(suffix),
    );
    return matches.length === 1 ? matches[0] : undefined;
  }
  // Older hosts may not tag workspace decks; the visible pill still identifies the draft.
  return document.body;
}

function composerNear(pill: Element, scope: Element): Element | undefined {
  let ancestor = pill.parentElement;
  for (let depth = 0; ancestor && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
    const candidates = Array.from(ancestor.querySelectorAll(COMPOSER_INPUT)).filter(isVisible);
    if (candidates.length) return candidates.length === 1 ? candidates[0] : undefined;
    if (ancestor === scope) break;
    ancestor = ancestor.parentElement;
  }
  return undefined;
}

function firstVisibleComposer(scope: Element | undefined): Element | undefined {
  if (!scope) return undefined;
  const inputs = Array.from(scope.querySelectorAll(COMPOSER_INPUT)).filter(isVisible);
  return inputs.length === 1 ? inputs[0] : undefined;
}

function isVisible(element: Element): boolean {
  if (!element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}
