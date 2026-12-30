import { Platform } from "react-native";
import type { WebWindow } from "../web/dom-types";

declare const window: WebWindow;
declare const PopStateEvent: new (type: string, options: { state: unknown }) => unknown;

const workspaceRouteWatches = new WeakMap<
  History,
  { listeners: Set<() => void>; cleanup(): void }
>();

/** Paseo 在 `/h/:server/workspace/:id` 路径上会将包含路径分隔符的 workspaceId 编码为 `b64_`。 */
export function activeWorkspaceFromLocation(): { serverId: string; workspaceId: string } | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const path = window.location.pathname.split(/[?#]/)[0] ?? "";
  const match = /^\/h\/([^/]+)\/workspace\/([^/]+)\/?$/.exec(path);
  if (!match?.[1] || !match[2]) return null;
  const decode = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const serverId = decode(match[1]);
  let workspaceId = decode(match[2]);
  if (workspaceId.startsWith("b64_")) {
    const payload = workspaceId.slice(4).replace(/-/g, "+").replace(/_/g, "/");
    try {
      const binary = atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), "="));
      const bytes = Array.from(binary, (char) => char.charCodeAt(0).toString(16).padStart(2, "0"));
      workspaceId = decodeURIComponent(bytes.map((byte) => `%${byte}`).join(""));
    } catch {
      return null;
    }
  }
  return serverId && workspaceId ? { serverId, workspaceId } : null;
}

/** 复用 Paseo 原生文件打开意图（?open=file:...），交由宿主标签页与 Markdown 渲染器处理。 */
export async function openWorkbenchFile(input: {
  serverId: string;
  workspaceId: string;
  path: string;
}) {
  if (Platform.OS !== "web") return false;
  const current = activeWorkspaceFromLocation();
  if (
    current?.serverId !== input.serverId ||
    current.workspaceId !== input.workspaceId ||
    !input.path.trim()
  )
    return false;
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(input.path)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const pathname = window.location.pathname;
  const navigate = (intent: string) => {
    window.history.replaceState(
      window.history.state,
      "",
      `${pathname}?open=${encodeURIComponent(intent)}`,
    );
    window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  };
  // 0.13 会记住最近一次消费的意图；先派发空 file: 意图清空标记，以便关闭后可再次打开同一文件。
  navigate("file:");
  for (
    let attempt = 0;
    attempt < 60 && new URLSearchParams(window.location.search).has("open");
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 16));
  const active = activeWorkspaceFromLocation();
  if (
    active?.serverId !== input.serverId ||
    active.workspaceId !== input.workspaceId ||
    new URLSearchParams(window.location.search).has("open")
  )
    return false;
  navigate(`file:${encoded}`);
  return true;
}

/**
 * 监听 SPA 路由变化（含 `pushState` / `replaceState`）。
 * 采用活跃标记 + 链式透传机制：即便其他脚本在之后二次包裹了 `history.pushState` 或 `replaceState`，
 * 清理后也不会再触发已注销的通知，且不会破坏外层包裹链与返回值语义。
 */
export function watchWorkspaceRoute(listener: () => void): () => void {
  if (Platform.OS !== "web") return () => {};
  const observedWindow = window;
  const history = observedWindow.history;
  let watch = workspaceRouteWatches.get(history);
  if (!watch) {
    const listeners = new Set<() => void>();
    let active = true;
    const notify = () => {
      if (!active) return;
      for (const entry of listeners) entry();
    };
    observedWindow.addEventListener("popstate", notify);
    observedWindow.addEventListener("hashchange", notify);
    const restores: Array<() => void> = [];
    for (const name of ["pushState", "replaceState"] as const) {
      const original = history[name];
      const wrapped: History[typeof name] = function (this: History, ...args) {
        const result = original.apply(this, args);
        if (active) notify();
        return result;
      };
      history[name] = wrapped;
      restores.push(() => {
        // 若未被后续脚本覆盖则直接还原原始方法；若已被二次包裹则仅失活通知，保留外部调用链。
        if (history[name] === wrapped) {
          history[name] = original;
        }
      });
    }
    watch = {
      listeners,
      cleanup() {
        active = false;
        observedWindow.removeEventListener("popstate", notify);
        observedWindow.removeEventListener("hashchange", notify);
        for (const restore of restores) restore();
        workspaceRouteWatches.delete(history);
      },
    };
    workspaceRouteWatches.set(history, watch);
  }
  const current = watch;
  current.listeners.add(listener);
  return () => {
    if (!current.listeners.delete(listener)) return;
    if (!current.listeners.size) current.cleanup();
  };
}
