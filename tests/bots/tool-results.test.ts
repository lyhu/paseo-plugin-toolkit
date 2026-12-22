import { describe, expect, it } from "vitest";
import { extractToolSources, toolSource } from "../../shared/bots/tool-results";
import {
  groupActivityRows,
  layoutStream,
  type StreamRow,
  type ToolStreamRow,
} from "../../client/bots/chat/stream/model";

function step(key: string, patch: Partial<ToolStreamRow> = {}): ToolStreamRow {
  return {
    key,
    timestamp: Number(key) || 0,
    turnId: "turn-1",
    kind: "tool",
    name: "Read",
    status: "completed",
    error: null,
    detail: { type: "read", filePath: `/file-${key}.txt` },
    ...patch,
  };
}

describe("source cards", () => {
  it("keeps titles and domains, deduplicates fragments, and rejects executable or credential-bearing URLs", () => {
    const sources = extractToolSources({
      type: "search",
      query: "Paseo",
      webResults: [
        { title: "Paseo docs", url: "https://www.paseo.sh/docs#first" },
        { title: "Same page", url: "https://www.paseo.sh/docs#second" },
        { title: "Unsafe", url: "javascript:alert(1)" },
        { title: "Password", url: "https://user:secret@example.com" },
        { title: "Local file", url: "file:///etc/passwd" },
        { title: "", url: "https://example.com/page" },
      ],
    });
    expect(sources).toEqual([
      { title: "Paseo docs", url: "https://www.paseo.sh/docs#first", domain: "paseo.sh" },
      { title: "example.com", url: "https://example.com/page", domain: "example.com" },
    ]);
    expect(toolSource({ url: "data:text/html,hi" })).toBeNull();
    expect(toolSource({ url: "//example.com" })).toBeNull();
    expect(toolSource({ url: null })).toBeNull();
    expect(toolSource(null)).toBeNull();
    expect(extractToolSources({ type: "search", webResults: "malformed" } as never)).toEqual([]);
    expect(extractToolSources({ type: "search", webResults: [null] } as never)).toEqual([]);
  });

  it("finds structured MCP search results through text content envelopes", () => {
    const sources = extractToolSources(
      {
        type: "unknown",
        input: {},
        output: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                results: [
                  { title: "First", url: "https://example.com/one", snippet: "An excerpt" },
                  { name: "Second", link: "https://example.org/two", description: "More context" },
                ],
              }),
            },
          ],
        },
      },
      "mcp__web__search",
    );
    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatchObject({ title: "First", description: "An excerpt" });
    expect(sources[1]).toMatchObject({ title: "Second", domain: "example.org" });
  });

  it("does not interpret unrelated app results or arbitrary prose as source cards", () => {
    expect(
      extractToolSources(
        { type: "unknown", input: {}, output: { results: [{ url: "https://example.com" }] } },
        "gmail_send",
      ),
    ).toEqual([]);
    expect(
      extractToolSources(
        { type: "unknown", input: {}, output: "See https://example.com for details" },
        "web_search",
      ),
    ).toEqual([]);
    expect(
      extractToolSources({ type: "unknown", input: {}, output: "{invalid json" }, "web_search"),
    ).toEqual([]);
    expect(
      extractToolSources({ type: "fetch", url: "https://example.org/about", result: "Hello" }),
    ).toEqual([{ title: "example.org", domain: "example.org", url: "https://example.org/about" }]);
  });

  it("bounds result count, text size and recursion even for hostile tool output", () => {
    const many = {
      type: "search" as const,
      query: "q",
      webResults: Array.from({ length: 1000 }, (_, i) => ({
        title: "x".repeat(1000),
        url: `https://example.org/${i}`,
      })),
    };
    const sources = extractToolSources(many);
    expect(sources).toHaveLength(20);
    expect(sources[0]!.title.length).toBe(300);
    const cycle: Record<string, unknown> = {};
    cycle.results = [cycle];
    expect(extractToolSources({ type: "unknown", input: {}, output: cycle }, "web_search")).toEqual(
      [],
    );
    expect(toolSource({ url: `https://example.org/${"x".repeat(5000)}` })).toBeNull();
  });
});

describe("按轮折叠活动", () => {
  it("同组折叠推理和工具调用，保留原始条目", () => {
    const rows: StreamRow[] = [
      { kind: "thought", key: "1", turnId: "turn-1", timestamp: 1, text: "思考", loading: false },
      step("2"),
      step("3"),
    ];
    const grouped = groupActivityRows(rows);
    expect(grouped).toEqual([
      {
        kind: "activity-group",
        key: "activity:1",
        turnId: "turn-1",
        timestamp: 3,
        activities: rows,
      },
    ]);
    expect(rows.map((row) => row.key)).toEqual(["1", "2", "3"]);
  });

  it("流式更新及工具调用完成后保留分组标识", () => {
    for (const status of ["running", "failed", "canceled", "completed"] as const) {
      const row = step("1", { status });
      expect(groupActivityRows([row])[0]).toMatchObject({
        kind: "activity-group",
        key: "activity:1",
        activities: [row],
      });
    }
  });

  it("never absorbs a plan, a proposal, sign-in request, or a source result", () => {
    const protectedRows = [
      step("4", { detail: { type: "plan", text: "My plan" } }),
      step("4", {
        name: "bots.propose_routine",
        detail: { type: "unknown", input: {}, output: "Proposal p-1234567890: save this" },
      }),
      step("4", {
        name: "mcp__composio__COMPOSIO_MANAGE_CONNECTIONS",
        detail: {
          type: "unknown",
          input: {},
          output: {
            data: { results: { gmail: { redirect_url: "https://connect.composio.dev/link/abc" } } },
          },
        },
      }),
      step("4", {
        name: "WebSearch",
        detail: {
          type: "search",
          query: "q",
          webResults: [{ title: "Source", url: "https://example.com" }],
        },
      }),
    ];
    for (const special of protectedRows) {
      const grouped = groupActivityRows([
        step("1"),
        step("2"),
        step("3"),
        special,
        step("5"),
        step("6"),
        step("7"),
      ]);
      expect(grouped.map((row) => row.kind)).toEqual(["activity-group", "tool", "activity-group"]);
      expect(grouped[1]).toBe(special);
    }
  });

  it("does not combine turns or steps separated by a message", () => {
    const message: StreamRow = {
      key: "message",
      timestamp: 4,
      turnId: "turn-1",
      kind: "assistant",
      text: "Update",
      phase: "complete",
    };
    const grouped = groupActivityRows([
      step("1"),
      step("2"),
      message,
      step("3"),
      step("4", { turnId: "turn-2" }),
      step("5", { turnId: "turn-2" }),
      step("6", { turnId: "turn-2" }),
    ]);
    expect(grouped.map((row) => row.kind)).toEqual([
      "activity-group",
      "assistant",
      "activity-group",
      "activity-group",
    ]);
  });

  it("preserves answer copying and turn duration when steps collapse", () => {
    const rows: StreamRow[] = [
      { key: "user", timestamp: 0, turnId: "turn-1", kind: "user", text: "Do it" },
      step("1"),
      step("2"),
      step("3"),
      {
        key: "answer",
        timestamp: 1000,
        turnId: "turn-1",
        kind: "assistant",
        text: "Done",
        phase: "complete",
      },
    ];
    expect(layoutStream(groupActivityRows(rows), false).auxiliaryFooter).toEqual(
      layoutStream(rows, false).auxiliaryFooter,
    );
  });
});
