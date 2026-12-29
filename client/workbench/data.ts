import { type PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { type CatalogSnapshot } from "../project-tree/catalog";
import { hideProjectPreferenceUpdate } from "./groups";
import { nativeWorkbenchProjects, nativeProjectPreferences } from "./native-projects";
import {
  defaultWorkbenchState,
  readWorkbenchState,
  saveWorkbenchPreferences,
  saveWorkbenchMemory,
  removeWorkbenchMemory,
  type WorkbenchState,
} from "../../shared/workbench/state";
import {
  readPersonalAI,
  setPersonalAIReference,
  saveWorkbenchSkill,
  toggleWorkbenchSkill,
  type PersonalAIState,
} from "../../shared/workbench/ai";
import {
  listCreationPlans,
  executeCreationPlan,
  cancelCreationPlan,
  editCreationPlan,
  type CreationPlan,
} from "../../shared/workbench/operations";
import {
  readSearchStatus,
  searchWorkbenchHistory,
  indexWorkbenchSession,
  cancelWorkbenchIndex,
  clearWorkbenchIndex,
} from "../../shared/workbench/search";
import { scheduleVisiblePoll } from "../web/visibility";
import type { WorkbenchModel, WorkbenchSearchResult } from "./types";

interface StoreSnapshot {
  state: WorkbenchState;
  ai: PersonalAIState;
  plans: CreationPlan[];
  loading: boolean;
  error: string;
  optimisticPins: string[] | null;
}

interface PinEntry {
  transform: (pins: string[]) => string[];
}

export type WorkbenchAcquireMode = "sidebar" | "full";

interface RefreshOptions {
  includePersonalAI: boolean;
  includePlans: boolean;
}

interface WorkbenchHostStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): StoreSnapshot;
  acquire(mode?: WorkbenchAcquireMode): () => void;
  setCatalog(catalog: CatalogSnapshot): void;
  refresh(): Promise<void>;
  enqueueMutation<T>(task: () => Promise<T>): Promise<T>;
  savePreferences(
    update: Partial<WorkbenchModel["preferences"]>,
    catalog: CatalogSnapshot,
  ): Promise<void>;
  updatePinned(
    transform: (pins: string[]) => string[],
    catalog: CatalogSnapshot,
    hideProjectIds?: readonly string[],
  ): Promise<void>;
  saveMemory(input: Parameters<WorkbenchModel["saveMemory"]>[0]): Promise<void>;
  removeMemory(id: string): Promise<void>;
  setAI(next: PersonalAIState): void;
}

const POLL_INTERVAL_MS = 15000;
const storesByClient = new WeakMap<object, Map<string, WorkbenchHostStore>>();

function jsonEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

function createHostStore(client: PluginClientContext): WorkbenchHostStore {
  let snapshot: StoreSnapshot = {
    state: defaultWorkbenchState(),
    ai: { root: "", initialized: false, skills: [] },
    plans: [],
    loading: true,
    error: "",
    optimisticPins: null,
  };
  let catalogRef: CatalogSnapshot | null = null;
  let mutating = false;
  let mutationQueue: Promise<void> = Promise.resolve();
  const pinOps: PinEntry[] = [];
  let aiVersion = 0;
  let planVersion = 0;
  let cancelPoll: (() => void) | undefined;
  let subscribers = 0;
  let fullSubscribers = 0;
  let epoch = 0;
  let pollId = 0;
  const listeners = new Set<() => void>();

  const emit = (patch: Partial<StoreSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  const projectPins = () =>
    pinOps.reduce(
      (next, entry) => entry.transform(next),
      snapshot.state.preferences.pinnedWorkspaces,
    );

  const acceptState = (next: WorkbenchState) => {
    snapshot = { ...snapshot, state: next };
    emit({ optimisticPins: pinOps.length ? projectPins() : null });
  };

  async function fetchState(options: RefreshOptions) {
    const token = epoch;
    const aiToken = options.includePersonalAI ? ++aiVersion : undefined;
    const planToken = options.includePlans ? ++planVersion : undefined;
    const statePromise = client.rpc(readWorkbenchState, {});
    const aiPromise = options.includePersonalAI ? client.rpc(readPersonalAI, {}) : undefined;
    const plansPromise = options.includePlans ? client.rpc(listCreationPlans, {}) : undefined;
    const [next, personal, operations] = await Promise.all([statePromise, aiPromise, plansPromise]);
    if (subscribers === 0 || token !== epoch) return;
    const patch: Partial<StoreSnapshot> = {};
    if (aiToken === aiVersion && personal !== undefined && !jsonEqual(personal, snapshot.ai))
      patch.ai = personal;
    if (
      planToken === planVersion &&
      operations !== undefined &&
      !jsonEqual(operations, snapshot.plans)
    )
      patch.plans = operations;
    if (snapshot.error !== "") patch.error = "";
    if (!mutating && next.revision >= snapshot.state.revision) {
      if (next.revision !== snapshot.state.revision || !jsonEqual(next, snapshot.state)) {
        patch.state = next;
        if (pinOps.length) {
          patch.optimisticPins = pinOps.reduce(
            (acc, entry) => entry.transform(acc),
            next.preferences.pinnedWorkspaces,
          );
        }
      }
    }
    if (Object.keys(patch).length > 0) emit(patch);
  }

  function refresh() {
    return fetchState({
      includePersonalAI: true,
      includePlans: true,
    });
  }

  function scheduleNext(token: number, activePollId: number) {
    if (subscribers === 0 || token !== epoch || activePollId !== pollId) return;
    cancelPoll?.();
    cancelPoll = scheduleVisiblePoll(() => {
      cancelPoll = undefined;
      if (subscribers === 0 || token !== epoch || activePollId !== pollId) return;
      void poll(token);
    }, POLL_INTERVAL_MS);
  }

  async function poll(token: number, options?: RefreshOptions) {
    const activePollId = ++pollId;
    cancelPoll?.();
    cancelPoll = undefined;
    const effectiveOptions: RefreshOptions =
      options ??
      (fullSubscribers > 0
        ? { includePersonalAI: true, includePlans: true }
        : { includePersonalAI: false, includePlans: false });
    try {
      await fetchState(effectiveOptions);
    } catch (cause) {
      if (subscribers > 0 && token === epoch && activePollId === pollId)
        emit({ error: String(cause) });
    } finally {
      if (subscribers > 0 && token === epoch && activePollId === pollId) {
        if (snapshot.loading) emit({ loading: false });
        scheduleNext(token, activePollId);
      }
    }
  }

  function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
    const run = async () => {
      mutating = true;
      try {
        return await task();
      } finally {
        mutating = false;
      }
    };
    const result = mutationQueue.then(run, run);
    mutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function removePinEntry(entry: PinEntry) {
    const index = pinOps.indexOf(entry);
    if (index !== -1) pinOps.splice(index, 1);
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
    setCatalog(catalog) {
      catalogRef = catalog;
    },
    acquire(mode: WorkbenchAcquireMode = "full") {
      subscribers += 1;
      const isFull = mode === "full";
      if (isFull) fullSubscribers += 1;
      if (subscribers === 1) {
        const token = ++epoch;
        // 首次挂载：侧栏仅拉 state + personalAI；全屏补拉创建方案，正文状态仅在打开检索时读取。
        void poll(
          token,
          isFull
            ? { includePersonalAI: true, includePlans: true }
            : { includePersonalAI: true, includePlans: false },
        );
      } else if (isFull && fullSubscribers === 1) {
        // 由仅侧栏升级到全屏工作台：立即补拉一次全量并切换周期轮询为全量。
        void poll(epoch, {
          includePersonalAI: true,
          includePlans: true,
        });
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        subscribers = Math.max(0, subscribers - 1);
        if (isFull) fullSubscribers = Math.max(0, fullSubscribers - 1);
        if (subscribers === 0) {
          epoch += 1;
          pinOps.length = 0;
          if (snapshot.optimisticPins) emit({ optimisticPins: null });
          pollId += 1;
          cancelPoll?.();
          cancelPoll = undefined;
        }
      };
    },
    refresh,
    enqueueMutation,
    savePreferences(update, catalog) {
      catalogRef = catalog;
      return enqueueMutation(async () => {
        const activeCatalog = catalogRef ?? catalog;
        const next = await client.rpc(saveWorkbenchPreferences, {
          revision: snapshot.state.revision,
          preferences: {
            ...nativeProjectPreferences(activeCatalog, snapshot.state.preferences),
            ...update,
          },
        });
        acceptState(next);
      });
    },
    updatePinned(transform, catalog, hideProjectIds) {
      catalogRef = catalog;
      const entry: PinEntry = { transform };
      pinOps.push(entry);
      emit({ optimisticPins: projectPins() });
      const token = epoch;
      return enqueueMutation(async () => {
        if (subscribers === 0 || token !== epoch) {
          removePinEntry(entry);
          return;
        }
        const save = async () => {
          const activeCatalog = catalogRef ?? catalog;
          const next = await client.rpc(saveWorkbenchPreferences, {
            revision: snapshot.state.revision,
            preferences: {
              ...nativeProjectPreferences(activeCatalog, snapshot.state.preferences),
              ...(hideProjectIds
                ? hideProjectPreferenceUpdate(snapshot.state.preferences, hideProjectIds)
                : {}),
              pinnedWorkspaces: transform(snapshot.state.preferences.pinnedWorkspaces),
            },
          });
          removePinEntry(entry);
          if (next.revision >= snapshot.state.revision) acceptState(next);
        };
        try {
          for (let attempt = 0; ; attempt++) {
            try {
              await save();
              return;
            } catch (error) {
              if (subscribers === 0 || token !== epoch) return;
              const latest = await client.rpc(readWorkbenchState, {});
              if (subscribers === 0 || token !== epoch) return;
              const advanced = latest.revision > snapshot.state.revision;
              if (advanced) acceptState(latest);
              // 仅重试已确认的修订冲突，避免连接中断时重放结果未知的操作。
              if (attempt || !advanced || !/其他设备更新|revision conflict/i.test(String(error)))
                throw error;
            }
          }
        } finally {
          if (pinOps.includes(entry)) {
            removePinEntry(entry);
            emit({ optimisticPins: pinOps.length ? projectPins() : null });
          }
        }
      });
    },
    saveMemory(input) {
      return enqueueMutation(async () => {
        const next = await client.rpc(saveWorkbenchMemory, {
          ...input,
          revision: snapshot.state.revision,
        });
        acceptState(next);
      });
    },
    removeMemory(id) {
      return enqueueMutation(async () => {
        const next = await client.rpc(removeWorkbenchMemory, {
          id,
          revision: snapshot.state.revision,
        });
        acceptState(next);
      });
    },
    setAI(next) {
      aiVersion++;
      emit({ ai: next });
    },
  };
}

function getHostStore(client: PluginClientContext, hostId: string): WorkbenchHostStore {
  // 以 rpc 函数引用作为身份键，避免调用方每次渲染传入新的 { rpc } 包装对象时重建 store。
  const storeKey = typeof client.rpc === "function" ? client.rpc : client;
  let hostMap = storesByClient.get(storeKey);
  if (!hostMap) {
    hostMap = new Map();
    storesByClient.set(storeKey, hostMap);
  }
  let store = hostMap.get(hostId);
  if (!store) {
    store = createHostStore(client);
    hostMap.set(hostId, store);
  }
  return store;
}

export function useWorkbenchModel(
  client: PluginClientContext,
  props: { host: { id: string; label?: string } },
  catalog: CatalogSnapshot,
  refreshCatalog: () => Promise<void>,
  mode: WorkbenchAcquireMode = "full",
): WorkbenchModel {
  const store = getHostStore(client, props.host.id);
  const storeSnapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  store.setCatalog(catalog);

  useEffect(() => {
    return store.acquire(mode);
  }, [store, mode]);

  const { state, ai, plans, loading, error, optimisticPins } = storeSnapshot;
  const hosts = useMemo(
    () =>
      catalog.hosts.map((host) => ({
        id: host.serverId,
        name: host.label,
        status: host.status,
        error: catalog.errors[host.serverId],
      })),
    [catalog.hosts, catalog.errors],
  );
  const workspaces = useMemo(
    () =>
      Object.values(catalog.catalogs).flatMap((c) =>
        c.workspaces.map((w) => ({
          id: w.id,
          serverId: w.serverId,
          projectId: w.projectId,
          name: w.name,
          path: w.cwd,
        })),
      ),
    [catalog.catalogs],
  );
  const sessions = useMemo(
    () =>
      Object.entries(catalog.catalogs)
        .flatMap(([serverId, c]) =>
          (c.sessions ?? []).map((s) => ({ ...s, serverId, title: s.title ?? "未命名会话" })),
        )
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [catalog.catalogs],
  );
  const preferences = useMemo(
    () =>
      nativeProjectPreferences(catalog, {
        ...state.preferences,
        pinnedWorkspaces: optimisticPins ?? state.preferences.pinnedWorkspaces,
      }),
    [catalog, state.preferences, optimisticPins],
  );
  const projects = useMemo(
    () =>
      nativeWorkbenchProjects(catalog, ai).map((project) => ({
        ...project,
        tags: Object.entries(preferences.scenarioProjects ?? {})
          .filter(([, ids]) => ids.includes(project.id))
          .map(([id]) => id),
      })),
    [catalog, ai, preferences.scenarioProjects],
  );
  return {
    hosts,
    projects,
    nativeProjects: projects,
    workspaces,
    sessions,
    preferences,
    memories: state.memories,
    skills: ai.skills.map((s) => ({ ...s, id: s.slug, loaded: false })),
    plans: plans.map((p) => ({ ...p, ...p.payload, title: p.payload.name })),
    ai: { ...ai, serverId: ai.serverId ?? props.host.id },
    loading,
    editable: catalog.editable && !error,
    error: error || catalog.organizationError || undefined,
    async refresh() {
      await Promise.all([store.refresh(), refreshCatalog()]);
    },
    savePreferences(update) {
      return store.savePreferences(update, catalogRef.current);
    },
    updatePinned(transform, hideProjectIds) {
      return store.updatePinned(transform, catalogRef.current, hideProjectIds);
    },
    async search(query, scope) {
      const needle = query.trim().toLocaleLowerCase();
      if (!needle) return { results: [] };
      const results: WorkbenchSearchResult[] =
        scope === "history"
          ? []
          : [
              ...projects.map((p) => ({
                id: p.id,
                kind: "project" as const,
                title: p.name,
                detail: p.instances.map((i) => i.path).join(" · "),
                serverId: p.instances[0]?.serverId,
                projectId: p.instances[0]?.projectId,
              })),
              ...workspaces.map((w) => ({
                id: JSON.stringify([w.serverId, w.id]),
                kind: "workspace" as const,
                title: w.name,
                detail: w.path,
                serverId: w.serverId,
                projectId: w.projectId,
                workspaceId: w.id,
              })),
              ...sessions.map((s) => ({
                id: JSON.stringify([s.serverId, s.id]),
                kind: "session" as const,
                title: s.title,
                detail: s.serverId,
                serverId: s.serverId,
                workspaceId: s.workspaceId,
                agentId: s.id,
              })),
              ...hosts.map((h) => ({
                id: h.id,
                kind: "host" as const,
                title: h.name,
                detail: h.status,
                serverId: h.id,
              })),
              ...state.memories.map((m) => ({
                id: m.id,
                kind: "memory" as const,
                title: m.title,
                detail: m.body,
              })),
            ].filter(
              (r) =>
                (scope === "all" || r.kind === scope) &&
                `${r.title} ${r.detail}`.toLocaleLowerCase().includes(needle),
            );
      let coverage = "项目与工作区目录；最近最多 400 条会话元数据/Host";
      if (scope === "all" || scope === "session" || scope === "history") {
        try {
          const found = await client.rpc(searchWorkbenchHistory, {
            query: query.trim(),
            limit: 30,
          });
          results.push(
            ...found.hits.map((h) => ({
              id: JSON.stringify([h.serverId, h.agentId, h.epoch, h.seq]),
              kind: "session" as const,
              title: h.title,
              detail: h.text,
              serverId: h.serverId,
              workspaceId: h.workspaceId,
              agentId: h.agentId,
              stale: hosts.find((host) => host.id === h.serverId)?.status !== "online",
            })),
          );
          coverage += `；${found.coverage.filter((s) => s.status === "ready").length} 个会话正文已索引（历史快照）`;
        } catch (error) {
          if (scope === "history") throw error;
          coverage += "；正文搜索暂不可用；目录结果来自已读取数据";
        }
      }
      return { results: results.slice(0, 100), coverage };
    },
    async readIndexStatus() {
      return client.rpc(readSearchStatus, {});
    },
    async indexSession(session) {
      await client.rpc(indexWorkbenchSession, { ...session, agentId: session.id });
    },
    async cancelIndex(session) {
      const statuses = session ? [session] : await client.rpc(readSearchStatus, {});
      for (const item of statuses.filter((s) => s.status === "queued" || s.status === "indexing"))
        await client.rpc(cancelWorkbenchIndex, item);
    },
    async clearSearchIndex(session) {
      for (const item of session ? [session] : await client.rpc(readSearchStatus, {}))
        await client.rpc(clearWorkbenchIndex, item);
    },
    async setAIReference(project) {
      store.setAI(await client.rpc(setPersonalAIReference, { project }));
    },
    saveMemory(input) {
      return store.saveMemory(input);
    },
    removeMemory(id) {
      return store.removeMemory(id);
    },
    async toggleSkill(id, enabled) {
      store.setAI(await client.rpc(toggleWorkbenchSkill, { slug: id, enabled }));
    },
    async saveSkill(input) {
      store.setAI(await client.rpc(saveWorkbenchSkill, { ...input, description: input.name }));
    },
    async executePlan(id, revision) {
      await client.rpc(executeCreationPlan, { id, revision });
      await Promise.all([store.refresh(), refreshCatalog()]);
    },
    async cancelPlan(id, revision) {
      await client.rpc(cancelCreationPlan, { id, revision });
      await store.refresh();
    },
    async editPlan(plan, update) {
      const previous = plans.find((p) => p.id === plan.id);
      if (!previous || previous.revision !== plan.revision) throw new Error("计划已变化，请刷新。");
      const hostChanged = previous.payload.serverId !== update.serverId;
      const nextWorkspaceId =
        "workspaceId" in update
          ? update.workspaceId
          : hostChanged
            ? undefined
            : previous.payload.workspaceId;
      await client.rpc(editCreationPlan, {
        id: plan.id,
        revision: plan.revision,
        payload: {
          ...previous.payload,
          name: update.title,
          ...("prompt" in update ? { prompt: update.prompt || undefined } : {}),
          ...(previous.payload.serverId !== update.serverId ? { projectId: undefined } : {}),
          serverId: update.serverId,
          workspaceId: nextWorkspaceId,
          ...(previous.payload.kind !== "session" ? { path: update.path } : {}),
        },
      });
      await store.refresh();
    },
  };
}
