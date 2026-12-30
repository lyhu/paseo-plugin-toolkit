import { join } from "node:path";
import { z } from "zod";
import { jobSchema, resultSchema } from "../../shared/session-title/contracts";
import { createKeyedJsonStore, type KeyedJsonStore } from "../platform/storage/keyed-json";
import { paseoHome } from "../platform/storage/paths";

const stateSchema = z.object({
  revision: z.number().int(),
  agentId: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
  archivedAt: z.string().nullable().default(null),
  jobs: z.array(jobSchema).default([]),
  archiveRequest: z
    .object({
      jobId: z.string(),
      title: z.string().nullable(),
      lastUserMessageAt: z.string().nullable(),
      archivedAt: z.string().nullable(),
    })
    .nullable()
    .default(null),
  observedCreation: z.boolean(),
  rounds: z.number().int(),
  epoch: z.string().nullable(),
  lastRequest: z.string().nullable(),
  title: z.string().nullable(),
  establishedTitle: z.string().nullable().optional(),
  pendingManual: z
    .object({ previousTitle: z.string().nullable(), title: z.string(), workspaceId: z.string() })
    .optional(),
  protectionReason: z
    .enum(["manual", "command", "external", "history", "rounds", "archive", "legacy-unknown"])
    .optional(),
  protected: z.boolean(),
  result: resultSchema.nullable(),
  error: z.string().nullable(),
  deleting: z.boolean().default(false),
  deletedProvider: z.object({ id: z.string(), provider: z.string() }).nullable().default(null),
  deletedProviderPending: z
    .object({ id: z.string(), provider: z.string() })
    .nullable()
    .default(null),
});
export type TitleState = z.infer<typeof stateSchema>;

function compatible(state: TitleState) {
  if (state.protected && !state.protectionReason) state.protectionReason = "legacy-unknown";
  return state;
}

/** 会话列表轮询只需要的小投影，避免常驻完整状态（jobs/摘要）。 */
export interface TitleSummary {
  agentId: string | null;
  workspaceId: string | null;
  title: string | null;
  archived: boolean;
  runs: number;
  resultAt: string | null;
  lastJob:
    | (Pick<TitleState["jobs"][number], "id" | "phase" | "at" | "feedback" | "source" | "error"> & {
        failureId?: string;
      })
    | null;
}

function summarize(state: TitleState): TitleSummary {
  const job = state.jobs.at(-1);
  return {
    agentId: state.agentId ?? state.result?.agentId ?? null,
    workspaceId: state.workspaceId ?? state.result?.workspaceId ?? null,
    title: state.title,
    archived: Boolean(state.archivedAt),
    runs: state.jobs.length,
    resultAt: state.result?.at ?? null,
    lastJob: job
      ? {
          id: job.id,
          phase: job.phase,
          at: job.at,
          feedback: job.feedback,
          source: job.source,
          error: job.error,
          failureId: job.failure?.id,
        }
      : null,
  };
}

export interface TitleStore extends Omit<KeyedJsonStore<TitleState>, "listProjected"> {
  /** 轻量摘要列表（带增量缓存），供高频轮询使用。 */
  summaries(): TitleSummary[];
}

export function createTitleStore(home = paseoHome()): TitleStore {
  const store = createKeyedJsonStore<TitleState>({
    directory: join(home, "toolkit", "session-title"),
    schema: stateSchema,
    create: () => ({
      revision: 0,
      agentId: null,
      workspaceId: null,
      archivedAt: null,
      jobs: [],
      archiveRequest: null,
      observedCreation: false,
      rounds: 0,
      epoch: null,
      lastRequest: null,
      title: null,
      protected: false,
      result: null,
      error: null,
      deleting: false,
      deletedProvider: null,
      deletedProviderPending: null,
    }),
    normalize: compatible,
    concurrencyError: "会话总结已变化，请刷新后重试。",
    onCorrupt: (name, error) => {
      console.warn(`[toolkit] 跳过损坏的会话标题状态文件 ${name}:`, error);
    },
  });

  const { read, update, list, remove, listProjected } = store;
  return { read, update, list, remove, summaries: () => listProjected(summarize) };
}
