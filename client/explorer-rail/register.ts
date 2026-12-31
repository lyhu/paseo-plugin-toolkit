import type { PluginClientContext, PluginWorkspaceLayout } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import {
  activeWorkspaceFromLocation,
  watchWorkspaceRoute,
} from "../platform/host-page/route-watch";
import { currentLocale, subscribeLocale, tr } from "../platform/i18n";
import { mountStyle } from "../platform/web/dom";
import type {
  Element,
  SidebarMutation,
  SidebarMutationObserver,
  WebDocument,
} from "../platform/web/dom-types";
import {
  claimedByOther,
  clearHostMarks,
  createRail,
  findExplorer,
  findVisibleShell,
  hasTrailingWindowControls,
  headerHeight,
  HOST_ATTR,
  isCompactWindow,
  RAIL_CSS,
  removeExplorerTitles,
  renderRail,
  showRailPopover,
  surfaceTheme,
  syncExplorerTitle,
  TOGGLE_ATTR,
  type RailButton,
} from "./dom";
import {
  clickIntent,
  deriveRail,
  RAIL_ICONS,
  railSignature,
  tabOutsideExplorer,
  type RailEntry,
  type RailItem,
  type RailView,
} from "./model";

declare const document: WebDocument;
declare const window: {
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(id: number): void;
  addEventListener(name: string, callback: (event: unknown) => void): void;
  removeEventListener(name: string, callback: (event: unknown) => void): void;
};
declare const MutationObserver: SidebarMutationObserver;

const POPOVER_MS = 8000;

export interface ExplorerRailOptions {
  /** 「会话列表面板」开关；关闭时隐藏「会话」入口。变化后由调用方 `refresh()` 重建。 */
  sessionList(): boolean;
}

interface Binding {
  workspaceId: string;
  layout: PluginWorkspaceLayout;
  release(): void;
}

function isWorkspaceUnavailable(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === "PluginWorkspaceUnavailableError";
}

function eventTarget(event: unknown): Element | null {
  const target = (event as { target?: Element | null } | null)?.target;
  return target && typeof target.closest === "function" ? target : null;
}

/** 把右侧 Explorer 顶部的页签切换改成竖向活动栏（仅 Web / 桌面宽屏）。返回清理函数。 */
export function registerExplorerRail(
  client: PluginClientContext,
  options: ExplorerRailOptions,
): () => void {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  // 每台主机各有一个插件实例；令牌写在 shell 上，保证同一屏只有一个实例挂载活动栏。
  const token = `r${Math.random().toString(36).slice(2, 10)}`;
  const releaseStyle = mountStyle("toolkit-explorer-rail", RAIL_CSS);
  const parts = createRail(token);
  let disposed = false;
  let frame: number | null = null;
  let signature = "";
  let view: RailView | null = null;
  let binding: Binding | null = null;
  let gitfluxMissing = false;
  let closePopover: (() => void) | null = null;

  const schedule = () => {
    if (disposed || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      sync();
    });
  };

  function unbind() {
    binding?.release();
    binding = null;
  }

  function bind(workspaceId: string): PluginWorkspaceLayout | null {
    if (binding?.workspaceId === workspaceId) return binding.layout;
    unbind();
    let layout: PluginWorkspaceLayout;
    try {
      layout = client.workspaceLayout(workspaceId);
    } catch {
      return null;
    }
    const releases: Array<() => void> = [];
    try {
      // 同步对齐一次，尽量赶在宿主重绘前挂上样式标记，减少展开瞬间的原生页签闪现；下一帧再按新 DOM 校正。
      releases.push(
        layout.subscribe(() => {
          sync();
          schedule();
        }),
      );
    } catch {
      /* 订阅失败时仍可依靠 DOM 变化与路由刷新。 */
    }
    try {
      // 宿主推送的 workspace_update（含 gitRuntime.isDirty）；收不到时只是不显示圆点。
      releases.push(client.paseo.workspaces.ref(workspaceId).subscribe(schedule));
    } catch {
      /* 旧宿主没有该接口。 */
    }
    binding = {
      workspaceId,
      layout,
      release: () => {
        for (const release of releases) release();
      },
    };
    return layout;
  }

  function hidePopover() {
    closePopover?.();
    closePopover = null;
  }

  /** 恢复原生界面：移除活动栏、shell 标记与标题。 */
  function detach() {
    hidePopover();
    parts.root.remove();
    clearHostMarks(token);
    removeExplorerTitles(token);
    signature = "";
    view = null;
  }

  function workspaceFacts(workspaceId: string) {
    try {
      const descriptor = client.paseo.workspaces.ref(workspaceId).current();
      if (!descriptor) return { isGit: true, dirty: false };
      return {
        isGit: descriptor.projectKind === "git" || !!descriptor.gitRuntime,
        dirty: descriptor.gitRuntime?.isDirty === true,
      };
    } catch {
      return { isGit: true, dirty: false };
    }
  }

  function buttons(current: RailView): RailButton[] {
    return current.items.map((item) => {
      if (item.kind === "tab") {
        return {
          key: item.key,
          label: item.tab.title || tr("面板"),
          icon: RAIL_ICONS.panel,
          active: item.active,
          dot: false,
          unavailable: false,
          closeLabel: tr("关闭"),
        };
      }
      const name = tr(item.entry.label);
      const label = item.unavailable
        ? tr("{0}（未安装或已停用）", { "0": name })
        : item.dot
          ? `${name} · ${tr("有未提交的更改")}`
          : name;
      return {
        key: item.key,
        label,
        icon: item.entry.icon,
        active: item.active,
        dot: item.dot,
        unavailable: item.unavailable,
      };
    });
  }

  function sync() {
    if (disposed) return;
    const route = activeWorkspaceFromLocation();
    if (!route || isCompactWindow()) return detach();
    const layout = bind(route.workspaceId);
    if (!layout) return detach();
    let state;
    try {
      state = layout.get();
    } catch {
      return detach();
    }
    // 不是本主机的工作区时布局为空，交给对应主机的插件实例。
    if (!state.panes.length) return detach();
    const facts = workspaceFacts(route.workspaceId);
    const nextView = deriveRail(state, {
      ...facts,
      sessionList: options.sessionList(),
      gitfluxMissing,
    });
    // 收起时整条活动栏一并隐藏，让出宽度；宿主的「切换侧边栏」按钮负责重新展开。
    if (!nextView.expanded) return detach();
    const shell = findVisibleShell();
    if (!shell || claimedByOther(shell, token)) return detach();
    if (parts.root.parentElement !== shell) shell.appendChild(parts.root);
    clearHostMarks(token, shell);
    if (shell.getAttribute(HOST_ATTR) !== token) shell.setAttribute(HOST_ATTR, token);
    const ownToggle = !hasTrailingWindowControls();
    if (ownToggle) shell.setAttribute(TOGGLE_ATTR, "");
    else shell.removeAttribute(TOGGLE_ATTR);

    view = nextView;
    const explorer = findExplorer(shell);
    const top = headerHeight(shell, explorer);
    const surface = surfaceTheme(shell);
    const title = view.title === null ? null : view.titleIsLabel ? tr(view.title) : view.title;
    syncExplorerTitle(explorer, title, surface.theme, token);
    const next = railSignature(
      view,
      [top, surface.theme, surface.background, currentLocale(), ownToggle].join("|"),
    );
    if (next === signature) return;
    signature = next;
    renderRail(parts, buttons(view), {
      top,
      theme: surface.theme,
      background: surface.background,
      label: tr("右侧活动栏"),
      toggleLabel: ownToggle ? tr("隐藏侧边栏") : null,
    });
  }

  function showGitfluxMissing() {
    hidePopover();
    const remove = showRailPopover(parts, "gitflux", {
      title: tr("没有找到 GitFlux 插件"),
      body: tr("GitFlux 未安装或已停用。请在「设置 → 插件」中安装并启用，之后点击此图标即可打开。"),
    });
    const timer = setTimeout(hidePopover, POPOVER_MS);
    const outside = (event: unknown) => {
      const target = eventTarget(event);
      if (!target || !parts.root.contains(target)) hidePopover();
    };
    document.addEventListener("pointerdown", outside, true);
    closePopover = () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", outside, true);
      remove();
    };
  }

  function revealEntry(layout: PluginWorkspaceLayout, entry: RailEntry) {
    const target = { panelId: entry.open };
    const openOptions = { placement: { type: "explorer" as const }, intent: "reveal" as const };
    try {
      const location = layout.open(target, openOptions);
      if (entry.id === "gitflux") gitfluxMissing = false;
      // `reveal` 会复用正文区里已开的同面板页签；把它搬进 Explorer，保持活动栏语义一致。
      const stray = tabOutsideExplorer(layout.get(), location.tabId);
      if (stray) {
        layout.move(stray.id, { type: "explorer" });
        layout.open(target, openOptions);
      }
    } catch (error) {
      if (isWorkspaceUnavailable(error)) return;
      if (entry.id === "gitflux") {
        gitfluxMissing = true;
        signature = "";
        sync();
        showGitfluxMissing();
        return;
      }
      console.warn("[Toolkit 右侧活动栏] 打开面板失败", entry.open, error);
    }
  }

  function activate(item: RailItem) {
    const layout = binding?.layout;
    if (!layout || !view) return;
    hidePopover();
    const intent = clickIntent(view, item);
    try {
      if (intent.type === "hide") layout.explorer.hide();
      else {
        if (intent.show) layout.explorer.show();
        if (intent.type === "focus") layout.focus(intent.tabId);
        else if (item.kind === "entry") revealEntry(layout, item.entry);
      }
    } catch (error) {
      if (!isWorkspaceUnavailable(error)) console.warn("[Toolkit 右侧活动栏] 操作失败", error);
    }
    schedule();
  }

  const onClick = (event: unknown) => {
    const target = eventTarget(event);
    if (target?.closest("[data-rail-toggle]")) {
      try {
        binding?.layout.explorer.hide();
      } catch {
        /* 工作区不可用。 */
      }
      schedule();
      return;
    }
    const button = target?.closest("[data-rail-key]");
    if (!target || !button || !view) return;
    const key = button.getAttribute("data-rail-key");
    const item = view.items.find((candidate) => candidate.key === key);
    if (!item) return;
    if (item.kind === "tab" && target.closest("[data-rail-close]")) {
      try {
        binding?.layout.close(item.tab.id);
      } catch {
        /* 页签已关闭或工作区不可用。 */
      }
      schedule();
      return;
    }
    activate(item);
  };
  parts.root.addEventListener("click", onClick);

  // 宿主 React 重渲染可能替换 shell 或 Explorer；忽略活动栏自身的变化以免回环。
  const observer = new MutationObserver((records: readonly SidebarMutation[]) => {
    if (records.every((record) => parts.root.contains(record.target))) return;
    schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  const unwatchRoute = watchWorkspaceRoute(schedule);
  const unsubscribeLocale = subscribeLocale(schedule);
  window.addEventListener("resize", schedule);
  sync();

  return () => {
    if (disposed) return;
    disposed = true;
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    observer.disconnect();
    unwatchRoute();
    unsubscribeLocale();
    window.removeEventListener("resize", schedule);
    parts.root.removeEventListener("click", onClick);
    unbind();
    detach();
    releaseStyle();
  };
}
