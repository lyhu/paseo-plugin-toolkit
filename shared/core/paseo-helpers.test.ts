import { describe, expect, it } from "vitest";
import {
  expandProviderSnapshot,
  getPaseoToolLeafName,
  isAgentRunning,
  isGitHubHost,
  parseGitRemoteLocation,
} from "./paseo-helpers";

describe("isAgentRunning", () => {
  it("returns true for running turn status", () => {
    expect(isAgentRunning({ status: "running" })).toBe(true);
    expect(isAgentRunning({ status: "idle" })).toBe(false);
  });

  it("counts runningCount before count for background work", () => {
    expect(isAgentRunning({ status: "idle", backgroundWork: { runningCount: 0, count: 2 } })).toBe(
      false,
    );
    expect(isAgentRunning({ status: "idle", backgroundWork: { count: 1 } })).toBe(true);
    expect(isAgentRunning({ status: "idle", backgroundWork: { runningCount: 1 } })).toBe(true);
  });
});

describe("getPaseoToolLeafName", () => {
  it("reads mcp metadata when present", () => {
    expect(getPaseoToolLeafName("ignored", { server: "paseo", tool: "List_Agents" })).toBe(
      "list_agents",
    );
    expect(getPaseoToolLeafName("ignored", { server: "paseo_dev", tool: "create" })).toBe("create");
    expect(getPaseoToolLeafName("ignored", { server: "github", tool: "issues" })).toBeNull();
  });

  it("parses mcp__ and dotted tool names", () => {
    expect(getPaseoToolLeafName("mcp__paseo__workspace__list")).toBe("workspace__list");
    expect(getPaseoToolLeafName("mcp__paseo_local__run")).toBe("run");
    expect(getPaseoToolLeafName("paseo.agent.send")).toBe("agent.send");
    expect(getPaseoToolLeafName("mcp__other__run")).toBeNull();
    expect(getPaseoToolLeafName("plain_tool")).toBeNull();
  });
});

describe("expandProviderSnapshot", () => {
  it("expands shared thinking sets back onto models", () => {
    const expanded = expandProviderSnapshot({
      thinkingSets: [{ options: [{ id: "high", label: "High" }], defaultOptionId: "high" }],
      entries: [
        {
          provider: "codex",
          status: "ready",
          enabled: true,
          models: [
            { id: "m1", label: "M1", thinkingSet: 0 },
            { id: "m2", label: "M2" },
          ],
        },
        { provider: "empty", status: "ready", enabled: true },
      ],
    });
    expect(expanded).toEqual([
      {
        provider: "codex",
        status: "ready",
        enabled: true,
        models: [
          {
            provider: "codex",
            id: "m1",
            label: "M1",
            thinkingOptions: [{ id: "high", label: "High" }],
            defaultThinkingOptionId: "high",
          },
          { provider: "codex", id: "m2", label: "M2" },
        ],
      },
      { provider: "empty", status: "ready", enabled: true },
    ]);
  });

  it("throws when thinkingSet index is missing", () => {
    expect(() =>
      expandProviderSnapshot({
        thinkingSets: [],
        entries: [
          {
            provider: "codex",
            status: "ready",
            enabled: true,
            models: [{ id: "m1", label: "M1", thinkingSet: 0 }],
          },
        ],
      }),
    ).toThrow(RangeError);
  });
});

describe("git remote helpers", () => {
  it("recognizes GitHub cloud hosts", () => {
    expect(isGitHubHost("github.com")).toBe(true);
    expect(isGitHubHost("ssh.github.com")).toBe(true);
    expect(isGitHubHost("gitlab.com")).toBe(false);
  });

  it("parses scp and URL remotes", () => {
    expect(parseGitRemoteLocation("git@github.com:org/repo.git")).toEqual({
      transport: "scp",
      host: "github.com",
      path: "org/repo",
    });
    expect(parseGitRemoteLocation("https://github.com/org/repo.git")).toEqual({
      transport: "https",
      host: "github.com",
      port: undefined,
      path: "org/repo",
    });
    expect(parseGitRemoteLocation("ssh://git@ssh.github.com:443/org/repo.git")).toEqual({
      transport: "ssh",
      host: "ssh.github.com",
      port: "443",
      path: "org/repo",
    });
    expect(parseGitRemoteLocation("ftp://example.com/org/repo")).toBeNull();
    expect(parseGitRemoteLocation("   ")).toBeNull();
  });
});
