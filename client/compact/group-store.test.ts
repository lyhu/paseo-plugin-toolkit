import { describe, expect, it, vi } from "vitest";
import {
  createTurnActivityStore,
  formatGroupSummary,
  registerGroupItem,
  getTurnGroup,
  type GroupItemData,
} from "./group-store";

describe("group-store turn aggregation and formatting", () => {
  it("formats summary with tool actions cleanly", () => {
    const summary = formatGroupSummary({
      turnIndex: 1,
      agentId: "agent-1",
      leaderId: "item-1",
      items: [],
      hasReasoning: true,
      commandCount: 17,
      editCount: 1,
      readCount: 0,
      searchCount: 0,
      otherToolCount: 0,
      isRunning: false,
      hasError: false,
      startedAt: 1000,
    });
    expect(summary).toBe("Thought · Ran 17 commands · Edited 1 file");
  });

  it("handles pluralization correctly", () => {
    const summary1 = formatGroupSummary({
      turnIndex: 1,
      agentId: "agent-1",
      leaderId: "item-1",
      items: [],
      hasReasoning: false,
      commandCount: 1,
      editCount: 2,
      readCount: 3,
      searchCount: 1,
      otherToolCount: 0,
      isRunning: false,
      hasError: false,
      startedAt: 1000,
    });
    expect(summary1).toBe("Ran 1 command · Edited 2 files · Read 3 files · Searched 1 time");
  });

  it("aggregates items and designates the first tool call as leader", () => {
    const item1: GroupItemData = {
      id: "r1",
      type: "reasoning",
      timestamp: 1000,
      reasoningData: { text: "Thinking...", phase: "complete" },
    };
    const res1 = registerGroupItem("test-agent", 1, item1);
    expect(res1.isLeader).toBe(true);

    const item2: GroupItemData = {
      id: "t1",
      type: "tool_call",
      timestamp: 1010,
      toolCallData: {
        name: "shell",
        status: "completed",
        detail: { type: "shell", command: "ls" },
        presentation: { category: "shell", icon: "SquareTerminal", label: "Shell Command" },
      },
    };
    const res2 = registerGroupItem("test-agent", 1, item2);
    expect(res2.isLeader).toBe(false);

    const group = getTurnGroup(res1.groupKey);
    expect(group).toBeDefined();
    expect(group?.hasReasoning).toBe(true);
    expect(group?.commandCount).toBe(1);
    expect(formatGroupSummary(group!)).toBe("Thought · Ran 1 command");
  });

  it("truthfully distinguishes between Write File and Read File", () => {
    // Register a Write File call
    const writeItem: GroupItemData = {
      id: "w1",
      type: "tool_call",
      timestamp: 2000,
      toolCallData: {
        name: "write_to_file",
        status: "completed",
        detail: { type: "write", filePath: "/path/to/file.ts" },
        presentation: {
          category: "file",
          icon: "Pencil",
          label: "Write File",
          filePath: "/path/to/file.ts",
        },
      },
    };
    registerGroupItem("turn-write-test", 1, writeItem);

    // Register a Read File call
    const readItem: GroupItemData = {
      id: "r1",
      type: "tool_call",
      timestamp: 2005,
      toolCallData: {
        name: "read_file",
        status: "completed",
        detail: { type: "read", filePath: "/path/to/readme.md" },
        presentation: {
          category: "file",
          icon: "Eye",
          label: "Read File",
          filePath: "/path/to/readme.md",
        },
      },
    };
    registerGroupItem("turn-write-test", 1, readItem);

    // Register another Write File call
    const writeItem2: GroupItemData = {
      id: "w2",
      type: "tool_call",
      timestamp: 2010,
      toolCallData: {
        name: "write_to_file",
        status: "completed",
        detail: { type: "write", filePath: "/path/to/config.ts" },
        presentation: {
          category: "file",
          icon: "Pencil",
          label: "Write File",
          filePath: "/path/to/config.ts",
        },
      },
    };
    registerGroupItem("turn-write-test", 1, writeItem2);

    const group = getTurnGroup("turn-write-test:1");
    expect(group).toBeDefined();
    expect(group?.editCount).toBe(2);
    expect(group?.readCount).toBe(1);
    expect(formatGroupSummary(group!)).toBe("Edited 2 files · Read 1 file");
  });

  it("replaces snapshot reference immutably on update and bounds total retained groups", () => {
    const first = registerGroupItem("immutable-turn", 1, {
      id: "r1",
      type: "reasoning",
      timestamp: 1000,
      reasoningData: { text: "step 1", phase: "streaming" },
    });
    const snap1 = getTurnGroup(first.groupKey);
    registerGroupItem("immutable-turn", 1, {
      id: "r1",
      type: "reasoning",
      timestamp: 1005,
      reasoningData: { text: "step 1 done", phase: "complete" },
    });
    const snap2 = getTurnGroup(first.groupKey);
    expect(snap2).not.toBe(snap1);
    expect(snap2?.items[0]?.reasoningData?.text).toBe("step 1 done");

    for (let i = 0; i < 220; i++) {
      registerGroupItem(`evict-${i}`, 1, {
        id: `m-${i}`,
        type: "reasoning",
        timestamp: 2000 + i,
        reasoningData: { text: "ok", phase: "complete" },
      });
    }
    expect(getTurnGroup("evict-0:1")).toBeUndefined();
    expect(getTurnGroup("evict-219:1")).toBeDefined();
  });

  it("markTurnFinished replaces TurnGroup immutably and notifies subscribers", async () => {
    const store = createTurnActivityStore();
    const res = store.registerGroupItem("agent-a", 1, {
      id: "tc-1",
      type: "tool_call",
      timestamp: 1000,
      toolCallData: {
        name: "shell",
        status: "running",
        detail: { type: "shell", command: "echo hi" },
        presentation: { category: "shell", icon: "SquareTerminal", label: "Shell Command" },
      },
    });
    const before = store.getTurnGroup(res.groupKey);
    const listener = vi.fn();
    store.subscribeGroup(res.groupKey, listener);

    store.markTurnFinished(res.groupKey, 1500);
    await Promise.resolve();
    const after = store.getTurnGroup(res.groupKey);
    expect(after).not.toBe(before);
    expect(after?.isFinished).toBe(true);
    expect(after?.isRunning).toBe(false);
    expect(after?.completedAt).toBe(1500);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("detects detail, errorText, and presentation changes during deduplication", () => {
    const store = createTurnActivityStore();
    const base = {
      id: "tc-1",
      type: "tool_call" as const,
      timestamp: 1000,
      toolCallData: {
        name: "shell",
        status: "completed" as const,
        detail: { type: "shell", command: "ls", output: "a" },
        presentation: {
          category: "shell" as const,
          icon: "SquareTerminal",
          label: "Shell Command",
          summary: "ls",
        },
      },
    };
    const res = store.registerGroupItem("agent-dedup", 0, base);
    const snap1 = store.getTurnGroup(res.groupKey);

    // 完全相同 -> 跳过写入，引用不变
    store.registerGroupItem("agent-dedup", 0, base);
    expect(store.getTurnGroup(res.groupKey)).toBe(snap1);

    // detail 变更 -> 写入新引用
    store.registerGroupItem("agent-dedup", 0, {
      ...base,
      toolCallData: {
        ...base.toolCallData,
        detail: { type: "shell", command: "ls", output: "a\nb" },
      },
    });
    const snap2 = store.getTurnGroup(res.groupKey);
    expect(snap2).not.toBe(snap1);

    // errorText 变更 -> 写入新引用并标记 hasError
    store.registerGroupItem("agent-dedup", 0, {
      ...base,
      toolCallData: {
        ...base.toolCallData,
        detail: { type: "shell", command: "ls", output: "a\nb" },
        errorText: "boom",
      },
    });
    const snap3 = store.getTurnGroup(res.groupKey);
    expect(snap3).not.toBe(snap2);
    expect(snap3?.hasError).toBe(true);

    // presentation.summary 变更 -> 写入新引用
    store.registerGroupItem("agent-dedup", 0, {
      ...base,
      toolCallData: {
        ...base.toolCallData,
        detail: { type: "shell", command: "ls", output: "a\nb" },
        errorText: "boom",
        presentation: { ...base.toolCallData.presentation, summary: "ls -la" },
      },
    });
    const snap4 = store.getTurnGroup(res.groupKey);
    expect(snap4).not.toBe(snap3);
    expect(snap4?.items[0]?.toolCallData?.presentation.summary).toBe("ls -la");
  });

  it("guards against invalid timestamps producing NaN", () => {
    const store = createTurnActivityStore();
    const res = store.registerGroupItem("agent-ts", 0, {
      id: "r1",
      type: "reasoning",
      timestamp: Number.NaN,
      reasoningData: { text: "ok", phase: "complete" },
    });
    const group = store.getTurnGroup(res.groupKey)!;
    expect(Number.isFinite(group.startedAt)).toBe(true);
    expect(Number.isFinite(group.completedAt!)).toBe(true);

    store.markTurnFinished(res.groupKey, Number.NaN);
    expect(Number.isFinite(store.getTurnGroup(res.groupKey)!.completedAt!)).toBe(true);
  });

  it("cleans up turn leader and item index when evicting old groups", () => {
    const store = createTurnActivityStore({ maxGroups: 2 });
    store.transformToolCall({
      agentId: "agent-1",
      phase: "complete",
      item: {
        type: "tool_call",
        callId: "call-old",
        name: "shell",
        detail: { type: "shell", command: "echo 1" },
        status: "completed",
        error: null,
      },
    } as never);
    const oldTurnKey = store.getCurrentTurnKey("agent-1");
    expect(store.getTurnGroup(oldTurnKey)).toBeDefined();

    store.recordTurnBoundary({ id: "t1" }, "agent-1");
    store.transformToolCall({
      agentId: "agent-1",
      phase: "complete",
      item: {
        type: "tool_call",
        callId: "call-mid",
        name: "shell",
        detail: { type: "shell", command: "echo 2" },
        status: "completed",
        error: null,
      },
    } as never);

    store.recordTurnBoundary({ id: "t2" }, "agent-1");
    store.transformToolCall({
      agentId: "agent-1",
      phase: "complete",
      item: {
        type: "tool_call",
        callId: "call-new",
        name: "shell",
        detail: { type: "shell", command: "echo 3" },
        status: "completed",
        error: null,
      },
    } as never);

    expect(store.getTurnGroup(oldTurnKey)).toBeUndefined();
    // 淘汰旧组后重新处理同一 callId 应落入当前 turn 并可重新作为 leader 渲染，而非指向已淘汰 turn。
    const replayed = store.transformToolCall({
      agentId: "agent-1",
      phase: "complete",
      item: {
        type: "tool_call",
        callId: "call-old",
        name: "shell",
        detail: { type: "shell", command: "echo 1" },
        status: "completed",
        error: null,
      },
    } as never);
    expect(replayed?.items).toEqual([]);
    expect(store.getTurnGroup(oldTurnKey)).toBeUndefined();
    expect(
      store.getTurnGroup(store.getCurrentTurnKey("agent-1"))?.items.map((i) => i.id),
    ).toContain("call-old");
  });
});

it("同批多次写入只在读取时汇总一次，旧快照保持不变", () => {
  const store = createTurnActivityStore();
  const category = vi.fn(() => "shell" as const);
  const first: GroupItemData = {
    id: "first",
    timestamp: 2,
    type: "tool_call",
    toolCallData: {
      name: "shell",
      status: "running",
      detail: { type: "shell", command: "pwd" },
      presentation: {
        get category() {
          return category();
        },
        icon: "SquareTerminal",
        label: "Shell",
      },
    },
  };
  store.registerGroupItem("turn", first);
  const original = store.getTurnGroup("turn")!;
  category.mockClear();
  for (let i = 0; i < 100; i++)
    store.registerGroupItem("turn", {
      id: String(i),
      type: "reasoning",
      timestamp: i,
      reasoningData: { phase: "complete", text: "思考" },
    });
  const next = store.getTurnGroup("turn")!;
  expect(store.getTurnGroup("turn")).toBe(next);
  expect(category).toHaveBeenCalledOnce();
  expect(next).toMatchObject({
    leaderId: "first",
    commandCount: 1,
    hasReasoning: true,
    startedAt: 0,
    completedAt: 99,
  });
  expect(next.items).toHaveLength(101);
  expect(original).toMatchObject({
    items: [first],
    hasReasoning: false,
    startedAt: 2,
    completedAt: 2,
  });
});
