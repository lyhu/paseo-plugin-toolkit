import { describe, expect, it } from "vitest";
import { formatDiffCount, sessionVisible, workspaceDirectoryLabel } from "./types";
import type { CatalogWorkspace } from "../../workbench/catalog";

describe("web-sidebar pure helpers", () => {
  it("formats compact diff counts in lowercase", () => {
    expect(formatDiffCount(0)).toBe("0");
    expect(formatDiffCount(42)).toBe("42");
    expect(formatDiffCount(1250)).toBe("1.3k");
  });

  it("prefers worktreeSlug and collapses home directory prefix", () => {
    const base = {
      id: "w1",
      serverId: "local",
      projectId: "p1",
      name: "main",
      cwd: "/Users/alice/projects/app",
    } as CatalogWorkspace;
    expect(workspaceDirectoryLabel(base)).toBe("~/projects/app");
    expect(workspaceDirectoryLabel({ ...base, cwd: "/home/bob/work" })).toBe("~/work");
    expect(workspaceDirectoryLabel({ ...base, worktreeSlug: " feat-x " })).toBe("feat-x");
  });

  it("resolves session visibility with workspace override > project override > default", () => {
    const overrides = new Map<string, boolean>([
      ["p1", true],
      ["local:w1", false],
    ]);
    expect(sessionVisible(overrides, true, "local:w1", "p1")).toBe(false);
    expect(sessionVisible(overrides, false, "local:w2", "p1")).toBe(true);
    expect(sessionVisible(overrides, false, "local:w3", "p2")).toBe(false);
    expect(sessionVisible(undefined, true, "local:w1", "p1")).toBe(true);
  });
});
