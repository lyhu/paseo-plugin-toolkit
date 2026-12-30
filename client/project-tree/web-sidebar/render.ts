import { Platform } from "react-native";
import type { Element, WebDocument } from "../../platform/web/dom-types";
import { tr } from "../../platform/i18n";
import { nativeProjectGroups } from "../../workbench/native-groups";
import { visibleTreeRows } from "../../../shared/project-tree/projection";
import { createSidebarMenuController } from "./menu";
import { indexNativeWorkspaceRows, readWindowComputedBg } from "./native-bridge";
import { renderContainerRow, renderWorkspaceRows } from "./rows";
import { getSidebarMountState, type RenderedWorkspace } from "./state";
import {
  buildSidebarStyles,
  createButton,
  createElement,
  type RenderProjectSidebarOptions,
} from "./types";

declare const document: WebDocument;

export function renderProjectSidebar(container: Element, options: RenderProjectSidebarOptions) {
  if (Platform.OS !== "web") return;
  const mountState = getSidebarMountState(container);
  let state = mountState.renderState;
  if (!state) {
    state = { options: { ...options }, rows: new Map() };
    mountState.renderState = state;
  } else {
    const incoming = options;
    for (const key of Object.keys(state.options)) Reflect.deleteProperty(state.options, key);
    Object.assign(state.options, incoming);
  }
  options = state.options;
  const renderState = state;
  if (mountState.menuCleanup) {
    if (
      state.menuOwnerId &&
      !options.snapshot.tree.nodes.some((node) => node.id === state.menuOwnerId)
    ) {
      mountState.menuCleanup();
    } else {
      // A polling update must not tear down the menu or its anchor while it is in use.
      state.refreshPending = true;
      return;
    }
  }
  state.refreshPending = false;
  const previousRows = state.rows;
  const nextRows = new Map<string, RenderedWorkspace>();
  state.rows = nextRows;
  const { snapshot, theme, collapsed } = options;
  const originals = mountState.workspaceRowIndex ?? indexNativeWorkspaceRows();
  const colors = theme.colors;
  const cleanRow = (row: RenderedWorkspace) => {
    for (const cleanup of row.cleanups) cleanup();
  };
  const allCleanups: Array<() => void> = [
    () => {
      for (const row of previousRows.values()) cleanRow(row);
      previousRows.clear();
    },
  ];
  mountState.workspaceCleanups = allCleanups;
  const bindings = mountState.workspaceBindings;
  bindings.length = 0;

  const scrollBody = renderState.scrollBody;
  const scrollTop = scrollBody?.scrollTop ?? 0;
  // 复用已有 <style> 节点避免每次重绘重新解析样式表。
  let style = renderState.styleElement;
  if (scrollBody) {
    // Keep the native scrollbar alive while refreshing the header and rows.
    while (container.firstElementChild && container.firstElementChild !== scrollBody) {
      const child = container.firstElementChild;
      if (child === style) break;
      child.remove();
    }
    if (style && style.parentElement === container) {
      let cursor = style.nextElementSibling;
      while (cursor && cursor !== scrollBody) {
        const next = cursor.nextElementSibling;
        cursor.remove();
        cursor = next;
      }
    }
  } else {
    container.textContent = "";
    style = undefined;
  }
  Object.assign(container.style, {
    color: colors.foreground,
    background: colors.surface0,
    fontFamily: "inherit",
    fontSize: "14px",
  });
  const css = buildSidebarStyles(colors);
  if (!style || style.parentElement !== container) {
    style = document.createElement("style");
    style.textContent = css;
    if (scrollBody) container.insertBefore(style, scrollBody);
    else container.appendChild(style);
    renderState.styleElement = style;
  } else if (style.textContent !== css) {
    style.textContent = css;
  }

  const nativeGroups = nativeProjectGroups(
    Object.values(snapshot.catalogs).flatMap((catalog) => catalog.projects),
  );
  const nativeRows = Array.from(document.querySelectorAll('[data-testid^="sidebar-project-row-"]'));
  const contextKey = JSON.stringify([
    Object.values(snapshot.catalogs).map((catalog) => catalog.projects),
    colors,
    [
      options.openSession,
      options.toggleSessions,
      options.renameWorkspace,
      options.workspaceMenuExtras,
    ].map(Boolean),
  ]);
  if (options.scope) {
    const scope = options.scope;
    const bar = createElement("div", container);
    if (scrollBody) container.insertBefore(bar, scrollBody);
    bar.setAttribute("data-toolkit-sidebar-scope", "true");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", tr("工作台视图"));
    Object.assign(bar.style, {
      display: "flex",
      alignItems: "center",
      gap: "4px",
      margin: "0 8px 6px",
      padding: "2px",
      borderRadius: "8px",
      background: colors.surface1,
      flexShrink: "0",
    });
    const tabs: Array<{ id: "all" | "groups"; label: string }> = [
      { id: "all", label: tr("全部项目 {0}", { "0": scope.allCount }) },
      { id: "groups", label: tr("分组") },
    ];
    for (const tab of tabs) {
      const selected = scope.active === tab.id;
      const item = createButton(bar, tab.label, () => scope.select(tab.id), colors, false);
      item.setAttribute("data-toolkit-scope-option", tab.id);
      item.setAttribute("aria-pressed", String(selected));
      Object.assign(item.style, {
        flex: "1",
        textAlign: "center",
        fontSize: "12px",
        fontWeight: selected ? "600" : "500",
        padding: "5px 8px",
        borderRadius: "6px",
        background: selected ? colors.surface2 : "transparent",
        color: selected ? colors.foreground : colors.foregroundMuted,
      });
    }
  }
  const body = scrollBody ?? createElement("div", container);
  body.textContent = "";
  renderState.scrollBody = body;
  Object.assign(body.style, { flex: "1", overflow: "auto", minHeight: "0", padding: "0 8px 12px" });
  if (snapshot.organizationError) {
    const error = createElement("p", body, snapshot.organizationError);
    Object.assign(error.style, {
      color: colors.foregroundMuted,
      fontSize: "12px",
      padding: "0 8px",
    });
  }

  const rerender = () => renderProjectSidebar(container, { ...renderState.options });
  const { showMenu } = createSidebarMenuController({
    container,
    mountState,
    renderState,
    colors,
    rerender,
  });

  if (!snapshot.hosts.length) createElement("p", body, tr("正在读取项目…"));
  for (const host of snapshot.hosts) {
    if (snapshot.errors[host.serverId]) {
      const error = createElement("p", body, `${host.label}: ${snapshot.errors[host.serverId]}`);
      Object.assign(error.style, {
        color: colors.foregroundMuted,
        fontSize: "12px",
        padding: "0 8px",
      });
    }
  }

  const rowsCtx = {
    container,
    body,
    snapshot,
    colors,
    collapsed,
    mountState,
    renderState,
    nativeGroups,
    nativeRows,
    originals,
    contextKey,
    previousRows,
    nextRows,
    allCleanups,
    bindings,
    cleanRow,
    showMenu,
    rerender,
    readWindowBg: readWindowComputedBg,
  };

  for (const entry of visibleTreeRows(snapshot.tree, { collapsed })) {
    if (entry.showContainer) renderContainerRow(rowsCtx, entry);
    if ((entry.showContainer && collapsed.has(entry.node.id)) || entry.node.kind === "folder")
      continue;
    renderWorkspaceRows(rowsCtx, entry);
  }
  for (const row of previousRows.values()) cleanRow(row);
  previousRows.clear();
  if (snapshot.hosts.length && !snapshot.tree.nodes.length)
    createElement("p", body, tr("暂无项目"));
  body.scrollTop = scrollTop;
}
