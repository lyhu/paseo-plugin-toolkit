import { z } from "zod";
import { DISPATCH_STATES } from "./projects";
import { TASK_STATUSES } from "./tasks";

// 工作项只投影委派的进度与跳转坐标，不持久化第二份会话或回执。
export const WorkItemSchema = z.object({
  kind: z.enum(["handoff", "dispatch", "task"]),
  id: z.string(),
  botId: z.string(),
  title: z.string(),
  state: z.enum([...DISPATCH_STATES, ...TASK_STATUSES, "attention", "accepted"]),
  detail: z.string().optional(),
  updatedAt: z.string(),
  origin: z.object({ botId: z.string(), agentId: z.string() }).nullable(),
  agentId: z.string().nullable(),
  remote: z
    .object({
      serverId: z.string(),
      agentId: z.string().nullable(),
      location: z.string(),
      requestId: z.string().nullable(),
      orphaned: z.boolean(),
    })
    .optional(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;

export const WORK_GROUPS = ["action", "active", "review", "finished"] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

export function workGroup(item: WorkItem): WorkGroup {
  if (item.remote?.orphaned) return "action";
  switch (item.state) {
    case "running":
    case "dispatched":
    case "pending":
    case "ready":
      return "active";
    case "attention":
    case "completed":
      return "review";
    case "done":
    case "stopped":
    case "cancelled":
    case "accepted":
      return "finished";
    default:
      return "action";
  }
}
