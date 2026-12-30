import { describe, expect, it, vi } from "vitest";
import type { PaseoApi } from "../platform/paseo/types";
import { BRANCH_ERRORS, createBranchChat } from "./service";
import { REPLY_ANCHOR_ERRORS } from "./dom-anchor";
import { newWorkspaceSource } from "./new-workspace";

interface Options {
  agent?: Record<string, unknown> | null;
  entries?: unknown[];
  workspace?: unknown;
  appendFails?: number;
  createFails?: boolean;
  /** 第 n 次创建会话时抛出的错误消息（下标从 0 开始），未列出的尝试成功。 */
  createErrors?: string[];
  workspaceCreateFails?: boolean;
}

function setup(options: Options = {}) {
  const agent =
    options.agent === null
      ? null
      : {
          id: "source",
          provider: "claude",
          model: "opus",
          currentModeId: "default",
          thinkingOptionId: "high",
          options: { fast_mode: true },
          title: "原会话",
          cwd: "/repo",
          workspaceId: "ws",
          status: "idle",
          activeTurn: null,
          archivedAt: null,
          ...options.agent,
        };
  const entries = options.entries ?? [
    { seqStart: 0, item: { type: "user_message", text: "问题" } },
    { seqStart: 1, item: { type: "assistant_message", text: "回答" } },
  ];
  const appended: Array<Record<string, any>> = [];
  let appendCount = 0;
  const append = vi.fn(async (item: Record<string, any>) => {
    appendCount += 1;
    if (options.appendFails === appendCount) throw new Error("append failed");
    appended.push(item);
    return { seq: appendCount, epoch: "e" };
  });
  const archive = vi.fn(async () => ({ archivedAt: "now" }));
  let createCount = 0;
  const create = vi.fn(async (input: { agentId: string }) => {
    if (options.createFails) throw new Error("create failed");
    const failure = options.createErrors?.[createCount++];
    if (failure) throw new Error(failure);
    return { id: input.agentId, timeline: { append }, archive };
  });
  const refetch = vi.fn(async () => ({
    epoch: "e",
    entries,
    hasOlder: false,
    window: { minSeq: 0, maxSeq: entries.length - 1 },
    startCursor: null,
  }));
  const newWorkspaceCreate = vi.fn(async (input: { agentId: string }) => {
    if (options.createFails) throw new Error("create failed");
    return { id: input.agentId, timeline: { append }, archive };
  });
  const workspacesCreate = vi.fn(async () => {
    if (options.workspaceCreateFails) throw new Error("workspace failed");
    return { id: "ws-new", agents: { create: newWorkspaceCreate } };
  });
  const workspacesArchive = vi.fn(async () => ({ archivedAt: "now" }));
  const paseo = {
    agents: {
      ref: vi.fn(() => ({
        refresh: vi.fn(async () => (agent ? { agent, project: null } : null)),
        timeline: { refetch },
      })),
    },
    workspaces: {
      ref: vi.fn(() => ({
        refresh: vi.fn(async () => ("workspace" in options ? options.workspace : { id: "ws" })),
        agents: { create },
      })),
      create: workspacesCreate,
      archive: workspacesArchive,
    },
  } as unknown as PaseoApi;
  return {
    paseo,
    create,
    append,
    appended,
    archive,
    workspacesCreate,
    workspacesArchive,
    newWorkspaceCreate,
  };
}

describe("createBranchChat", () => {
  it("沿用来源配置创建会话，历史写入系统提示，消息逐条平铺写入时间线", async () => {
    const { paseo, create, appended } = setup();
    const result = await createBranchChat(
      paseo,
      { sourceAgentId: "source" },
      { now: () => new Date("2026-01-01T00:00:00Z") },
    );
    expect(result).toEqual({ agentId: expect.any(String), workspaceId: "ws", messageCount: 2 });
    const input = create.mock.calls[0]![0] as any;
    expect(input.config).toMatchObject({
      provider: "claude/opus",
      modeId: "default",
      thinkingOptionId: "high",
      options: { fast_mode: true },
    });
    expect(input.config.systemPrompt).toContain("[User] 问题\n[Assistant] 回答");
    expect(input).not.toHaveProperty("prompt");
    expect(input).not.toHaveProperty("attachments");
    expect(input.metadata["toolkit.branch"]).toMatchObject({
      version: 1,
      sourceAgentId: "source",
      sourceTitle: "原会话",
      messageCount: 2,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(appended.map((item) => [item.kind, item.data.role ?? item.data.variant])).toEqual([
      ["branch-message", "user"],
      ["branch-message", "assistant"],
      ["branch-marker", "continue"],
    ]);
    expect(appended.every((item) => item.type === "plugin" && item.version === 1)).toBe(true);
    expect(new Set(appended.map((item) => item.id)).size).toBe(3);
    expect(appended[2]!.data).toMatchObject({
      sourceAgentId: "source",
      sourceWorkspaceId: "ws",
      shown: 2,
      omitted: 0,
    });
  });

  it("模型缺失时回落到运行时信息", async () => {
    const { paseo, create } = setup({
      agent: { model: null, currentModeId: null, runtimeInfo: { model: "sonnet", modeId: "plan" } },
    });
    await createBranchChat(paseo, { sourceAgentId: "source" });
    expect((create.mock.calls[0]![0] as any).config).toMatchObject({
      provider: "claude/sonnet",
      modeId: "plan",
    });
  });

  it.each([
    [{ agent: null }, BRANCH_ERRORS.missing],
    [{ agent: { archivedAt: "2026" } }, BRANCH_ERRORS.archived],
    [{ agent: { internal: true } }, BRANCH_ERRORS.internal],
    [{ agent: { workspaceId: undefined } }, BRANCH_ERRORS.noWorkspace],
    [{ agent: { status: "running" } }, BRANCH_ERRORS.busy],
    [{ agent: { activeTurn: { turnId: "t", startedAt: null } } }, BRANCH_ERRORS.busy],
    [{ agent: { model: null } }, BRANCH_ERRORS.noModel],
    [{ entries: [] }, BRANCH_ERRORS.empty],
    [{ workspace: null }, BRANCH_ERRORS.workspace],
    [{ createFails: true }, BRANCH_ERRORS.create],
  ] as Array<[Options, string]>)("拒绝无法分支的情况 %#", async (options, message) => {
    const { paseo, append } = setup(options);
    await expect(createBranchChat(paseo, { sourceAgentId: "source" })).rejects.toThrow(message);
    expect(append).not.toHaveBeenCalled();
  });

  it("写入时间线失败时归档半成品分支", async () => {
    const { paseo, archive } = setup({ appendFails: 2 });
    await expect(createBranchChat(paseo, { sourceAgentId: "source" })).rejects.toThrow(
      BRANCH_ERRORS.create,
    );
    expect(archive).toHaveBeenCalledOnce();
  });

  describe("Provider 启动失败", () => {
    const transient = "ACP session does not expose model configuration";

    it("瞬时失败时换新的会话 id 与幂等键重试一次", async () => {
      const { paseo, create, appended } = setup({ createErrors: [transient] });
      const result = await createBranchChat(
        paseo,
        { sourceAgentId: "source" },
        { retryDelayMs: 0 },
      );
      expect(create).toHaveBeenCalledTimes(2);
      const [first, second] = create.mock.calls.map(([input]) => input as any);
      expect(second.agentId).not.toBe(first.agentId);
      expect(second.idempotencyKey).toBe(`${first.idempotencyKey}:retry-1`);
      expect(second.config).toEqual(first.config);
      expect(result.agentId).toBe(second.agentId);
      expect(appended).toHaveLength(3);
    });

    it("只重试一次，最终失败时把原因附在提示后", async () => {
      const { paseo, create } = setup({ createErrors: [transient, `${transient}\n  again`] });
      await expect(
        createBranchChat(paseo, { sourceAgentId: "source" }, { retryDelayMs: 0 }),
      ).rejects.toThrow(`${BRANCH_ERRORS.create}\n${transient} again`);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it("非瞬时失败或已取消时不重试", async () => {
      const plain = setup({ createErrors: ["Unknown provider"] });
      await expect(
        createBranchChat(plain.paseo, { sourceAgentId: "source" }, { retryDelayMs: 0 }),
      ).rejects.toThrow(`${BRANCH_ERRORS.create}\nUnknown provider`);
      expect(plain.create).toHaveBeenCalledOnce();

      const controller = new AbortController();
      const aborted = setup({ createErrors: [transient] });
      aborted.create.mockImplementationOnce(async () => {
        controller.abort();
        throw new Error(transient);
      });
      await expect(
        createBranchChat(
          aborted.paseo,
          { sourceAgentId: "source" },
          { retryDelayMs: 0, signal: controller.signal },
        ),
      ).rejects.toThrow(BRANCH_ERRORS.create);
      expect(aborted.create).toHaveBeenCalledOnce();
    });
  });

  it("超出平铺上限时先写入「更早消息未显示」标记", async () => {
    const entries = Array.from({ length: 205 }, (_, i) => ({
      seqStart: i,
      item: { type: "user_message", text: `m${i}` },
    }));
    const { paseo, appended } = setup({ entries });
    const result = await createBranchChat(paseo, { sourceAgentId: "source" });
    expect(result.messageCount).toBe(205);
    expect(appended[0]).toMatchObject({ kind: "branch-marker", data: { variant: "omitted" } });
    expect(appended[0]!.data).toMatchObject({ shown: 200, omitted: 5 });
    expect(appended[1]!.data.text).toBe("m5");
    expect(appended).toHaveLength(202);
  });

  describe("过渡方案 A2：回复锚点", () => {
    const entries = [
      { seqStart: 0, item: { type: "user_message", text: "问一" } },
      { seqStart: 1, item: { type: "assistant_message", text: "答一", messageId: "m1" } },
      { seqStart: 2, item: { type: "user_message", text: "问二" } },
      { seqStart: 3, item: { type: "assistant_message", text: "答二", messageId: "m2" } },
    ];

    it("只继承到锚点回复为止", async () => {
      const { paseo, create, appended } = setup({ entries });
      const result = await createBranchChat(paseo, {
        sourceAgentId: "source",
        domReplyAnchor: { rowId: "m1" },
      });
      expect(result.messageCount).toBe(2);
      expect(
        appended.filter((item) => item.kind === "branch-message").map((i) => i.data.text),
      ).toEqual(["问一", "答一"]);
      const prompt = (create.mock.calls[0]![0] as any).config.systemPrompt as string;
      expect(prompt).toContain("[Assistant] 答一");
      expect(prompt).not.toContain("问二");
    });

    it("来源运行中仍可从已完成的回复分支；不带锚点时仍拒绝", async () => {
      const running = { agent: { status: "running" }, entries };
      await expect(
        createBranchChat(setup(running).paseo, {
          sourceAgentId: "source",
          domReplyAnchor: { rowId: "m2" },
        }),
      ).resolves.toMatchObject({ messageCount: 4 });
      await expect(
        createBranchChat(setup(running).paseo, { sourceAgentId: "source" }),
      ).rejects.toThrow(BRANCH_ERRORS.busy);
    });

    it("锚点失效时报错且不创建会话", async () => {
      const { paseo, create } = setup({ entries });
      await expect(
        createBranchChat(paseo, { sourceAgentId: "source", domReplyAnchor: { rowId: "gone" } }),
      ).rejects.toThrow(REPLY_ANCHOR_ERRORS.missing);
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe("分叉到新工作区", () => {
    const git = { id: "ws", projectId: "p1", projectKind: "git", workspaceDirectory: "/repo/wt" };

    it("Git 项目切出新 worktree，在新工作区创建会话并返回新工作区", async () => {
      const { paseo, create, workspacesCreate, newWorkspaceCreate, appended } = setup({
        workspace: git,
      });
      const result = await createBranchChat(paseo, {
        sourceAgentId: "source",
        target: "workspace",
      });
      expect(result).toMatchObject({ workspaceId: "ws-new", messageCount: 2 });
      expect(workspacesCreate).toHaveBeenCalledWith({
        idempotencyKey: expect.stringMatching(/:workspace$/),
        source: { kind: "worktree", projectId: "p1", cwd: "/repo/wt" },
      });
      expect(create).not.toHaveBeenCalled();
      expect(newWorkspaceCreate).toHaveBeenCalledOnce();
      // 「从聊天中继续」仍指向原工作区的原会话。
      expect(appended.at(-1)!.data).toMatchObject({ sourceWorkspaceId: "ws" });
    });

    it("新工作区创建失败时不创建会话", async () => {
      const { paseo, newWorkspaceCreate } = setup({ workspace: git, workspaceCreateFails: true });
      await expect(
        createBranchChat(paseo, { sourceAgentId: "source", target: "workspace" }),
      ).rejects.toThrow(BRANCH_ERRORS.newWorkspace);
      expect(newWorkspaceCreate).not.toHaveBeenCalled();
    });

    it.each([
      [{ createFails: true }, 0],
      [{ appendFails: 1 }, 1],
    ] as Array<[Options, number]>)(
      "会话创建或写入失败时归档专为本次分支新建的工作区 %#",
      async (options, agentArchives) => {
        const { paseo, archive, workspacesArchive } = setup({ workspace: git, ...options });
        await expect(
          createBranchChat(paseo, { sourceAgentId: "source", target: "workspace" }),
        ).rejects.toThrow(BRANCH_ERRORS.create);
        expect(archive).toHaveBeenCalledTimes(agentArchives);
        expect(workspacesArchive).toHaveBeenCalledWith(expect.objectContaining({ id: "ws-new" }), {
          force: true,
        });
      },
    );

    it("标签页目标不新建工作区，失败时也不归档工作区", async () => {
      const { paseo, workspacesCreate, workspacesArchive } = setup({ appendFails: 1 });
      await expect(
        createBranchChat(paseo, { sourceAgentId: "source", target: "tab" }),
      ).rejects.toThrow(BRANCH_ERRORS.create);
      expect(workspacesCreate).not.toHaveBeenCalled();
      expect(workspacesArchive).not.toHaveBeenCalled();
    });
  });
});

describe("newWorkspaceSource", () => {
  it("按项目类型选择创建来源", () => {
    expect(newWorkspaceSource({ projectId: "p", projectKind: "git" }, "/repo")).toEqual({
      kind: "worktree",
      projectId: "p",
      cwd: "/repo",
    });
    expect(
      newWorkspaceSource(
        { projectId: "p", projectKind: "non_git", workspaceDirectory: "/d" },
        "/x",
      ),
    ).toEqual({ kind: "directory", path: "/d", projectId: "p" });
    expect(newWorkspaceSource({ projectId: null }, "/x")).toEqual({ kind: "managed_directory" });
    expect(newWorkspaceSource({ projectId: "p", projectKind: "directory" }, " ")).toBeUndefined();
  });
});
