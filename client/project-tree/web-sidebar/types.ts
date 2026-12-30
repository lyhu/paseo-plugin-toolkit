import type { PluginTheme } from "@getpaseo/plugin";
import type { Element, WebDocument } from "../../platform/web/dom-types";
import type { CatalogSession, CatalogSnapshot, CatalogWorkspace } from "../../workbench/catalog";

declare const document: WebDocument;

export interface WorkspaceMenuExtra {
  key: string;
  label: string;
  glyph?: string;
  disabled?: boolean;
  action(): void;
}

export interface RenderProjectSidebarOptions {
  snapshot: CatalogSnapshot;
  theme: PluginTheme;
  collapsed: Set<string>;
  toggle(id: string): void;
  open(workspace: CatalogWorkspace): void;
  openSession?(workspace: CatalogWorkspace, session: CatalogSession): void;
  sessionLimits?: Map<string, number>;
  sessionVisibility?: ReadonlyMap<string, boolean>;
  showSessionsByDefault?: boolean;
  toggleSessions?(id: string, projectId?: string): void;
  workspaceMenuExtras?(workspace: CatalogWorkspace, projectId: string): WorkspaceMenuExtra[];
  loadSessions?(): void;
  native(): void;
  scope?: {
    active: "all" | "groups";
    allCount: number;
    select(scope: "all" | "groups"): void;
  };
  projectSourceId?(id: string): string;
  groupDisplay?(
    id: string,
  ): { workspacesOnly: boolean; disabled: boolean; toggle(): void } | undefined;
  renameWorkspace?(workspace: CatalogWorkspace): void;
}

export type GlyphKind =
  | "folder"
  | "directory"
  | "session"
  | "chevron"
  | "plus"
  | "more"
  | "diff"
  | "server"
  | "branch"
  | "copy"
  | "check"
  | "rename"
  | "native";

export const DEFAULT_MENU_GLYPH_PATH =
  "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z";

/** Lucide geometry, kept here so the web adapter renders the same icons as the native card. */
export const glyphShapes: Record<GlyphKind, Array<[string, Record<string, string>]>> = {
  folder: [["path", { d: "M3 7V5h6l2 2h10v12H3Z" }]],
  session: [["path", { d: DEFAULT_MENU_GLYPH_PATH }]],
  directory: [
    [
      "path",
      {
        d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
      },
    ],
  ],
  chevron: [["path", { d: "m9 5 7 7-7 7" }]],
  plus: [["path", { d: "M12 5v14M5 12h14" }]],
  more: [["path", { d: "M12 5h.01M12 12h.01M12 19h.01", "stroke-width": "3" }]],
  diff: [
    [
      "path",
      {
        d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
      },
    ],
    ["path", { d: "M9 10h6" }],
    ["path", { d: "M12 13V7" }],
    ["path", { d: "M9 17h6" }],
  ],
  server: [
    ["rect", { width: "20", height: "8", x: "2", y: "2", rx: "2", ry: "2" }],
    ["rect", { width: "20", height: "8", x: "2", y: "14", rx: "2", ry: "2" }],
    ["line", { x1: "6", x2: "6.01", y1: "6", y2: "6" }],
    ["line", { x1: "6", x2: "6.01", y1: "18", y2: "18" }],
  ],
  branch: [
    ["path", { d: "M15 6a9 9 0 0 0-9 9V3" }],
    ["circle", { cx: "18", cy: "6", r: "3" }],
    ["circle", { cx: "6", cy: "18", r: "3" }],
  ],
  copy: [
    ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }],
    ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
  ],
  check: [["path", { d: "M20 6 9 17l-5-5" }]],
  rename: [["path", { d: "m16 3 5 5M4 15 16 3a2.1 2.1 0 0 1 5 5L9 20l-6 1Z" }]],
  native: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
    ["path", { d: "M9 3v18M3 9h6" }],
  ],
};

const compactDiffFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** Workspace 级覆盖优先于所属展示项目，其次回退到设备默认设置。 */
export function sessionVisible(
  overrides: ReadonlyMap<string, boolean> | undefined,
  defaultVisible: boolean,
  id: string,
  projectId?: string,
): boolean {
  return (
    overrides?.get(id) ?? (projectId ? overrides?.get(projectId) : undefined) ?? defaultVisible
  );
}

export const formatDiffCount = (value: number) => compactDiffFormatter.format(value).toLowerCase();

/** Mirrors the native workspace card's path label, including the worktree slug when present. */
export const workspaceDirectoryLabel = (workspace: CatalogWorkspace) =>
  workspace.worktreeSlug?.trim() || (workspace.cwd ?? "").replace(/^\/(?:Users|home)\/[^/]+/, "~");

export function createElement(tag: string, parent: Element, text?: string): Element {
  const child = document.createElement(tag);
  if (text) child.textContent = text;
  parent.appendChild(child);
  return child;
}

export function createButton(
  parent: Element,
  text: string,
  click: () => void,
  colors: PluginTheme["colors"],
  hover = true,
): Element {
  const child = createElement("button", parent, text);
  child.setAttribute("type", "button");
  child.setAttribute("aria-label", text);
  Object.assign(child.style, {
    border: "0",
    background: "transparent",
    color: "inherit",
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
    padding: "7px 10px",
    borderRadius: "6px",
    transition: "background-color 120ms ease-out",
  });
  child.addEventListener("click", click);
  if (hover) {
    child.addEventListener("mouseenter", () => {
      if (child.getAttribute("disabled") !== null) return;
      child.style.background = colors.surface1;
    });
    child.addEventListener("mouseleave", () => {
      child.style.background = "transparent";
    });
  }
  return child;
}

export function createSvgPathIcon(
  pathD: string,
  options: { size?: number; stroke?: string; strokeWidth?: string } = {},
): Element {
  const size = options.size ?? 16;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: options.stroke ?? "currentColor",
    "stroke-width": options.strokeWidth ?? "1.6",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }))
    svg.setAttribute(key, value);
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
  shape.setAttribute("d", pathD);
  svg.appendChild(shape);
  return svg;
}

export function createGlyph(
  parent: Element,
  kind: GlyphKind,
  size = 16,
  strokeWidth = "1.6",
): Element {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [key, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": strokeWidth,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }))
    svg.setAttribute(key, value);
  for (const [tag, attributes] of glyphShapes[kind]) {
    const shape = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) shape.setAttribute(key, value);
    svg.appendChild(shape);
  }
  parent.appendChild(svg);
  return svg;
}

/** 原生 meta 行的 host 徽标：12px 服务器图标 + 主机名，与原生 HostBadge 同款。 */
export function createHostBadge(
  parent: Element,
  label: string,
  colors: PluginTheme["colors"],
  suffix = "",
): Element {
  const badge = createElement("div", parent);
  Object.assign(badge.style, {
    display: "flex",
    alignItems: "center",
    gap: "3px",
    minWidth: "0",
    flexShrink: "1",
  });
  const svg = createGlyph(badge, "server", 12, "2");
  svg.style.color = colors.foregroundMuted;
  svg.style.flexShrink = "0";
  const text = createElement("span", badge, `${label}${suffix}`);
  Object.assign(text.style, {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: colors.foregroundMuted,
    fontSize: "12px",
    lineHeight: "16px",
  });
  return badge;
}

/**
 * Native project-row actions are 24×24, radius md.
 * Plus uses surfaceSidebarHover (light surface3, dark surface1); kebab uses surface2.
 */
export function markActionButton(child: Element, hover: "sidebar" | "surface2"): void {
  child.setAttribute("data-toolkit-row-action", hover);
  child.classList.add("toolkit-row-action");
}

export function buildSidebarStyles(colors: PluginTheme["colors"]): string {
  return [
    "[data-toolkit-tree-actions]{opacity:0}",
    "[data-toolkit-native-project-actions]{pointer-events:none}",
    "[data-toolkit-tree-row]:hover [data-toolkit-native-project-actions],[data-toolkit-tree-row]:focus-within [data-toolkit-native-project-actions],[data-toolkit-tree-row][data-toolkit-menu-open] [data-toolkit-native-project-actions]{pointer-events:auto}",
    "[data-toolkit-tree-row]:hover [data-toolkit-tree-actions],[data-toolkit-tree-row]:focus-within [data-toolkit-tree-actions],[data-toolkit-tree-row][data-toolkit-menu-open] [data-toolkit-tree-actions],[data-toolkit-workspace][aria-selected='true'] [data-toolkit-tree-actions]{opacity:1}",
    "[data-toolkit-workspace]:hover [data-toolkit-workspace-time],[data-toolkit-workspace]:focus-within [data-toolkit-workspace-time],[data-toolkit-workspace][aria-selected='true'] [data-toolkit-workspace-time]{visibility:hidden}",
    "@media(hover:none){[data-toolkit-tree-actions]{opacity:1}[data-toolkit-native-project-actions]{pointer-events:auto}[data-toolkit-workspace-time]{visibility:hidden}}",
    `.toolkit-row-action{box-sizing:border-box;width:24px!important;height:24px!important;padding:0!important;display:inline-flex!important;align-items:center;justify-content:center;flex-shrink:0;border-radius:6px!important;color:${colors.foregroundMuted}!important;background:transparent!important}`,
    `.toolkit-row-action:hover:not([disabled]),.toolkit-row-action:focus-visible:not([disabled]){color:${colors.foreground}!important}`,
    `.toolkit-row-action[data-toolkit-row-action="sidebar"]:hover:not([disabled]),.toolkit-row-action[data-toolkit-row-action="sidebar"]:focus-visible:not([disabled]){background:${colors.surface1}!important}`,
    `.toolkit-row-action[data-toolkit-row-action="surface2"]:hover:not([disabled]),.toolkit-row-action[data-toolkit-row-action="surface2"]:focus-visible:not([disabled]){background:${colors.surface2}!important}`,
  ].join("");
}
