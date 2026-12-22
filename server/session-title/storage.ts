import { join } from "node:path";
import { z } from "zod";
import { jobSchema, resultSchema } from "../../shared/session-title/contracts";
import { createKeyedJsonStore } from "../storage/keyed-json";
import { paseoHome } from "../models/storage";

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
});
export type TitleState = z.infer<typeof stateSchema>;

function compatible(state: TitleState) {
  if (state.protected && !state.protectionReason) state.protectionReason = "legacy-unknown";
  return state;
}

export interface TitleStore {
  remove(id: string): void;
  list(): TitleState[];
  read(id: string): TitleState;
  update(id: string, change: (state: TitleState) => TitleState): TitleState;
  update(
    id: string,
    expectedRevision: number,
    change: (state: TitleState) => TitleState,
  ): TitleState;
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
    }),
    normalize: compatible,
    concurrencyError: "会话总结已变化，请刷新后重试。",
    onCorrupt: (name, error) => {
      console.warn(`[toolkit] 跳过损坏的会话标题状态文件 ${name}:`, error);
    },
  });

  function update(id: string, change: (state: TitleState) => TitleState): TitleState;
  function update(
    id: string,
    expectedRevision: number,
    change: (state: TitleState) => TitleState,
  ): TitleState;
  function update(
    id: string,
    expectedOrChange: number | ((state: TitleState) => TitleState),
    maybeChange?: (state: TitleState) => TitleState,
  ): TitleState {
    if (typeof expectedOrChange === "number") {
      return store.update(id, expectedOrChange, maybeChange!);
    }
    return store.update(id, expectedOrChange);
  }

  return {
    remove: (id) => store.remove(id),
    list: () => store.list(),
    read: (id) => store.read(id),
    update,
  };
}
