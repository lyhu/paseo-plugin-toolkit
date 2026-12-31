import type { PluginLayoutTab, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { describe, expect, it } from "vitest";
import {
  clickIntent,
  deriveRail,
  GITFLUX_PANEL_ID,
  railSignature,
  tabOutsideExplorer,
  type RailContext,
} from "./model";

const tab = (
  id: string,
  panelId: string,
  paneId: string | null,
  locations: PluginLayoutTab["locations"] = ["explorer"],
): PluginLayoutTab => ({ id, panelId, paneId, params: {}, locations, title: id, modified: false });

function layout(input: {
  explorer?: { tabs: PluginLayoutTab[]; active: string | null } | null;
  main?: PluginLayoutTab[];
  visible?: boolean;
}): PluginWorkspaceLayoutState {
  const main = input.main ?? [];
  const explorer = input.explorer ?? null;
  return {
    panes: [
      { id: "main", kind: "main", tabIds: main.map((t) => t.id), activeTabId: main[0]?.id ?? null },
      ...(explorer
        ? [
            {
              id: "ex",
              kind: "explorer" as const,
              tabIds: explorer.tabs.map((t) => t.id),
              activeTabId: explorer.active,
            },
          ]
        : []),
    ],
    tabs: [...main, ...(explorer?.tabs ?? [])],
    focusedPaneId: "main",
    focusedTabId: main[0]?.id ?? null,
    explorer: { visible: input.visible ?? !!explorer },
  };
}

const context: RailContext = {
  isGit: true,
  dirty: false,
  sessionList: true,
  gitfluxMissing: false,
};
const files = tab("t-files", "paseo/files", "ex");
const changes = tab("t-changes", "paseo/changes", "ex");
const sessions = tab("t-sessions", "dev-toolkit/session-title", "ex");

describe("explorer rail model", () => {
  it("lists the four entries in order and highlights the Explorer's active tab", () => {
    const view = deriveRail(
      layout({ explorer: { tabs: [files, changes], active: "t-changes" } }),
      context,
    );
    expect(view.items.map((item) => item.key)).toEqual(["files", "changes", "sessions", "gitflux"]);
    expect(view.items.filter((item) => item.active).map((item) => item.key)).toEqual(["changes"]);
    expect(view).toMatchObject({ expanded: true, title: "更改", titleIsLabel: true });
  });

  it("matches the session list by panel segment so dev installs still highlight", () => {
    const view = deriveRail(
      layout({ explorer: { tabs: [sessions], active: "t-sessions" } }),
      context,
    );
    expect(view.items.find((item) => item.active)?.key).toBe("sessions");
  });

  it("does not highlight anything while the Explorer is collapsed", () => {
    const view = deriveRail(layout({ explorer: null, visible: false }), context);
    expect(view.expanded).toBe(false);
    expect(view.items.some((item) => item.active)).toBe(false);
    expect(view.title).toBeNull();
  });

  it("hides git entries outside git workspaces and sessions when the list is off", () => {
    const view = deriveRail(layout({ explorer: null }), {
      ...context,
      isGit: false,
      sessionList: false,
    });
    expect(view.items.map((item) => item.key)).toEqual(["files"]);
  });

  it("puts the dirty dot on GitFlux, or on Changes when GitFlux is missing", () => {
    const dirty = { ...context, dirty: true };
    const dots = (ctx: RailContext) =>
      deriveRail(layout({ explorer: null }), ctx)
        .items.filter((item) => item.kind === "entry" && item.dot)
        .map((item) => item.key);
    expect(dots(dirty)).toEqual(["gitflux"]);
    expect(dots({ ...dirty, gitfluxMissing: true })).toEqual(["changes"]);
    const gitflux = deriveRail(layout({ explorer: null }), {
      ...dirty,
      gitfluxMissing: true,
    }).items.find((item) => item.key === "gitflux");
    expect(gitflux).toMatchObject({ unavailable: true, dot: false });
  });

  it("gives other Explorer tabs a generic entry titled by the host tab", () => {
    const other = tab("t-term", "paseo/terminal", "ex", ["workspace", "explorer"]);
    const view = deriveRail(
      layout({ explorer: { tabs: [files, other], active: "t-term" } }),
      context,
    );
    expect(view.items.at(-1)).toMatchObject({ kind: "tab", key: "tab:t-term", active: true });
    expect(view).toMatchObject({ title: "t-term", titleIsLabel: false });
  });

  it("toggles: collapsed reveals, other entry switches, current entry collapses", () => {
    const expanded = deriveRail(
      layout({ explorer: { tabs: [files], active: "t-files" } }),
      context,
    );
    const filesItem = expanded.items.find((item) => item.key === "files")!;
    const changesItem = expanded.items.find((item) => item.key === "changes")!;
    expect(clickIntent(expanded, filesItem)).toEqual({ type: "hide" });
    expect(clickIntent(expanded, changesItem)).toEqual({ type: "reveal", show: false });
    const collapsed = deriveRail(layout({ explorer: null, visible: false }), context);
    expect(clickIntent(collapsed, collapsed.items[0]!)).toEqual({ type: "reveal", show: true });
  });

  it("reports a reused GitFlux tab that lives in the main pane", () => {
    const gitflux = tab("t-git", GITFLUX_PANEL_ID, "main", ["workspace", "explorer"]);
    const state = layout({ main: [gitflux], explorer: { tabs: [files], active: "t-files" } });
    expect(tabOutsideExplorer(state, "t-git")?.id).toBe("t-git");
    expect(tabOutsideExplorer(state, "t-files")).toBeNull();
  });

  it("changes its signature only when something visible changes", () => {
    const state = layout({ explorer: { tabs: [files], active: "t-files" } });
    const a = railSignature(deriveRail(state, context), "36|dark");
    expect(railSignature(deriveRail(state, context), "36|dark")).toBe(a);
    expect(railSignature(deriveRail(state, { ...context, dirty: true }), "36|dark")).not.toBe(a);
    expect(railSignature(deriveRail(state, context), "40|dark")).not.toBe(a);
  });
});
