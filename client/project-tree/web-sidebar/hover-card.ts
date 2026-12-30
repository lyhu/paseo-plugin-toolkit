import type { PluginTheme } from "@getpaseo/plugin";
import type { Element, WebDocument, WebWindow } from "../../platform/web/dom-types";
import { tr } from "../../platform/i18n";
import type { CatalogWorkspace } from "../../workbench/catalog";
import {
  HOVER_CARD_HIDE_DELAY,
  applyHoverCardPosition,
  bindHoverCardViewportDismiss,
  computeHoverCardPosition,
  createHoverCardCloseTimer,
} from "../hover-card-core";
import type { SidebarRenderState } from "./state";
import {
  createElement,
  createGlyph,
  formatDiffCount,
  workspaceDirectoryLabel,
  type GlyphKind,
} from "./types";

declare const document: WebDocument;
declare const window: WebWindow;
declare const navigator: {
  clipboard?: { writeText(text: string): Promise<void> };
};

const HOVER_CARD_WIDTH = 260;
const HOVER_CARD_OFFSET = 4;
const HOVER_CARD_EDGE = 8;

/** Mirrors WorkspaceHoverCard: same content, width, placement and close grace as native Paseo. */
export function createWorkspaceHoverCard(options: {
  anchor: Element;
  workspace: CatalogWorkspace;
  hostLabel: string;
  colors: PluginTheme["colors"];
  renderState: SidebarRenderState;
}): { open(): void; scheduleClose(): void; close(): void } {
  const { anchor, workspace, hostLabel, colors, renderState } = options;
  let card: Element | null = null;
  let copyCleanups: Array<() => void> = [];
  let removeViewportListeners = () => {};
  const close = () => {
    closeTimer.clear();
    for (const cleanup of copyCleanups) cleanup();
    copyCleanups = [];
    removeViewportListeners();
    removeViewportListeners = () => {};
    card?.remove();
    card = null;
    if (renderState.activeHoverCard === close) renderState.activeHoverCard = null;
  };
  const closeTimer = createHoverCardCloseTimer(close, HOVER_CARD_HIDE_DELAY);
  const scheduleClose = closeTimer.schedule;
  const place = (element: Element) => {
    const rect = anchor.getBoundingClientRect();
    const sidebar = anchor.closest("[data-toolkit-project-tree]")?.getBoundingClientRect();
    const size = element.getBoundingClientRect();
    const position = computeHoverCardPosition({
      anchor: rect,
      container: sidebar,
      cardWidth: size.width || HOVER_CARD_WIDTH,
      cardHeight: size.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      offset: HOVER_CARD_OFFSET,
      edge: HOVER_CARD_EDGE,
      round: true,
    });
    applyHoverCardPosition(element, position);
  };
  const open = () => {
    closeTimer.clear();
    if (card) return;
    renderState.activeHoverCard?.();
    copyCleanups = [];
    const next = createElement("div", document.body);
    card = next;
    next.setAttribute("data-toolkit-workspace-hover", "true");
    next.setAttribute("role", "menu");
    next.setAttribute("aria-label", workspace.name);
    Object.assign(next.style, {
      position: "fixed",
      zIndex: "100001",
      width: `${HOVER_CARD_WIDTH}px`,
      maxWidth: `calc(100vw - ${HOVER_CARD_EDGE * 2}px)`,
      boxSizing: "border-box",
      display: "flex",
      flexDirection: "column",
      paddingTop: "8px",
      background: colors.surface1,
      border: `1px solid ${colors.border}`,
      borderRadius: "8px",
      boxShadow: "0 4px 8px rgba(0, 0, 0, 0.2)",
      color: colors.foreground,
      font: "14px system-ui, sans-serif",
      lineHeight: "20px",
    });
    const header = createElement("div", next);
    Object.assign(header.style, {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      padding: "0 12px 8px",
    });
    const title = createElement("span", header, workspace.name);
    Object.assign(title.style, {
      flex: "1",
      minWidth: "0",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      color: colors.foreground,
      fontSize: "14px",
      fontWeight: "400",
    });
    const infoRow = () => {
      const row = createElement("div", next);
      Object.assign(row.style, {
        display: "flex",
        alignItems: "center",
        gap: "6px",
        padding: "0 12px 8px",
        minWidth: "0",
      });
      return row;
    };
    const infoIcon = (parent: Element, kind: GlyphKind) => {
      const svg = createGlyph(parent, kind, 12, "2");
      svg.style.color = colors.foregroundMuted;
      svg.style.flexShrink = "0";
      return svg;
    };
    const infoText = (parent: Element, value: string) => {
      const text = createElement("span", parent, value);
      Object.assign(text.style, {
        flex: "1",
        minWidth: "0",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        color: colors.foregroundMuted,
        fontSize: "12px",
        fontWeight: "400",
      });
      return text;
    };
    if (workspace.diffStat) {
      const row = infoRow();
      infoIcon(row, "diff");
      const stat = createElement("span", row);
      Object.assign(stat.style, {
        display: "flex",
        alignItems: "center",
        height: "20px",
        gap: "4px",
        flexShrink: "0",
      });
      const additions = createElement(
        "span",
        stat,
        `+${formatDiffCount(workspace.diffStat.additions)}`,
      );
      additions.style.color = colors.statusSuccess;
      additions.style.fontSize = "12px";
      const deletions = createElement(
        "span",
        stat,
        `-${formatDiffCount(workspace.diffStat.deletions)}`,
      );
      deletions.style.color = colors.statusDanger;
      deletions.style.fontSize = "12px";
    }
    const hostRow = infoRow();
    infoIcon(hostRow, "server");
    infoText(hostRow, hostLabel);
    const copyRow = (kind: GlyphKind, value: string, copyValue: string, copyLabel: string) => {
      const row = infoRow();
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("aria-label", copyLabel);
      Object.assign(row.style, { cursor: "pointer", borderRadius: "6px" });
      const slot = createElement("span", row);
      Object.assign(slot.style, { display: "flex", alignItems: "center", flexShrink: "0" });
      const text = infoText(row, value);
      let hovered = false;
      let copied = false;
      let reset: ReturnType<typeof setTimeout> | undefined;
      const paint = () => {
        slot.textContent = "";
        const svg = createGlyph(slot, copied ? "check" : hovered ? "copy" : kind, 12, "2");
        svg.style.color = hovered || copied ? colors.foreground : colors.foregroundMuted;
        text.style.color = hovered || copied ? colors.foreground : colors.foregroundMuted;
      };
      const copy = () => {
        copied = true;
        paint();
        try {
          void navigator.clipboard?.writeText(copyValue).catch(() => {});
        } catch {
          /* Clipboard access can be denied in embedded webviews. */
        }
        if (reset) clearTimeout(reset);
        reset = setTimeout(() => {
          copied = false;
          paint();
        }, 2000);
      };
      paint();
      row.addEventListener("mouseenter", () => {
        hovered = true;
        paint();
      });
      row.addEventListener("mouseleave", () => {
        hovered = false;
        paint();
      });
      row.addEventListener("click", (event) => {
        (event as { stopPropagation(): void }).stopPropagation();
        copy();
      });
      row.addEventListener("keydown", (event) => {
        const input = event as { key: string; preventDefault(): void };
        if (input.key !== "Enter" && input.key !== " ") return;
        input.preventDefault();
        copy();
      });
      copyCleanups.push(() => {
        if (reset) clearTimeout(reset);
      });
    };
    if (workspace.currentBranch)
      copyRow("branch", workspace.currentBranch, workspace.currentBranch, tr("复制分支名称"));
    const directory = workspaceDirectoryLabel(workspace);
    if (directory) copyRow("directory", directory, workspace.cwd, tr("复制路径"));
    place(next);
    next.addEventListener("mouseenter", closeTimer.clear);
    next.addEventListener("mouseleave", scheduleClose);
    removeViewportListeners = bindHoverCardViewportDismiss(document, window, close);
    renderState.activeHoverCard = close;
  };
  return { open, scheduleClose, close };
}
