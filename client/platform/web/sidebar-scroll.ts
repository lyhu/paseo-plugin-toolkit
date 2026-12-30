import {
  isWeb,
  observeSurfaceVisibility,
  ResizeObserverCtor,
  surfaceIsVisible,
  type SurfaceElement,
  type WebList,
} from "./dom";

// 侧边栏滚动锚点持久化与恢复，避免路由切换/后台更新引起列表跳动。

interface SidebarNode extends SurfaceElement {
  scrollTop: number;
  scrollHeight: number;
  firstElementChild: unknown;
  getBoundingClientRect(): { top: number; bottom: number };
  querySelectorAll(selector: string): ArrayLike<SidebarNode>;
  querySelector(selector: string): unknown;
  scroll(options: { top: number; behavior: "instant" }): void;
  addEventListener(type: string, callback: () => void): void;
  removeEventListener(type: string, callback: () => void): void;
}
type SidebarAnchor = { y: number; row: string | null; inset: number };

declare const sessionStorage:
  | { getItem(key: string): string | null; setItem(key: string, value: string): void }
  | undefined;

export interface SidebarPositionOptions {
  /** sessionStorage 持久化键名，按业务域隔离。 */
  storageKey?: string;
  /** 可作为滚动定位锚点的行元素选择器。 */
  rowSelector?: string;
  /** 列表仍在加载占位骨架时的检测选择器。 */
  loadingSelector?: string;
}

const DEFAULT_STORAGE_KEY = "paseo-bots:sidebar-positions:v1";
const DEFAULT_ROW_SELECTOR = '[data-testid^="bot-group-"], [data-testid^="bot-chat-"]';
const DEFAULT_LOADING_SELECTOR = '[aria-label="Loading chats"]';

const sidebarPositionBuckets = new Map<string, Map<string, SidebarAnchor>>();

function getBucket(storageKey: string): Map<string, SidebarAnchor> {
  let bucket = sidebarPositionBuckets.get(storageKey);
  if (bucket) return bucket;
  bucket = new Map<string, SidebarAnchor>();
  sidebarPositionBuckets.set(storageKey, bucket);
  try {
    const entries: unknown = JSON.parse(
      typeof sessionStorage === "undefined" ? "[]" : (sessionStorage.getItem(storageKey) ?? "[]"),
    );
    if (Array.isArray(entries)) {
      for (const entry of entries.slice(-80)) {
        if (!Array.isArray(entry) || entry.length !== 2) continue;
        const [scope, anchor] = entry;
        if (
          typeof scope === "string" &&
          anchor &&
          Number.isFinite(anchor.y) &&
          anchor.y >= 0 &&
          (anchor.row === null || typeof anchor.row === "string") &&
          Number.isFinite(anchor.inset)
        ) {
          bucket.set(scope, anchor);
        }
      }
    }
  } catch {
    /* Restricted storage still permits in-memory route restoration. */
  }
  return bucket;
}

function saveSidebarPositions(storageKey: string, bucket: Map<string, SidebarAnchor>) {
  try {
    if (typeof sessionStorage !== "undefined")
      sessionStorage.setItem(storageKey, JSON.stringify([...bucket]));
  } catch {
    /* Private/restricted windows can keep using in-memory anchors. */
  }
}

/** Preserve a measured row through host-owned route mounts and cached-screen Back/Forward.
 * Native has no DOM; its existing ScrollView/navigation behavior is left intact.
 */
export function trackSidebarPosition(
  list: WebList,
  scope: string,
  options: SidebarPositionOptions = {},
): { capture(): void; dispose(): void } {
  const noop = { capture() {}, dispose() {} };
  if (!isWeb || !list) return noop;
  const node = list.getScrollableNode() as SidebarNode | null;
  if (!node) return noop;
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const rowSelector = options.rowSelector ?? DEFAULT_ROW_SELECTOR;
  const loadingSelector = options.loadingSelector ?? DEFAULT_LOADING_SELECTOR;
  const sidebarPositions = getBucket(storageKey);
  let pending = sidebarPositions.get(scope);
  let visible = false;
  let disposed = false;
  const rows = () => Array.from(node.querySelectorAll(rowSelector));
  const capture = () => {
    if (disposed || pending || !surfaceIsVisible(node)) return;
    const top = node.getBoundingClientRect().top;
    // The latest row start above the viewport is the innermost visible anchor.
    const candidates = rows().filter((row) => row.getBoundingClientRect().bottom > top);
    const row =
      candidates.filter((row) => row.getBoundingClientRect().top <= top + 1).at(-1) ??
      candidates[0];
    sidebarPositions.delete(scope);
    sidebarPositions.set(scope, {
      y: node.scrollTop,
      row: row?.getAttribute?.("data-testid") ?? null,
      inset: row ? row.getBoundingClientRect().top - top : 0,
    });
    if (sidebarPositions.size > 80) sidebarPositions.delete(sidebarPositions.keys().next().value!);
    saveSidebarPositions(storageKey, sidebarPositions);
  };
  const sync = () => {
    if (disposed) return;
    if (!surfaceIsVisible(node)) {
      visible = false;
      return;
    }
    if (!visible) {
      pending = sidebarPositions.get(scope);
      visible = true;
    }
    if (pending) {
      // Other groups can still change the anchor's absolute position while
      // their initial queries replace skeletons. Never record those clamped offsets.
      if (node.querySelector(loadingSelector)) return;
      const row = rows().find((row) => row.getAttribute?.("data-testid") === pending!.row);
      const y = row
        ? node.scrollTop +
          row.getBoundingClientRect().top -
          node.getBoundingClientRect().top -
          pending.inset
        : pending.y;
      const target = Math.max(0, Math.min(y, node.scrollHeight - node.clientHeight));
      if (Math.abs(node.scrollTop - target) > 0.5)
        node.scroll({ top: target, behavior: "instant" });
      pending = undefined;
    }
    capture();
  };
  const changed = () => {
    // Background title/message updates may reorder rows or alter their measured height.
    if (visible && !pending) pending = sidebarPositions.get(scope);
    sync();
  };
  const stopVisibility = observeSurfaceVisibility(node, () => {
    if (surfaceIsVisible(node) !== visible) sync();
  });
  const resize = ResizeObserverCtor ? new ResizeObserverCtor(changed) : null;
  if (node.firstElementChild) resize?.observe(node.firstElementChild);
  const Mutation = (
    globalThis as {
      MutationObserver?: new (callback: () => void) => {
        observe(target: unknown, options: { childList: boolean; subtree: boolean }): void;
        disconnect(): void;
      };
    }
  ).MutationObserver;
  const mutation = Mutation ? new Mutation(changed) : null;
  mutation?.observe(node, { childList: true, subtree: true });
  node.addEventListener("scroll", capture);
  const userInput = () => {
    pending = undefined;
    capture();
  };
  node.addEventListener("wheel", userInput);
  node.addEventListener("pointerdown", userInput);
  node.addEventListener("keydown", userInput);
  sync();
  return {
    capture,
    dispose() {
      capture();
      disposed = true;
      node.removeEventListener("scroll", capture);
      node.removeEventListener("wheel", userInput);
      node.removeEventListener("pointerdown", userInput);
      node.removeEventListener("keydown", userInput);
      stopVisibility();
      resize?.disconnect();
      mutation?.disconnect();
    },
  };
}
