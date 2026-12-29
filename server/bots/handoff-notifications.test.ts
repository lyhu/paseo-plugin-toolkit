import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import { ASKED_BY_LABEL, HANDOFF_REQUEST_METADATA } from "../../shared/bots/handoff";
import { HandoffNotifications } from "./handoff-notifications";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function createCaptureFixture() {
  const dir = mkdtempSync(join(tmpdir(), "toolkit-handoff-notices-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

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

  return { dir, host, notifications: new HandoffNotifications(host as never, dir) };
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
