import { foldText, redactSecrets } from "../../shared/bots/activity";
import { BOT_LABEL, type Bot } from "../../shared/bots/bot";
import { handoffRequest } from "../../shared/bots/handoff";
import type { PendingItem } from "../../shared/bots/pending";
import { chatBucket } from "../../shared/bots/sidebar";
import { TASK_WORKER_LABEL, type Task } from "../../shared/bots/tasks";
import { workGroup, type WorkItem } from "../../shared/bots/work-items";
import type { PaseoAgent } from "../platform/paseo/types";
import type { BotsHost } from "./host";

// 与权限扫描共享同一份最新快照，只留下聊天归属和委派摘要。
export class WorkIndex {
  private readonly owners = new Map<string, string>();
  private readonly handoffs = new Map<string, WorkItem>();

  observe(botId: string, agent: PaseoAgent): void {
    this.handoffs.delete(agent.id);
    if (agent.archivedAt || agent.labels?.[BOT_LABEL] !== botId) {
      this.owners.delete(agent.id);
      return;
    }
    this.owners.set(agent.id, botId);
    const request = handoffRequest(agent.labels, agent.metadata);
    if (!request || agent.labels[TASK_WORKER_LABEL]) return;
    this.handoffs.set(agent.id, {
      kind: "handoff",
      id: agent.id,
      botId,
      agentId: agent.id,
      origin: { botId: request.requesterBotId, agentId: request.requesterAgentId },
      title: foldText(redactSecrets(agent.title || agent.id), 240),
      state: chatBucket({
        ...agent,
        status: agent.status === "initializing" ? "running" : agent.status,
      }),
      updatedAt: agent.updatedAt,
    });
  }

  private chat(botId: string, agentId: string) {
    return this.owners.get(agentId) === botId ? { botId, agentId } : null;
  }

  async list(
    host: BotsHost,
    local: readonly Bot[],
    pending: readonly PendingItem[],
    tasks: readonly Task[],
  ) {
    const waiting = new Set(
      pending
        .filter((item) => item.kind !== "task" && this.owners.get(item.agentId) === item.botId)
        .map((item) => item.agentId),
    );
    const items: WorkItem[] = [];
    for (const item of this.handoffs.values()) {
      const origin = item.origin;
      items.push({
        ...item,
        origin: origin ? this.chat(origin.botId, origin.agentId) : null,
        state: waiting.has(item.id) ? "needs_input" : item.state,
      });
    }
    const known = new Set(local.map((bot) => bot.id));
    for (const task of tasks) {
      if (!known.has(task.targetBotId)) continue;
      const requester = task.requester;
      const gate = task.gates.find((entry) => entry.status === "pending");
      const attempt =
        task.attempts.find((entry) => entry.dispatchId === task.activeDispatchId) ??
        task.attempts.at(-1);
      const worker = this.chat(task.targetBotId, gate?.chatId || attempt?.agentId || "");
      const detail = gate?.question || task.blockedReason || task.result?.summary;
      items.push({
        kind: "task",
        id: task.taskId,
        botId: task.targetBotId,
        title: foldText(redactSecrets(task.objective), 240),
        state: task.acceptance
          ? "accepted"
          : task.status === "dispatched" && worker && waiting.has(worker.agentId)
            ? "needs_input"
            : task.status,
        ...(detail ? { detail: foldText(redactSecrets(detail), 240) } : {}),
        updatedAt: task.updatedAt,
        origin: requester.kind === "bot" ? this.chat(requester.botId, requester.agentId) : null,
        agentId: worker?.agentId ?? null,
      });
    }
    // 仅读控制端账本，离线节点也能展示。报告正文和审批决定仍留在原入口。
    let dispatchesOk = true;
    try {
      for (const row of await host.requireRemote().dispatches.all()) {
        if (!known.has(row.botId) || row.purpose === "bootstrap") continue;
        items.push({
          kind: "dispatch",
          id: row.id,
          botId: row.botId,
          title: foldText(redactSecrets(row.title), 240),
          state: row.state,
          updatedAt: row.updatedAt,
          origin: this.chat(row.botId, row.chatId),
          agentId: null,
          remote: {
            serverId: row.serverId,
            agentId: row.agentId,
            location: [
              row.projectName + (row.env ? "@" + row.env : ""),
              row.hostLabel || row.serverId,
              row.workspaceName,
            ]
              .filter(Boolean)
              .map((part) => foldText(redactSecrets(part), 100))
              .join(" · "),
            requestId: row.state === "needs_input" ? row.pendingPermission?.id || null : null,
            orphaned: row.notices.some((notice) => notice.orphaned),
          },
        });
      }
    } catch (error) {
      dispatchesOk = false;
      console.error("toolkit-bots: 无法读取远端派发记录", error);
    }
    const rank = (item: WorkItem) => {
      switch (workGroup(item)) {
        case "action":
          return item.state === "needs_input" || item.state === "waiting-gate" ? 0 : 1;
        case "active":
          return item.state === "pending" || item.state === "ready" ? 3 : 2;
        case "review":
          return 4;
        case "finished":
          return 5;
      }
    };
    items.sort(
      (a, b) =>
        rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
    );
    return { items, dispatchesOk };
  }
}
