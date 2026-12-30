import type { PluginTheme } from "@getpaseo/plugin";
import type { Element, WebDocument } from "../../platform/web/dom-types";
import {
  activeWorkspaceFromLocation,
  watchWorkspaceRoute,
} from "../../platform/host-page/route-watch";
import { tr } from "../../platform/i18n";
import {
  projectWorkspaces,
  workspaceSessionCount,
  workspaceSessions,
  type CatalogSession,
  type CatalogSnapshot,
  type CatalogWorkspace,
} from "../../workbench/catalog";
import type { NativeProjectGroup } from "../../workbench/native-groups";
import type { visibleTreeRows } from "../../../shared/project-tree/projection";
import { createWorkspaceHoverCard } from "./hover-card";
import type { SidebarMenuItem } from "./menu";
import { openNativeMenu, openNativeProjectCreate } from "./native-bridge";
import { createNativeWorkspaceMenu } from "./native-menus";
import { ensureHostBadge, mirrorNativeWorkspace } from "./native-mirror";
import type {
  RenderedWorkspace,
  SidebarMountState,
  SidebarRenderState,
  WorkspaceBinding,
} from "./state";
import {
  createButton,
  createElement,
  createGlyph,
  createHostBadge,
  markActionButton,
  sessionVisible,
} from "./types";

declare const document: WebDocument;
declare const KeyboardEvent: new (
  type: string,
  options: { key: string; bubbles: boolean },
) => unknown;
declare const MouseEvent: new (
  type: string,
  options: {
    bubbles: boolean;
    cancelable: boolean;
    clientX: number;
    clientY: number;
    button: number;
  },
) => unknown;

type VisibleTreeRow = ReturnType<typeof visibleTreeRows>[number];

export interface SidebarRowsContext {
  container: Element;
  body: Element;
  snapshot: CatalogSnapshot;
  colors: PluginTheme["colors"];
  collapsed: Set<string>;
  mountState: SidebarMountState;
  renderState: SidebarRenderState;
  nativeGroups: NativeProjectGroup[];
  nativeRows: Element[];
  originals: ReadonlyMap<string, Element>;
  contextKey: string;
  previousRows: Map<string, RenderedWorkspace>;
  nextRows: Map<string, RenderedWorkspace>;
  allCleanups: Array<() => void>;
  bindings: WorkspaceBinding[];
  cleanRow(row: RenderedWorkspace): void;
  showMenu(anchor: Element, items: SidebarMenuItem[]): void;
  rerender(): void;
  readWindowBg(node: Element): string;
}

export function renderContainerRow(ctx: SidebarRowsContext, entry: VisibleTreeRow): void {
  const {
    container,
    body,
    colors,
    collapsed,
    mountState,
    renderState,
    nativeGroups,
    nativeRows,
    allCleanups,
    showMenu,
    rerender,
    readWindowBg,
  } = ctx;
  const { node, depth, hidden } = entry;
  const { options } = renderState;
  const native =
    node.kind === "project"
      ? nativeGroups.find((group) =>
          group.members.some((member) =>
            node.members.some(
              (own) => own.serverId === member.serverId && own.projectId === member.projectId,
            ),
          ),
        )
      : undefined;
  const nativeRow =
    native &&
    nativeRows.find(
      (item) => item.getAttribute("data-testid") === `sidebar-project-row-${native.viewKey}`,
    );
  const row = createElement("div", body);
  row.setAttribute("data-toolkit-tree-row", node.id);
  Object.assign(row.style, {
    display: "flex",
    alignItems: "center",
    gap: "2px",
    marginTop: "8px",
    paddingLeft: `${depth * 14}px`,
    borderRadius: "7px",
    minHeight: "34px",
    opacity: hidden ? ".55" : "1",
  });

  let hoverTimer: ReturnType<typeof setTimeout> | undefined;
  const clearHoverTimer = () => {
    if (hoverTimer !== undefined) {
      clearTimeout(hoverTimer);
      hoverTimer = undefined;
    }
  };
  allCleanups.push(clearHoverTimer);

  row.addEventListener("mouseenter", () => {
    row.setAttribute("data-toolkit-hovered", "true");
    row.style.background = colors.surface1;
    if (!nativeRow) return;
    clearHoverTimer();
    nativeRow.dispatchEvent(
      new MouseEvent("pointerover", {
        bubbles: true,
        cancelable: true,
        clientX: 0,
        clientY: 0,
        button: 0,
      }),
    );
    hoverTimer = setTimeout(() => {
      hoverTimer = undefined;
      const background = readWindowBg(nativeRow);
      if (
        row.isConnected &&
        row.getAttribute("data-toolkit-hovered") &&
        background &&
        background !== "transparent" &&
        background !== "rgba(0, 0, 0, 0)"
      )
        row.style.background = background;
      if (nativeRow.isConnected) {
        nativeRow.dispatchEvent(
          new MouseEvent("pointerout", {
            bubbles: true,
            cancelable: true,
            clientX: 0,
            clientY: 0,
            button: 0,
          }),
        );
      }
    }, 16);
  });
  row.addEventListener("mouseleave", () => {
    clearHoverTimer();
    row.removeAttribute("data-toolkit-hovered");
    if (row.getAttribute("data-toolkit-menu-open") === null) row.style.background = "transparent";
  });

  const toggle = createButton(row, "", () => options.toggle(node.id), colors, false);
  toggle.setAttribute("aria-label", node.name);
  toggle.setAttribute("aria-expanded", String(!collapsed.has(node.id)));
  Object.assign(toggle.style, {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    flex: "1",
    minWidth: "0",
    fontWeight: "500",
    padding: "7px 4px",
  });
  const chevron = createGlyph(toggle, "chevron");
  chevron.style.transform = collapsed.has(node.id) ? "none" : "rotate(90deg)";
  chevron.style.flexShrink = "0";
  const groupDisplay = node.kind === "folder" ? options.groupDisplay?.(node.id) : undefined;
  if (node.kind === "folder") {
    const folder = createGlyph(toggle, "folder");
    folder.style.color = colors.accent;
  } else {
    const src = nativeRow?.querySelector("img")?.getAttribute("src");
    const leading = createElement(
      src ? "img" : "span",
      toggle,
      src ? undefined : [...node.name][0],
    );
    if (src) leading.setAttribute("src", src);
    Object.assign(leading.style, {
      width: "18px",
      height: "18px",
      minWidth: "18px",
      borderRadius: "4px",
      background: src ? "transparent" : colors.accent,
      color: colors.accentForeground,
      textAlign: "center",
      fontSize: "11px",
      lineHeight: "18px",
      objectFit: "contain",
    });
  }
  const title = createElement("span", toggle, node.name);
  Object.assign(title.style, {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: "0",
  });
  if (groupDisplay) {
    const actions = createElement("div", row);
    actions.setAttribute("data-toolkit-tree-actions", "true");
    const more = createButton(
      actions,
      "",
      () =>
        showMenu(more, [
          {
            label: tr("只显示工作空间"),
            icon: groupDisplay.workspacesOnly ? "check" : "directory",
            checked: groupDisplay.workspacesOnly,
            checkRole: "checkbox",
            disabled: groupDisplay.disabled,
            action: groupDisplay.toggle,
          },
        ]),
      colors,
      false,
    );
    more.setAttribute("aria-label", `${tr("分组操作")} · ${node.name}`);
    more.setAttribute("aria-haspopup", "menu");
    createGlyph(more, "more");
    markActionButton(more, "surface2");
  }
  if (node.kind === "project") {
    const actions = createElement("div", row);
    actions.setAttribute("data-toolkit-tree-actions", "true");
    actions.setAttribute("data-toolkit-native-project-actions", "true");
    Object.assign(actions.style, {
      display: "flex",
      alignItems: "center",
      gap: "2px",
      flexShrink: "0",
      paddingRight: "2px",
    });
    const add = createButton(
      actions,
      "",
      () => {
        if (native)
          void openNativeProjectCreate(native, () => add.isConnected).then((opened) => {
            if (!opened && add.isConnected) options.native();
          });
      },
      colors,
      false,
    );
    add.setAttribute("aria-label", `${tr("新建 workspace")} · ${node.name}`);
    add.setAttribute("title", tr("新建 workspace"));
    const plusIcon = nativeRow
      ?.querySelector('[data-testid^="sidebar-project-new-worktree-"] svg')
      ?.cloneNode(true);
    if (plusIcon) {
      plusIcon.setAttribute("stroke", "currentColor");
      add.appendChild(plusIcon);
    } else createGlyph(add, "plus", 15, "2");
    markActionButton(add, "sidebar");
    if (!nativeRow?.querySelector('[data-testid^="sidebar-project-new-worktree-"]'))
      add.setAttribute("disabled", "true");
    const more = createButton(
      actions,
      "",
      () => {
        if (!nativeRow) return;
        const cleanup = () => {
          if (mountState.menuCleanup !== close) return;
          mountState.menuCleanup = undefined;
          renderState.menuOwnerId = undefined;
          row.removeAttribute("data-toolkit-menu-open");
          if (!row.getAttribute("data-toolkit-hovered")) row.style.background = "transparent";
          if (renderState.refreshPending && container.isConnected) rerender();
        };
        const close = () => {
          document.body.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
          cleanup();
        };
        row.setAttribute("data-toolkit-menu-open", "true");
        renderState.menuOwnerId = node.id;
        mountState.menuCleanup = close;
        if (!openNativeMenu(nativeRow, more, { alignEnd: true, onClose: cleanup })) {
          cleanup();
          options.native();
        }
      },
      colors,
      false,
    );
    more.setAttribute("aria-label", `${tr("项目操作")} · ${node.name}`);
    more.setAttribute("title", tr("项目操作"));
    more.setAttribute("aria-haspopup", "menu");
    const moreIcon = nativeRow
      ?.querySelector('[data-testid^="sidebar-project-kebab-"] svg')
      ?.cloneNode(true);
    if (moreIcon) {
      moreIcon.setAttribute("stroke", "currentColor");
      more.appendChild(moreIcon);
    } else createGlyph(more, "more", 14);
    markActionButton(more, "surface2");
    if (!nativeRow?.querySelector('[data-testid^="sidebar-project-kebab-"]'))
      more.setAttribute("disabled", "true");
  }
}

export function renderWorkspaceRows(ctx: SidebarRowsContext, entry: VisibleTreeRow): void {
  const {
    body,
    snapshot,
    colors,
    renderState,
    nativeGroups,
    originals,
    contextKey,
    previousRows,
    nextRows,
    allCleanups,
    bindings,
    cleanRow,
    showMenu,
  } = ctx;
  const { node, depth, hidden, showContainer } = entry;
  if (node.kind !== "project") return;
  const { options } = renderState;
  const sourceProjectId = (id: string) => options.projectSourceId?.(id) ?? id;
  const workspaceSessionsVisible = (workspace: CatalogWorkspace, projectId: string) =>
    sessionVisible(
      options.sessionVisibility,
      options.showSessionsByDefault ?? false,
      `${workspace.serverId}:${workspace.id}`,
      sourceProjectId(projectId),
    );
  const workspaceDepth = depth + (showContainer ? 1 : 0);

  for (const workspace of projectWorkspaces(snapshot, node.members, sourceProjectId(node.id))) {
    const host = snapshot.hosts.find((item) => item.serverId === workspace.serverId);
    const online = host?.status === "online";
    const sessionsOpen = Boolean(
      options.openSession && workspaceSessionsVisible(workspace, node.id),
    );
    const sessions = sessionsOpen ? workspaceSessions(snapshot, workspace) : [];
    const sessionCount = workspaceSessionCount(snapshot, workspace);
    const previousRule = body.lastElementChild?.getAttribute("data-toolkit-workspace-rule-edge");
    const cacheId = JSON.stringify([node.id, workspace.serverId, workspace.id]);
    const key = JSON.stringify([
      workspace,
      host,
      node.id,
      node.parentId,
      workspaceDepth,
      hidden,
      sessionsOpen,
      sessions,
      sessionCount,
      options.sessionLimits?.get(JSON.stringify([workspace.serverId, workspace.id])) ?? 5,
      previousRule === "bottom",
    ]);
    const previous = previousRows.get(cacheId);
    previousRows.delete(cacheId);
    if (previous?.context === contextKey && previous.key === key) {
      for (const nodeEl of previous.elements) body.appendChild(nodeEl);
      if (previous.binding) bindings.push(previous.binding);
      allCleanups.push(() => cleanRow(previous));
      nextRows.set(cacheId, previous);
      continue;
    }
    if (previous) cleanRow(previous);
    const before = body.lastElementChild;
    const rowCleanups: Array<() => void> = [];
    const retained: RenderedWorkspace = {
      context: contextKey,
      key,
      elements: [],
      cleanups: rowCleanups,
    };
    nextRows.set(cacheId, retained);
    allCleanups.push(() => cleanRow(retained));

    // Hairline above and below every workspace row. A following row skips its top
    // rule when the previous row already ended with one, so neighbors share a line.
    const workspaceRule = (edge: "top" | "bottom") => {
      const rule = createElement("div", body);
      rule.setAttribute("data-toolkit-workspace-rule", workspace.id);
      rule.setAttribute("data-toolkit-workspace-rule-edge", edge);
      rule.setAttribute("aria-hidden", "true");
      Object.assign(rule.style, {
        height: "1px",
        margin: "4px 8px",
        background: colors.border,
        opacity: ".55",
        pointerEvents: "none",
      });
    };
    if (previousRule !== "bottom") workspaceRule("top");

    const workspaceRow = createElement("div", body);
    workspaceRow.setAttribute(
      "data-toolkit-tree-row",
      `workspace:${workspace.serverId}:${workspace.id}`,
    );
    workspaceRow.setAttribute("data-toolkit-workspace", workspace.id);
    Object.assign(workspaceRow.style, {
      display: "flex",
      alignItems: "center",
      gap: "2px",
      paddingLeft: `${workspaceDepth * 14 + 2}px`,
      borderRadius: "8px",
      opacity: online && !hidden ? "1" : ".55",
      position: "relative",
    });
    const content = createButton(
      workspaceRow,
      "",
      () => {
        if (online) options.open(workspace);
      },
      colors,
      false,
    );
    let hovered = false;
    let nativeSelected = false;
    const routeMatches = () => {
      const active = activeWorkspaceFromLocation();
      return active?.serverId === workspace.serverId && active.workspaceId === workspace.id;
    };
    let routeSelected = routeMatches();
    let selected = routeSelected;
    // Native selected rows use surfaceSidebarSelected (dark: surface2). The plugin
    // theme omits that token, so keep the color read from the hidden native row.
    let selectedBackground = colors.surface2;
    const paintBackdrop = () => {
      selected = nativeSelected || routeSelected;
      workspaceRow.style.background = selected
        ? selectedBackground
        : hovered
          ? colors.surface1
          : "transparent";
      workspaceRow.setAttribute("aria-selected", String(selected));
    };
    paintBackdrop();
    rowCleanups.push(
      watchWorkspaceRoute(() => {
        const next = routeMatches();
        if (next === routeSelected) return;
        routeSelected = next;
        paintBackdrop();
      }),
    );
    const hostLabel = host?.label?.trim() || workspace.serverId;
    const hoverCard = createWorkspaceHoverCard({
      anchor: workspaceRow,
      workspace,
      hostLabel,
      colors,
      renderState,
    });
    rowCleanups.push(hoverCard.close);
    workspaceRow.addEventListener("mouseenter", () => {
      hovered = true;
      paintBackdrop();
      hoverCard.open();
    });
    workspaceRow.addEventListener("mouseleave", () => {
      hovered = false;
      paintBackdrop();
      hoverCard.scheduleClose();
    });
    content.setAttribute("aria-label", `${workspace.name} · ${host?.label ?? workspace.serverId}`);
    Object.assign(content.style, {
      flex: "1",
      minWidth: "0",
      padding: "0",
      lineHeight: "20px",
    });
    if (!online) content.setAttribute("disabled", "true");
    const fallback = () => {
      content.textContent = "";
      Object.assign(content.style, {
        display: "flex",
        alignItems: "center",
        gap: "12px",
        padding: "8px 4px 8px 12px",
      });
      const dot = createElement("span", content);
      Object.assign(dot.style, {
        width: "6px",
        height: "6px",
        flexShrink: "0",
        borderRadius: "50%",
        background: colors.foregroundMuted,
        opacity: ".45",
      });
      const details = createElement("span", content);
      Object.assign(details.style, { minWidth: "0", display: "flex", flexDirection: "column" });
      const name = createElement("span", details, workspace.name);
      Object.assign(name.style, {
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      });
      const meta = createElement("span", details);
      Object.assign(meta.style, {
        display: "flex",
        alignItems: "center",
        minWidth: "0",
        marginTop: "2px",
      });
      createHostBadge(meta, hostLabel, colors, online ? "" : ` · ${tr("离线")}`);
    };
    let mirrored: Element | undefined;
    let initialized = false;
    let unmirror = () => {};
    const attach = (source?: Element) => {
      if (initialized && source === mirrored) return;
      initialized = true;
      mirrored = source;
      unmirror();
      if (source) {
        Object.assign(content.style, { display: "block", padding: "0" });
        unmirror = mirrorNativeWorkspace(
          source,
          content,
          (active, background) => {
            nativeSelected = active;
            if (background && background !== "transparent" && background !== "rgba(0, 0, 0, 0)")
              selectedBackground = background;
            paintBackdrop();
          },
          (clone) => ensureHostBadge(clone, workspace.name, hostLabel, colors),
        );
      } else {
        nativeSelected = false;
        paintBackdrop();
        unmirror = () => {};
        fallback();
      }
    };
    attach(originals.get(`sidebar-workspace-row-${workspace.serverId}:${workspace.id}`));
    retained.binding = {
      expected: `sidebar-workspace-row-${workspace.serverId}:${workspace.id}`,
      attach,
    };
    bindings.push(retained.binding);
    rowCleanups.push(() => unmirror());

    // Overlay the overflow button so it does not reserve a column. The mirrored
    // timestamp then sits on the row's right edge, and hides while the button shows.
    const actions = createElement("div", workspaceRow);
    actions.setAttribute("data-toolkit-tree-actions", "true");
    Object.assign(actions.style, {
      position: "absolute",
      top: "0",
      right: "5px",
      bottom: "0",
      display: "flex",
      alignItems: "center",
      flexShrink: "0",
    });
    let more: Element;
    const nativeMenu = createNativeWorkspaceMenu({
      workspace,
      groups: nativeGroups,
      colors,
      workspaceMenuExtras: options.workspaceMenuExtras
        ? () => options.workspaceMenuExtras!(workspace, sourceProjectId(node.id))
        : undefined,
      fallback(anchor) {
        const isHidden = !workspaceSessionsVisible(workspace, sourceProjectId(node.id));
        showMenu(anchor, [
          {
            label: tr("重命名 workspace"),
            icon: "rename",
            action: () => options.renameWorkspace?.(workspace),
            disabled: !online,
          },
          ...(options.toggleSessions
            ? [
                {
                  label: tr(isHidden ? "显示会话" : "隐藏会话"),
                  icon: "session" as const,
                  separatorBefore: true,
                  action: () =>
                    options.toggleSessions?.(
                      `${workspace.serverId}:${workspace.id}`,
                      sourceProjectId(node.id),
                    ),
                },
              ]
            : []),
          {
            label: tr("切换原生视图"),
            icon: "native" as const,
            separatorBefore: true,
            action: options.native,
          },
        ]);
      },
    });
    rowCleanups.push(() => nativeMenu.dispose());
    const openMenu = () => {
      hoverCard.close();
      return nativeMenu.open(more);
    };
    more = createButton(
      actions,
      "",
      () => {
        void openMenu();
      },
      colors,
      false,
    );
    more.setAttribute("aria-label", `${tr("工作区操作")} · ${workspace.name}`);
    createGlyph(more, "more");
    markActionButton(more, "surface2");
    workspaceRow.addEventListener("contextmenu", (event) => {
      (event as { preventDefault(): void }).preventDefault();
      void openMenu();
    });
    workspaceRule("bottom");

    if (sessionsOpen) {
      renderWorkspaceSessions({
        body,
        workspace,
        workspaceDepth,
        hidden,
        online,
        sessions,
        sessionCount,
        colors,
        sessionLimits: options.sessionLimits,
        openSession: options.openSession,
        loadSessions: options.loadSessions,
      });
    }
    for (
      let nodeEl = before ? before.nextElementSibling : body.firstElementChild;
      nodeEl;
      nodeEl = nodeEl.nextElementSibling
    )
      retained.elements.push(nodeEl);
  }
}

function renderWorkspaceSessions(params: {
  body: Element;
  workspace: CatalogWorkspace;
  workspaceDepth: number;
  hidden: boolean;
  online: boolean;
  sessions: CatalogSession[];
  sessionCount: number;
  colors: PluginTheme["colors"];
  sessionLimits?: Map<string, number>;
  openSession?(workspace: CatalogWorkspace, session: CatalogSession): void;
  loadSessions?(): void;
}): void {
  const {
    body,
    workspace,
    workspaceDepth,
    hidden,
    online,
    sessions,
    sessionCount,
    colors,
    openSession,
    loadSessions,
  } = params;
  const sessionList = createElement("div", body);
  sessionList.setAttribute("data-toolkit-workspace-sessions", workspace.id);
  sessionList.setAttribute("role", "group");
  sessionList.style.opacity = hidden ? ".55" : "1";
  sessionList.setAttribute("aria-label", workspace.name);
  const key = JSON.stringify([workspace.serverId, workspace.id]);
  const limits = params.sessionLimits ?? new Map<string, number>();
  const renderSessions = () => {
    sessionList.textContent = "";
    const limit = limits.get(key) ?? 5;
    const visible = Math.min(limit, sessions.length);
    const styleSession = (item: Element) =>
      Object.assign(item.style, {
        display: "flex",
        alignItems: "center",
        gap: "8px",
        width: "100%",
        minWidth: "0",
        boxSizing: "border-box",
        padding: `7px 10px 7px ${workspaceDepth * 14 + 18}px`,
      });
    for (const session of sessions.slice(0, visible)) {
      const title = session.title?.trim() || tr("未命名会话");
      const item = createButton(sessionList, "", () => openSession?.(workspace, session), colors);
      item.setAttribute("data-toolkit-session", session.id);
      item.setAttribute("aria-label", title);
      item.setAttribute("title", title);
      if (!online) item.setAttribute("disabled", "true");
      styleSession(item);
      const sessionIcon = createGlyph(item, "session");
      sessionIcon.setAttribute("data-toolkit-session-icon", "true");
      Object.assign(sessionIcon.style, { color: colors.foregroundMuted, flexShrink: "0" });
      const name = createElement("span", item, title);
      Object.assign(name.style, {
        flex: "1",
        minWidth: "0",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      });
      const parsedUpdatedAt = Date.parse(session.updatedAt);
      const age = Number.isNaN(parsedUpdatedAt) ? null : Math.max(0, Date.now() - parsedUpdatedAt);
      const time = createElement(
        "span",
        item,
        age === null
          ? ""
          : age >= 86400000
            ? `${Math.floor(age / 86400000)}d`
            : age >= 3600000
              ? `${Math.floor(age / 3600000)}h`
              : `${Math.floor(age / 60000)}m`,
      );
      Object.assign(time.style, {
        color: colors.foregroundMuted,
        fontSize: "12px",
        flexShrink: "0",
      });
      time.setAttribute("title", session.updatedAt);
    }
    const control = (label: string, next: number) => {
      const item = createButton(
        sessionList,
        label,
        () => {
          limits.set(key, next);
          if (next > sessions.length) loadSessions?.();
          renderSessions();
        },
        colors,
      );
      styleSession(item);
      if (!online && next > sessions.length) item.setAttribute("disabled", "true");
      item.style.color = colors.foregroundMuted;
    };
    if (visible < sessionCount)
      control(tr("更多会话({0})", { 0: sessionCount - visible }), visible + 5);
    if (visible > 5) control(tr("收起会话({0})", { 0: visible - 5 }), 5);
  };
  renderSessions();
}
