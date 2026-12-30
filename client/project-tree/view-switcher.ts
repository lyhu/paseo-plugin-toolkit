import { Platform } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { Element } from "../platform/web/dom-types";
import { sidebarListSlots } from "./web-sidebar";
import { tr } from "../platform/i18n";
declare const document: {
  body: Element;
  createElement(tag: string): Element;
  querySelectorAll(selector: string): ArrayLike<Element>;
};
interface SwitcherMutationRecord {
  target: unknown;
  addedNodes: ArrayLike<unknown>;
  removedNodes: ArrayLike<unknown>;
}
declare const MutationObserver: new (callback: (records: SwitcherMutationRecord[]) => void) => {
  observe(element: Element, options: Record<string, boolean>): void;
  disconnect(): void;
};

/** Nodes whose arrival or removal can add, move or orphan a switcher slot. */
const SLOT_SELECTOR =
  '[data-testid="sidebar-project-workspace-list-scroll"],[data-testid="sidebar-footer"],[data-toolkit-view-switcher],[data-toolkit-project-tree]';

const touchesSlot = (node: unknown) => {
  // Mutation records also contain text and comment nodes, which have no element methods.
  const element = node as Partial<Element> & { matches?: (selector: string) => boolean };
  if (typeof element?.querySelector !== "function") return false;
  return Boolean(element.matches?.(SLOT_SELECTOR) || element.querySelector(SLOT_SELECTOR));
};

const insideSwitcher = (target: unknown) => {
  const element = target as { closest?: (selector: string) => unknown };
  return (
    typeof element?.closest === "function" && !!element.closest("[data-toolkit-view-switcher]")
  );
};

export function mountSidebarViewSwitcher(initial: {
  view: "workbench" | "native";
  theme: PluginTheme;
  select(view: "workbench" | "native"): void;
}) {
  let options = initial;
  const bars = new Map<
    Element,
    { bar: Element; track: Element; buttons: Element[]; painted: string | null }
  >();
  /** Writes only what changed: unconditional writes cost style work and `textContent` re-fires childList observers. */
  const paint = (entry: { track: Element; buttons: Element[]; painted: string | null }) => {
    const labels = [tr("工作台视图"), tr("原生视图")] as const;
    const { colors } = options.theme;
    const signature = [
      options.view,
      tr("导航视图"),
      ...labels,
      colors.surface1,
      colors.surface2,
      colors.foreground,
      colors.foregroundMuted,
    ].join("\u0000");
    if (entry.painted === signature) return;
    entry.painted = signature;
    entry.track.setAttribute("aria-label", tr("导航视图"));
    entry.track.style.background = colors.surface1;
    entry.buttons.forEach((button, index) => {
      const label = labels[index === 0 ? 0 : 1];
      const selected = (index === 0 ? "workbench" : "native") === options.view;
      if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
      if (button.textContent !== label) button.textContent = label;
      button.setAttribute("aria-selected", String(selected));
      Object.assign(button.style, {
        color: selected ? colors.foreground : colors.foregroundMuted,
        background: selected ? colors.surface2 : "transparent",
      });
    });
  };
  const scan = () => {
    for (const [parent, entry] of bars)
      if (!parent.isConnected || !entry.bar.isConnected) {
        entry.bar.remove();
        bars.delete(parent);
      }
    for (const { native, parent } of sidebarListSlots()) {
      let entry = bars.get(parent);
      if (!entry) {
        const bar = document.createElement("div"),
          track = document.createElement("div");
        bar.setAttribute("data-toolkit-view-switcher", "true");
        track.setAttribute("role", "tablist");
        Object.assign(bar.style, { padding: "8px 12px", flexShrink: "0" });
        Object.assign(track.style, {
          display: "flex",
          padding: "3px",
          gap: "3px",
          borderRadius: "10px",
        });
        const buttons = (["workbench", "native"] as const).map((view) => {
          const button = document.createElement("button");
          button.setAttribute("type", "button");
          button.setAttribute("role", "tab");
          Object.assign(button.style, {
            flex: "1",
            minWidth: "0",
            minHeight: "32px",
            border: "0",
            borderRadius: "8px",
            font: "14px system-ui",
            cursor: "pointer",
          });
          button.addEventListener("click", () => options.select(view));
          track.appendChild(button);
          return button;
        });
        bar.appendChild(track);
        entry = { bar, track, buttons, painted: null };
        // Paint before inserting so the first frame is complete and no extra mutation follows.
        paint(entry);
        parent.insertBefore(bar, parent.querySelector("[data-toolkit-project-tree]") ?? native);
        bars.set(parent, entry);
      }
      paint(entry);
    }
  };
  // Only records that can add, move or orphan a slot trigger a scan; chat streaming elsewhere is ignored.
  const observer =
    Platform.OS === "web"
      ? new MutationObserver((records) => {
          for (const record of records) {
            if (insideSwitcher(record.target)) continue;
            if (
              Array.prototype.some.call(record.addedNodes, touchesSlot) ||
              Array.prototype.some.call(record.removedNodes, touchesSlot)
            ) {
              scan();
              return;
            }
          }
        })
      : null;
  if (observer) {
    scan();
    observer.observe(document.body, { subtree: true, childList: true });
  }
  return {
    update(next: typeof initial) {
      options = next;
      if (observer) scan();
    },
    dispose() {
      observer?.disconnect();
      for (const entry of bars.values()) entry.bar.remove();
      bars.clear();
    },
  };
}
