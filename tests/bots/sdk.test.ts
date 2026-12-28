import { expect, it, vi } from "vitest";
import { BOT_LABEL, deliverToIdleBotChat, getBotChat, listBotAgents } from "../../shared/bots/sdk";
import { deliverToIdleBotChat as internalDelivery } from "../../server/bots/chat-delivery";

const input = { botId: "bot", agentId: "chat", text: "你好", messageId: "request-1" };

function setup(fields = {}) {
  const agent = { id: "chat", labels: { [BOT_LABEL]: "bot" }, status: "idle", ...fields };
  const send = vi.fn();
  const refresh = vi.fn(async () => ({ agent }));
  const list = vi.fn(async () => ({ entries: [{ agent }], pageInfo: { hasMore: false } }));
  const api = { agents: { list, ref: () => ({ refresh, send }) } } as never;
  return { api, send };
}

it("外部入口与内部投递共享实现，保留消息标识", async () => {
  const { api, send } = setup();
  expect(internalDelivery).toBe(deliverToIdleBotChat);
  expect((await listBotAgents(api, "bot")).map((agent) => agent.id)).toEqual(["chat"]);
  expect(await getBotChat(api, "chat")).toMatchObject({ state: "idle" });
  expect(await deliverToIdleBotChat(api, input)).toEqual({ kind: "sent" });
  expect(send).toHaveBeenCalledWith(input.text, {
    messageId: input.messageId,
    activeTurnBehavior: "steer",
  });
});

it.each([
  [{ labels: {} }, "unavailable"],
  [{ archivedAt: "2026-01-01" }, "archived"],
  [{ status: "running" }, "waiting"],
  [{ pendingPermissions: [{ id: "p" }] }, "waiting"],
] as const)("不向不可投递的会话发送消息 %j", async (fields, kind) => {
  const { api, send } = setup(fields);
  expect(await deliverToIdleBotChat(api, input)).toEqual({ kind });
  expect(send).not.toHaveBeenCalled();
});

it("结果未知时不重发", async () => {
  const { api, send } = setup();
  send.mockRejectedValue({ code: "agent_request_outcome_unknown" });
  expect(await deliverToIdleBotChat(api, input)).toMatchObject({
    kind: "error",
    outcomeUnknown: true,
  });
  expect(send).toHaveBeenCalledTimes(1);
});
