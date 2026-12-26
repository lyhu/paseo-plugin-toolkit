import { foldText, redactSecrets } from "../../shared/bots/activity";
import { BOT_LABEL } from "../../shared/bots/bot";
import { handoffRequest } from "../../shared/bots/handoff";
import type { PendingItem } from "../../shared/bots/pending";
import { chatBucket } from "../../shared/bots/sidebar";
import { TASK_WORKER_LABEL } from "../../shared/bots/tasks";
import type { WorkItem } from "../../shared/bots/work-items";
import type { PaseoAgent } from "../paseo-types";

// 同一轮权限扫描只留下聊天归属和委派摘要，跨页重复时取最新快照。
export class WorkIndex {
  private readonly owners = new Map<string, string>();
  private readonly handoffs = new Map<string, WorkItem>();

  observe(botId: string, agent: PaseoAgent): void {
    if (agent.archivedAt || agent.labels?.[BOT_LABEL] !== botId) return;
    this.owners.set(agent.id, botId);
    const request = handoffRequest(agent.labels, agent.metadata);
    if (!request || agent.labels[TASK_WORKER_LABEL]) return;
    const previous = this.handoffs.get(agent.id);
    if (previous && previous.updatedAt > agent.updatedAt) return;
    this.handoffs.set(agent.id, {
      kind: "handoff",
      id: agent.id,
      botId,
      agentId: agent.id,
      origin: { botId: request.requesterBotId, agentId: request.requesterAgentId },
      title: foldText(redactSecrets(agent.title || agent.id), 240),
      state: chatBucket({ ...agent, status: agent.status === "initializing" ? "running" : agent.status }),
      updatedAt: agent.updatedAt,
    });
  }

  items(pending: readonly PendingItem[]): WorkItem[] {
    const waiting = new Set(pending.map((item) => item.agentId));
    const items: WorkItem[] = [];
    for (const item of this.handoffs.values()) {
      const origin = item.origin;
      if (!origin || this.owners.get(origin.agentId) !== origin.botId) item.origin = null;
      if (waiting.has(item.id)) item.state = "needs_input";
      items.push(item);
    }
    const rank = { needs_input: 0, failed: 1, running: 2, attention: 3, done: 4 };
    return items.sort((a, b) => rank[a.state] - rank[b.state] || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }
}
