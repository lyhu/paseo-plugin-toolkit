import { describe, expect, it } from "vitest";
import {
  PENDING_KIND_ORDER,
  approvalChatTarget,
  comparePendingItems,
  pendingItemKey,
  type PendingItem,
} from "../../shared/bots/pending";
import { PolicyTargetSchema } from "../../shared/bots/policy";
import { controlPlaneListOrdersRpc } from "../../shared/bots/rpc/control-plane";
import {
  PolicySnapshotSchema,
  WORK_ORDER_KINDS,
  WORK_ORDER_STATUSES,
} from "../../shared/bots/work-orders";

function makeItem(overrides: Partial<PendingItem> = {}): PendingItem {
  return {
    botId: "bot-1",
    agentId: "chat-1",
    kind: "interaction",
    requestId: "req-1",
    title: "测试项",
    createdAt: "2026-09-27T10:00:00.000Z",
    status: null,
    detail: null,
    ...overrides,
  };
}

describe("shared/bots/pending 公共辅助函数", () => {
  it("导出 PENDING_KIND_ORDER、pendingItemKey 与 comparePendingItems 并保持排序一致", () => {
    expect(PENDING_KIND_ORDER).toEqual({
      permission: 0,
      proposal: 1,
      interaction: 2,
      task: 3,
      gate: 4,
    });

    const a = makeItem({ kind: "gate", requestId: "g-1", createdAt: "2026-09-27T10:00:00.000Z" });
    const b = makeItem({
      kind: "permission",
      requestId: "p-1",
      createdAt: "2026-09-27T10:00:00.000Z",
    });
    const newer = makeItem({
      kind: "task",
      requestId: "t-1",
      createdAt: "2026-09-27T11:00:00.000Z",
    });
    const undated = makeItem({ kind: "permission", requestId: "p-2", createdAt: null });

    expect(pendingItemKey(a)).toBe("bot-1\0chat-1\0gate\0g-1");
    expect([a, undated, b, newer].sort(comparePendingItems).map((item) => item.requestId)).toEqual([
      "t-1",
      "p-1",
      "g-1",
      "p-2",
    ]);
  });

  it("approvalChatTarget 统一推导策略审批工单归属聊天", () => {
    // 1. Bot 发起且带 agentId：归属发起方 Bot 与对应会话
    expect(
      approvalChatTarget({
        requester: { kind: "bot", botId: "lead-bot", agentId: "chat-lead" },
        targetBotId: "ops-bot",
      }),
    ).toEqual({ botId: "lead-bot", agentId: "chat-lead" });

    // 2. Bot 发起但 agentId 为空（仅边界兜底）
    expect(
      approvalChatTarget({
        requester: { kind: "bot", botId: "lead-bot", agentId: "" },
        targetBotId: "ops-bot",
      }),
    ).toEqual({ botId: "lead-bot", agentId: "" });

    // 3. 非 Bot 发起且 targetBotId 非空：回退到 targetBotId 且 agentId 为空串
    expect(
      approvalChatTarget({
        requester: { kind: "user" },
        targetBotId: "ops-bot",
      }),
    ).toEqual({ botId: "ops-bot", agentId: "" });

    // 4. 双方均为空时返回 null
    expect(
      approvalChatTarget({
        requester: { kind: "user" },
        targetBotId: "   ",
      }),
    ).toBeNull();
  });
});

describe("shared/bots 策略目标与控制面契约约束", () => {
  it("PolicyTargetSchema 与 PolicySnapshotSchema 保持向后兼容", () => {
    const target = PolicyTargetSchema.parse({});
    expect(target).toEqual({
      serverId: null,
      hostLabel: "",
      linkId: null,
      projectName: "",
      env: "",
      workspaceId: null,
      workspaceName: "",
    });

    const legacySnapshot = PolicySnapshotSchema.parse({
      action: "delegate_task",
      env: "prod",
      taskSummary: "legacy snapshot",
    });
    expect(legacySnapshot.action).toBe("delegate_task");
    expect(legacySnapshot.serverId).toBeNull();
  });

  it("controlPlaneListOrdersRpc 限制 statuses 与 kinds 数组长度上限", () => {
    const valid = controlPlaneListOrdersRpc.input.safeParse({
      statuses: [...WORK_ORDER_STATUSES],
      kinds: [...WORK_ORDER_KINDS],
    });
    expect(valid.success).toBe(true);

    const tooManyStatuses = controlPlaneListOrdersRpc.input.safeParse({
      statuses: [...WORK_ORDER_STATUSES, "ready"],
    });
    expect(tooManyStatuses.success).toBe(false);

    const tooManyKinds = controlPlaneListOrdersRpc.input.safeParse({
      kinds: [...WORK_ORDER_KINDS, "dispatch"],
    });
    expect(tooManyKinds.success).toBe(false);
  });
});
