import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  HandoffNotifications,
  createHandoffWaitingProbe,
  type HandoffWait,
} from "../../server/bots/handoff-notifications";
import { BOT_LABEL } from "../../shared/bots/bot";
import {
  ASKED_BY_LABEL,
  ASKED_IN_LABEL,
  ASK_NOTIFY_LABEL,
  HANDOFF_REQUEST_METADATA,
} from "../../shared/bots/handoff";
import { fakeHost, makeBot } from "./helpers";

const notWaiting = async (_paseo: unknown, _agentId: string): Promise<HandoffWait | null> => null;

let temporary: string;
beforeAll(async () => {
  const root = process.env.HS_TEMP || join(homedir(), "Temp");
  await mkdir(root, { recursive: true });
  temporary = await mkdtemp(join(root, "bots-handoff-tests-"));
});
afterAll(async () => {
  await rm(temporary, { recursive: true, force: true });
});

function fixture(directory: string) {
  const bots = [makeBot({ id: "lead", name: "Lead" }), makeBot({ id: "worker", name: "Worker" })];
  const host = fakeHost(bots);
  const agents: Record<
    string,
    {
      labels: Record<string, string>;
      archivedAt?: string;
      status?: string;
      pendingPermissions?: unknown[];
      metadata?: Record<string, unknown>;
    }
  > = {
    asking: { labels: { [BOT_LABEL]: "lead" } },
    working: {
      labels: {
        [BOT_LABEL]: "worker",
        [ASKED_BY_LABEL]: "lead",
        [ASKED_IN_LABEL]: "asking",
        [ASK_NOTIFY_LABEL]: "true",
      },
    },
  };
  const send = vi.fn(async (_id: string, _text: string, _options: unknown) => {});
  const timeline = vi.fn(async () => ({
    entries: [
      {
        seqEnd: 1,
        turnId: "old-turn",
        item: { type: "assistant_message", text: "Old answer, never quote this." },
      },
      {
        seqEnd: 2,
        turnId: "turn-1",
        item: { type: "assistant_message", text: "The worker finished its task." },
      },
    ],
  }));
  const refresh = vi.fn(async (id: string) =>
    agents[id] ? { agent: { id, ...agents[id] } } : null,
  );
  const paseo = {
    agents: {
      ref: (id: string) => ({
        refresh: () => refresh(id),
        send: (text: string, options: unknown) => send(id, text, options),
        timeline: { refetch: timeline },
      }),
    },
  } as never;
  host.attach(paseo);
  const waiting = vi.fn(notWaiting);
  const notifications = new HandoffNotifications(host, directory, waiting);
  const event = {
    agent: { id: "working" },
    turnId: "turn-1",
    outcome: { kind: "completed" as const },
  };
  return {
    bots,
    host,
    agents,
    refresh,
    send,
    timeline,
    paseo,
    notifications,
    event,
    waiting,
    directory,
  };
}

describe("delegation completion notifications", () => {
  it("wakes exactly the asking chat with a bounded turn-specific answer and stable receipt", async () => {
    const f = fixture(join(temporary, "completed"));
    await Promise.all([
      f.notifications.finished(f.event, f.paseo),
      f.notifications.finished(f.event, f.paseo),
    ]);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledWith(
      "asking",
      expect.stringContaining("Worker finished (chat working)"),
      {
        sourceAgentId: "working",
        messageId: expect.stringMatching(/^bots-handoff-[a-f0-9]{64}$/),
        activeTurnBehavior: "steer",
      },
    );
    expect(f.send.mock.calls[0]![1]).toContain("The worker finished its task.");
    expect(f.send.mock.calls[0]![1]).not.toContain("Old answer");
    await f.notifications.stop();
    const restarted = new HandoffNotifications(f.host, join(temporary, "completed"), notWaiting);
    await restarted.retry();
    await restarted.finished(f.event, f.paseo);
    expect(f.send).toHaveBeenCalledOnce();
    await restarted.stop();
  });

  it("replays the identical frozen payload after an ambiguous send error and restart", async () => {
    const directory = join(temporary, "retry");
    const f = fixture(directory);
    f.send.mockRejectedValueOnce(new Error("Connection lost after accepting the message"));
    await expect(f.notifications.finished(f.event, f.paseo)).rejects.toThrow("Connection lost");
    const original = f.send.mock.calls[0];
    await f.notifications.stop();
    f.timeline.mockResolvedValue({
      entries: [
        {
          seqEnd: 3,
          turnId: "turn-2",
          item: { type: "assistant_message", text: "Different later answer" },
        },
      ],
    });
    const restarted = new HandoffNotifications(f.host, directory, notWaiting);
    await restarted.retry();
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.send.mock.calls[1]).toEqual(original);
    const files = await readdir(directory);
    expect(JSON.parse(await readFile(join(directory, files[0]!), "utf8")).settled).toBe(true);
    await restarted.stop();
  });

  it.each(["false", undefined])(
    "does not notify opted-out or legacy chats (%s)",
    async (notify) => {
      const f = fixture(join(temporary, `opt-out-${notify}`));
      if (notify) f.agents.working!.labels[ASK_NOTIFY_LABEL] = notify;
      else delete f.agents.working!.labels[ASK_NOTIFY_LABEL];
      await f.notifications.finished(f.event, f.paseo);
      expect(f.send).not.toHaveBeenCalled();
      expect(f.timeline).not.toHaveBeenCalled();
      await f.notifications.stop();
    },
  );

  it.each(["foreign", "missing", "archived", "deleted-bot", "archived-bot", "archived-worker"])(
    "never revives an unavailable or foreign requester: %s",
    async (kind) => {
      const f = fixture(join(temporary, kind));
      if (kind === "foreign") f.agents.asking!.labels[BOT_LABEL] = "stranger";
      if (kind === "missing") delete f.agents.asking;
      if (kind === "archived") f.agents.asking!.archivedAt = "2026-01-01";
      if (kind === "deleted-bot") f.bots.shift();
      if (kind === "archived-bot") f.bots[0]!.archived = true;
      if (kind === "archived-worker") f.agents.working!.archivedAt = "2026-01-01";
      await f.notifications.finished(f.event, f.paseo);
      expect(f.send).not.toHaveBeenCalled();
      await f.notifications.stop();
    },
  );

  it("reports failure and cancellation, but never presents a stale turn as the answer", async () => {
    const f = fixture(join(temporary, "outcomes"));
    await f.notifications.finished(
      {
        ...f.event,
        turnId: "turn-failed",
        outcome: { kind: "failed", error: { message: "Provider disconnected" } },
      },
      f.paseo,
    );
    await f.notifications.finished(
      { ...f.event, turnId: "turn-canceled", outcome: { kind: "canceled", reason: "user" } },
      f.paseo,
    );
    expect(f.send.mock.calls[0]![1]).toContain("stopped with an error: Provider disconnected");
    expect(f.send.mock.calls[1]![1]).toContain("was stopped before completing the request");
    for (const [, text] of f.send.mock.calls)
      expect(text).not.toContain("The worker finished its task.");
    await f.notifications.stop();
  });

  it("says a usage limit is not a failure of the request", async () => {
    const f = fixture(join(temporary, "usage-limit"));
    await f.notifications.finished(
      {
        ...f.event,
        outcome: { kind: "failed", error: { message: "Claude usage limit reached, resets 5pm" } },
      },
      f.paseo,
    );
    const text = f.send.mock.calls[0]![1];
    expect(text).toContain("hit a provider usage or rate limit, not a problem with the request");
    expect(text).toContain("resets 5pm");
    expect(text).not.toContain("stopped with an error");
    await f.notifications.stop();
  });

  it("still provides the handle when the timeline is temporarily unavailable", async () => {
    const f = fixture(join(temporary, "timeline-failed"));
    f.timeline.mockRejectedValue(new Error("timeline unavailable"));
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).toHaveBeenCalledWith(
      "asking",
      expect.stringContaining("Use check_chat"),
      expect.anything(),
    );
    await f.notifications.stop();
  });

  it("bounds large replies and isolates malformed receipts without following symlinks", async () => {
    const directory = join(temporary, "bounded");
    const f = fixture(directory);
    f.timeline.mockResolvedValue({
      entries: [
        {
          seqEnd: 2,
          turnId: "turn-1",
          item: { type: "assistant_message", text: "a".repeat(30_000) },
        },
      ],
    });
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send.mock.calls[0]![1].length).toBeLessThan(7000);
    expect(f.send.mock.calls[0]![1]).toContain("Reply shortened");
    const outside = join(temporary, "outside.json");
    await writeFile(outside, "must not be read or replaced");
    await symlink(outside, join(directory, `${"a".repeat(64)}.json`));
    await writeFile(join(directory, `${"b".repeat(64)}.json`), "invalid");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await f.notifications.retry();
    expect(log).toHaveBeenCalledTimes(2);
    expect(await readFile(outside, "utf8")).toBe("must not be read or replaced");
    log.mockRestore();
    await f.notifications.stop();
  });

  it("does not send after disposal", async () => {
    const f = fixture(join(temporary, "stopped"));
    await f.notifications.stop();
    await f.notifications.finished(f.event, f.paseo);
    await f.notifications.retry();
    expect(f.send).not.toHaveBeenCalled();
  });

  it("rechecks ownership before retrying a pending completion", async () => {
    const f = fixture(join(temporary, "revoked"));
    f.send.mockRejectedValueOnce(new Error("offline"));
    await expect(f.notifications.finished(f.event, f.paseo)).rejects.toThrow("offline");
    f.agents.asking!.labels[BOT_LABEL] = "different-bot";
    await f.notifications.retry();
    expect(f.send).toHaveBeenCalledOnce();
    await f.notifications.stop();
  });

  it("retains a pending completion while settings are unavailable", async () => {
    const f = fixture(join(temporary, "settings-unavailable"));
    const read = vi.spyOn(f.host.settings, "read");
    read.mockResolvedValue({ status: "invalid", issues: [] } as never);
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).not.toHaveBeenCalled();
    read.mockRestore();
    await f.notifications.retry();
    expect(f.send).toHaveBeenCalledOnce();
    await f.notifications.stop();
  });

  it("holds updates for a paused requester bot until it's resumed", async () => {
    const f = fixture(join(temporary, "paused-requester"));
    f.bots[0]!.paused = true;
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).not.toHaveBeenCalled();
    f.bots[0]!.paused = false;
    await f.notifications.retry();
    expect(f.send).toHaveBeenCalledOnce();
    await f.notifications.stop();
  });

  it.each(["running", "initializing", "permission"])(
    "waits for an idle requester without interrupting %s",
    async (status) => {
      const f = fixture(join(temporary, `busy-${status}`));
      f.agents.asking!.status = status === "permission" ? "idle" : status;
      f.agents.asking!.pendingPermissions = status === "permission" ? [{}] : [];
      await f.notifications.finished(f.event, f.paseo);
      expect(f.send).not.toHaveBeenCalled();
      f.agents.asking!.status = "idle";
      f.agents.asking!.pendingPermissions = [];
      await f.notifications.retry();
      expect(f.send).toHaveBeenCalledOnce();
      await f.notifications.stop();
    },
  );

  it.each(["refresh", "settings"])(
    "recovers a pre-receipt %s failure after a plugin reload",
    async (failure) => {
      const directory = join(temporary, `capture-${failure}`);
      const f = fixture(directory);
      const read = vi.spyOn(f.host.settings, "read");
      if (failure === "refresh") f.refresh.mockRejectedValueOnce(new Error("offline"));
      else read.mockRejectedValueOnce(new Error("offline"));
      await expect(f.notifications.finished(f.event, f.paseo)).rejects.toThrow("offline");
      expect((await readdir(directory)).some((name) => name.startsWith("capture-"))).toBe(true);
      await f.notifications.stop();
      read.mockRestore();
      const restarted = new HandoffNotifications(f.host, directory, notWaiting);
      await restarted.retry();
      expect(f.send).toHaveBeenCalledOnce();
      expect((await readdir(directory)).some((name) => name.startsWith("capture-"))).toBe(false);
      await restarted.stop();
    },
  );

  it("notifies each completed turn once, even when a chat has several turns", async () => {
    const f = fixture(join(temporary, "multi-turn"));
    await f.notifications.finished(f.event, f.paseo);
    await f.notifications.finished({ ...f.event, turnId: "turn-2" }, f.paseo);
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.send.mock.calls[0]![2]).not.toEqual(f.send.mock.calls[1]![2]);
    await f.notifications.stop();
  });

  it.each(["card", "delegation"] as const)(
    "defers the update while the delegated chat still waits on a %s, then sends the final answer",
    async (reason) => {
      const f = fixture(join(temporary, `waiting-${reason}`));
      f.waiting.mockResolvedValueOnce(reason);
      await f.notifications.finished(f.event, f.paseo);
      expect(f.send).not.toHaveBeenCalled();
      expect(f.waiting).toHaveBeenCalledWith(f.paseo, "working");
      // 用户回答卡片（或下游委派完成）后，被委派方的下一回合带来最终答复。
      f.timeline.mockResolvedValue({
        entries: [
          {
            seqEnd: 3,
            turnId: "turn-2",
            item: { type: "assistant_message", text: "Final answer after waiting." },
          },
        ],
      });
      await f.notifications.finished({ ...f.event, turnId: "turn-2" }, f.paseo);
      expect(f.send).toHaveBeenCalledOnce();
      expect(f.send.mock.calls[0]![1]).toContain("Final answer after waiting.");
      await f.notifications.stop();
    },
  );

  it("reports failures at once even while the chat is still waiting", async () => {
    const f = fixture(join(temporary, "waiting-failed"));
    f.waiting.mockResolvedValue("card");
    await f.notifications.finished(
      { ...f.event, outcome: { kind: "failed", error: { message: "Provider disconnected" } } },
      f.paseo,
    );
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.waiting).not.toHaveBeenCalled();
    await f.notifications.stop();
  });

  it("falls back to settling when the waiting check itself fails", async () => {
    const f = fixture(join(temporary, "waiting-probe-error"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    f.waiting.mockRejectedValueOnce(new Error("host unavailable"));
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).toHaveBeenCalledOnce();
    error.mockRestore();
    await f.notifications.stop();
  });

  it("defers while a downstream completion update to the delegated chat is still owed", async () => {
    const f = fixture(join(temporary, "waiting-owed"));
    await mkdir(f.directory, { recursive: true });
    const id = createHash("sha256").update("owed-to-working").digest("hex");
    await writeFile(
      join(f.directory, `${id}.json`),
      JSON.stringify({
        id,
        targetId: "sub",
        targetBotId: "lead",
        requesterId: "working",
        requesterBotId: "worker",
        text: "owed",
        createdAt: Date.now(),
        settled: false,
      }),
    );
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).not.toHaveBeenCalled();
    await f.notifications.stop();
  });

  it("routes a continued conversation to its new requesting chat", async () => {
    const f = fixture(join(temporary, "continued"));
    f.agents.second = { labels: { [BOT_LABEL]: "lead" } };
    f.agents.working!.metadata = {
      [HANDOFF_REQUEST_METADATA]: {
        requesterBotId: "lead",
        requesterAgentId: "second",
        notify: true,
      },
    };
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).toHaveBeenCalledWith("second", expect.any(String), expect.anything());
    await f.notifications.stop();
  });

  it("uses the ended turn's captured requester instead of newer mutable metadata", async () => {
    const f = fixture(join(temporary, "captured-requester"));
    f.agents.second = { labels: { [BOT_LABEL]: "lead" } };
    const request = { requesterBotId: "lead", requesterAgentId: "second", notify: true };
    f.agents.working!.metadata = {
      [HANDOFF_REQUEST_METADATA]: { ...request, requesterAgentId: "asking", notify: false },
    };
    await f.notifications.finished(
      { ...f.event, agent: { id: "working", metadata: { [HANDOFF_REQUEST_METADATA]: request } } },
      f.paseo,
    );
    expect(f.send).toHaveBeenCalledWith("second", expect.any(String), expect.anything());
    await f.notifications.stop();
  });

  it.each([false, true])(
    "applies each follow-up's notify override (%s) to the initial label",
    async (notify) => {
      const f = fixture(join(temporary, `continued-notify-${notify}`));
      f.agents.working!.labels[ASK_NOTIFY_LABEL] = String(!notify);
      f.agents.working!.metadata = {
        [HANDOFF_REQUEST_METADATA]: { requesterBotId: "lead", requesterAgentId: "asking", notify },
      };
      await f.notifications.finished(f.event, f.paseo);
      expect(f.send).toHaveBeenCalledTimes(notify ? 1 : 0);
      await f.notifications.stop();
    },
  );

  it("fails closed for metadata pointing at another bot's requester", async () => {
    const f = fixture(join(temporary, "foreign-metadata"));
    f.agents.working!.metadata = {
      [HANDOFF_REQUEST_METADATA]: {
        requesterBotId: "someone-else",
        requesterAgentId: "asking",
        notify: true,
      },
    };
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).not.toHaveBeenCalled();
    await f.notifications.stop();
  });

  it("preserves captured continuation routing across a failed refresh and plugin reload", async () => {
    const directory = join(temporary, "continued-reload");
    const f = fixture(directory);
    f.agents.second = { labels: { [BOT_LABEL]: "lead" } };
    f.refresh.mockRejectedValueOnce(new Error("offline"));
    await expect(
      f.notifications.finished(
        {
          ...f.event,
          agent: {
            id: "working",
            metadata: {
              [HANDOFF_REQUEST_METADATA]: {
                requesterBotId: "lead",
                requesterAgentId: "second",
                notify: true,
              },
            },
          },
        },
        f.paseo,
      ),
    ).rejects.toThrow("offline");
    await f.notifications.stop();
    const restarted = new HandoffNotifications(f.host, directory, notWaiting);
    await restarted.retry();
    expect(f.send).toHaveBeenCalledWith("second", expect.any(String), expect.anything());
    await restarted.stop();
  });

  it("does not create a missing directory on retry and skips re-scanning when idle clean", async () => {
    const directory = join(temporary, "empty-no-mkdir");
    const f = fixture(directory);
    await f.notifications.retry({ periodic: true });
    await expect(readdir(directory)).rejects.toMatchObject({ code: "ENOENT" });
    // 第二次周期调用命中 idleClean，不应创建目录或抛错
    await f.notifications.retry({ periodic: true });
    await expect(readdir(directory)).rejects.toMatchObject({ code: "ENOENT" });
    await f.notifications.stop();
  });

  it("skips re-reading settled receipts during periodic and explicit retries and cleans expired ones", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const directory = join(temporary, "settled-skip");
      const f = fixture(directory);
      const readSpy = vi.spyOn(await import("../../server/bots/files"), "readRegularText");
      await f.notifications.finished(f.event, f.paseo);
      expect(f.send).toHaveBeenCalledOnce();
      await f.notifications.stop();

      // 模拟重启后首次 retry：扫描磁盘并读取一次，将已送达回执记入 knownSettled
      const restarted = new HandoffNotifications(f.host, directory, notWaiting);
      readSpy.mockClear();
      await restarted.retry();
      expect(readSpy).toHaveBeenCalledTimes(1);
      readSpy.mockClear();

      // 周期 retry 在 1 小时内走零 syscall 返回，不读回执
      await restarted.retry({ periodic: true });
      expect(readSpy).not.toHaveBeenCalled();

      // 显式 retry 强制扫描目录，但仍跳过未满 30 天的 knownSettled 回执
      await restarted.retry();
      expect(readSpy).not.toHaveBeenCalled();

      // 推进超过 30 天后周期 retry 触发清理并删除过期回执
      vi.setSystemTime(Date.now() + 31 * 86400_000);
      await restarted.retry({ periodic: true });
      expect(await readdir(directory)).toEqual([]);
      readSpy.mockRestore();
      await restarted.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("delivers newly created receipts even after entering idle clean state", async () => {
    const directory = join(temporary, "new-after-idle");
    const f = fixture(directory);
    await f.notifications.retry({ periodic: true });
    await f.notifications.finished(f.event, f.paseo);
    expect(f.send).toHaveBeenCalledOnce();
    await f.notifications.stop();
  });
});

const captureCleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of captureCleanups.splice(0)) cleanup();
});

function createCaptureFixture() {
  const dir = mkdtempSync(join(tmpdir(), "toolkit-handoff-notices-"));
  captureCleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  const event = {
    agent: {
      id: "target-agent",
      metadata: {
        [HANDOFF_REQUEST_METADATA]: {
          requesterAgentId: "requester-agent",
          requesterBotId: "bot-a",
          notify: true,
        },
      },
    },
    turnId: "turn-1",
    outcome: { kind: "completed" as const },
  };
  const captureId = createHash("sha256")
    .update(JSON.stringify([event.agent.id, event.turnId, event.outcome.kind]))
    .digest("hex");
  const captureFile = join(dir, `capture-${captureId}.json`);
  writeFileSync(captureFile, JSON.stringify(event));

  const targetSnapshot = {
    agent: {
      id: "target-agent",
      status: "idle",
      archivedAt: null,
      labels: { [BOT_LABEL]: "bot-b", [ASKED_BY_LABEL]: "bot-a" },
      metadata: event.agent.metadata,
    },
  };
  const requesterSnapshot = {
    agent: {
      id: "requester-agent",
      status: "idle",
      archivedAt: null,
      labels: { [BOT_LABEL]: "bot-a" },
      metadata: {},
    },
  };
  const send = vi.fn(async () => {});
  const paseo = {
    agents: {
      ref: (id: string) => ({
        refresh: async () => (id === "target-agent" ? targetSnapshot : requesterSnapshot),
        send,
        timeline: {
          refetch: async () => ({
            epoch: "e1",
            entries: [],
            hasOlder: false,
            staleCursor: false,
            gap: false,
            error: null,
          }),
        },
      }),
    },
  };
  const host = {
    requirePaseo: () => paseo,
    bot: vi.fn(async () => ({ id: "bot-b", name: "Helper" })),
    values: vi.fn(async () => ({
      bots: [
        { id: "bot-a", archived: false },
        { id: "bot-b", archived: false },
      ],
    })),
  };

  return { dir, host, notifications: new HandoffNotifications(host as never, dir, notWaiting) };
}

it("notice 落盘前停止时保留 capture 文件以便下次恢复", async () => {
  const f = createCaptureFixture();
  f.host.bot.mockImplementationOnce(async () => {
    f.notifications.stop();
    return { id: "bot-b", name: "Helper" };
  });
  await f.notifications.retry();
  expect(readdirSync(f.dir).some((name) => name.startsWith("capture-"))).toBe(true);
});

it("notice 落盘后在 deliver 期间停止时仍删除 capture 文件", async () => {
  const f = createCaptureFixture();
  f.host.values.mockImplementationOnce(async () => {
    f.notifications.stop();
    return {
      bots: [
        { id: "bot-a", archived: false },
        { id: "bot-b", archived: false },
      ],
    };
  });
  await f.notifications.retry();
  expect(readdirSync(f.dir).some((name) => name.startsWith("capture-"))).toBe(false);
  expect(readdirSync(f.dir).some((name) => /^[a-f0-9]{64}\.json$/.test(name))).toBe(true);
});

describe("委派等待探测", () => {
  const listOf = (
    entries: { labels: Record<string, string>; status: string; archivedAt?: string }[],
  ) => vi.fn(async () => ({ entries: entries.map((agent) => ({ agent })) }));

  it("有待回答的普通互动卡时视为等待，不再查询下游", async () => {
    const list = listOf([]);
    const probe = createHandoffWaitingProbe({ hasOpenChatCard: async () => true });
    expect(await probe({ agents: { list } } as never, "working")).toBe("card");
    expect(list).not.toHaveBeenCalled();
  });

  it("翻页查找下游运行中的委派，不依赖第一页大小", async () => {
    const downstream = { [ASKED_IN_LABEL]: "working", [ASK_NOTIFY_LABEL]: "true" };
    const list = vi.fn(async ({ page }: { page: { limit: number; cursor?: string } }) => {
      if (!page.cursor) {
        return {
          entries: Array.from({ length: 50 }, () => ({
            agent: { labels: downstream, status: "idle" },
          })),
          pageInfo: { hasMore: true, nextCursor: "page-2" },
        };
      }
      return {
        entries: [{ agent: { labels: downstream, status: "running" } }],
        pageInfo: { hasMore: false, nextCursor: null },
      };
    });
    const probe = createHandoffWaitingProbe({ hasOpenChatCard: async () => false });
    expect(await probe({ agents: { list } } as never, "working")).toBe("delegation");
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls[1]![0].page.cursor).toBe("page-2");
  });

  it("只把开启通知且仍在运行的下游委派视为等待", async () => {
    const downstream = { [ASKED_IN_LABEL]: "working", [ASK_NOTIFY_LABEL]: "true" };
    const probe = createHandoffWaitingProbe({ hasOpenChatCard: async () => false });
    const running = listOf([{ labels: downstream, status: "running" }]);
    expect(await probe({ agents: { list: running } } as never, "working")).toBe("delegation");
    expect(running).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: expect.objectContaining({
          labels: { [ASKED_IN_LABEL]: "working", [ASK_NOTIFY_LABEL]: "true" },
        }),
      }),
    );
    for (const entries of [
      [{ labels: downstream, status: "idle" }],
      [{ labels: { ...downstream, [ASK_NOTIFY_LABEL]: "false" }, status: "running" }],
      [{ labels: { ...downstream, [ASKED_IN_LABEL]: "other" }, status: "running" }],
      [{ labels: downstream, status: "running", archivedAt: "2026-01-01" }],
    ])
      expect(await probe({ agents: { list: listOf(entries) } } as never, "working")).toBeNull();
  });
});
