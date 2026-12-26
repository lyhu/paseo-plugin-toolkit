import { z } from "zod";

// 工作项只投影委派的进度与跳转坐标，不持久化第二份会话或回执。
export const WorkItemSchema = z.object({
  kind: z.literal("handoff"),
  id: z.string(),
  botId: z.string(),
  title: z.string(),
  state: z.enum(["needs_input", "failed", "running", "attention", "done"]),
  updatedAt: z.string(),
  origin: z.object({ botId: z.string(), agentId: z.string() }).nullable(),
  agentId: z.string().nullable(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;
