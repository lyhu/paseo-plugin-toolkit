import { Platform } from "react-native";
import type { Element, SidebarMutationObserver, WebDocument } from "../../platform/web/dom-types";
import { indexNativeWorkspaceRows, sidebarListSlots } from "./native-bridge";
import { deleteSidebarMountState, getSidebarMountState, peekSidebarMountState } from "./state";

declare const document: WebDocument;
declare const MutationObserver: SidebarMutationObserver;

/** Only this adapter knows Paseo's DOM boundary; the tree itself never owns host React nodes. */
export function mountProjectSidebar(
  initialRender: (container: Element) => void,
  activity?: () => { shell: unknown; slot: unknown },
) {
  let render = initialRender;
  let enabled = true;
  let stopped = false;
  const mounts = new Map<Element, { panel: Element; display: string; detach?: () => void }>();
  const restore = (native: Element) => {
    const mounted = mounts.get(native);
    if (!mounted) return;
    native.style.display = mounted.display;
    deleteSidebarMountState(mounted.panel);
    mounted.panel.remove();
    mounted.detach?.();
    mounts.delete(native);
  };
  function paint(native: Element, panel: Element) {
    try {
      render(panel);
      // Do not hide the native tree unless its replacement is actually populated.
      if (!panel.firstElementChild && !panel.textContent) throw new Error("Empty project tree");
      native.style.display = "none";
    } catch (error) {
      console.warn("[Toolkit project tree] Restoring native sidebar", error);
      enabled = false;
      for (const original of mounts.keys()) restore(original);
    }
  }
  function scan(refresh = false) {
    if (stopped || Platform.OS !== "web") return;
    for (const [native, { panel }] of mounts) {
      if (!enabled || !native.isConnected || !panel.isConnected) restore(native);
    }
    if (!enabled) return;
    const originals = indexNativeWorkspaceRows();
    for (const { panel } of mounts.values())
      getSidebarMountState(panel).workspaceRowIndex = originals;
    if (refresh) for (const [native, { panel }] of mounts) paint(native, panel);
    if (!enabled) return;
    for (const { native, parent } of sidebarListSlots()) {
      if (mounts.has(native)) continue;
      const panel = document.createElement("section");
      panel.setAttribute("data-toolkit-project-tree", "true");
      Object.assign(panel.style, {
        display: "flex",
        flexDirection: "column",
        flex: "1 1 0%",
        minHeight: "0",
        overflow: "hidden",
      });
      // 旧版 Web 由宿主头部提供 React 上下文，项目树继续使用原来的 DOM 容器。
      const target = activity?.();
      const shell = target?.shell as Element | null;
      const slot = target?.slot as Element | null;
      const holder = shell?.parentElement;
      let detach: (() => void) | undefined;
      if (shell && slot && holder && !mounts.size) {
        parent.insertBefore(shell, native);
        slot.appendChild(panel);
        detach = () => holder.appendChild(shell);
      } else parent.insertBefore(panel, native);
      mounts.set(native, { panel, display: native.style.display, detach });
      getSidebarMountState(panel).workspaceRowIndex = originals;
      paint(native, panel);
      if (!enabled) break;
    }
    for (const { panel } of mounts.values()) {
      const bindings = peekSidebarMountState(panel)?.workspaceBindings ?? [];
      for (const binding of bindings) binding.attach(originals.get(binding.expected));
    }
  }
  const affectsSidebar = (entry: Element) => {
    // Mutation records also contain text nodes, which have no element methods.
    if (typeof entry.getAttribute !== "function") return false;
    const id = entry.getAttribute("data-testid");
    return (
      id === "sidebar-project-workspace-list-scroll" ||
      id === "sidebar-footer" ||
      id?.startsWith("sidebar-workspace-row-") ||
      entry.getAttribute("data-toolkit-project-tree") !== null ||
      !!entry.querySelector(
        '[data-testid="sidebar-project-workspace-list-scroll"],[data-testid="sidebar-footer"],[data-testid^="sidebar-workspace-row-"],[data-toolkit-project-tree]',
      )
    );
  };
  const observer =
    Platform.OS === "web"
      ? new MutationObserver((records) => {
          if (
            records.some(
              (record) =>
                !(
                  typeof (record.target as { closest?: unknown })?.closest === "function" &&
                  record.target.closest("[data-toolkit-project-tree]")
                ) &&
                [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(
                  affectsSidebar,
                ),
            )
          )
            scan();
        })
      : null;
  if (observer) {
    scan();
    observer.observe(document.body, { childList: true, subtree: true });
  }
  return {
    setEnabled(value: boolean) {
      if (stopped || enabled === value) return;
      observer?.takeRecords();
      enabled = value;
      scan();
    },
    update(next: (container: Element) => void) {
      if (stopped) return;
      render = next;
      // The full scan includes pending native changes; do not scan them a second time.
      observer?.takeRecords();
      scan(true);
    },
    dispose() {
      stopped = true;
      observer?.disconnect();
      for (const native of mounts.keys()) restore(native);
    },
  };
}
