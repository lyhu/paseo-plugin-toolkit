import { type PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { type CatalogSnapshot } from "../project-tree/catalog";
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
  type IndexStatus,
} from "../../shared/workbench/search";
import type { WorkbenchModel, WorkbenchSearchResult } from "./types";

interface StoreSnapshot {
  state: WorkbenchState;
  ai: PersonalAIState;
  plans: CreationPlan[];
  status: IndexStatus[];
  loading: boolean;
  error: string;
  optimisticPins: string[] | null;
}

interface PinEntry {
  transform: (pins: string[]) => string[];
}

interface WorkbenchHostStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): StoreSnapshot;
  acquire(): () => void;
  setCatalog(catalog: CatalogSnapshot): void;
  refresh(includeSearchStatus?: boolean): Promise<void>;
  enqueueMutation<T>(task: () => Promise<T>): Promise<T>;
  savePreferences(
    update: Partial<WorkbenchModel["preferences"]>,
    catalog: CatalogSnapshot,
  ): Promise<void>;
  updatePinned(transform: (pins: string[]) => string[], catalog: CatalogSnapshot): Promise<void>;
  saveMemory(input: Parameters<WorkbenchModel["saveMemory"]>[0]): Promise<void>;
  removeMemory(id: string): Promise<void>;
  setAI(next: PersonalAIState): void;
}

const POLL_INTERVAL_MS = 3000;
const storesByClient = new WeakMap<object, Map<string, WorkbenchHostStore>>();

function createHostStore(client: PluginClientContext): WorkbenchHostStore {
  let snapshot: StoreSnapshot = {
    state: defaultWorkbenchState(),
    ai: { root: "", initialized: false, skills: [] },
    plans: [],
    status: [],
    loading: true,
    error: "",
    optimisticPins: null,
  };
  let catalogRef: CatalogSnapshot | null = null;
  let mutating = false;
  let mutationQueue: Promise<void> = Promise.resolve();
  let pinOps: PinEntry[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let subscribers = 0;
  let epoch = 0;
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
    if (pinOps.length) {
      snapshot = { ...snapshot, optimisticPins: projectPins() };
    }
    for (const listener of listeners) listener();
  };

  async function refresh(includeSearchStatus = true) {
    const token = epoch;
    const basePromises = [
      client.rpc(readWorkbenchState, {}),
      client.rpc(readPersonalAI, {}),
      client.rpc(listCreationPlans, {}),
    ] as const;
    const [next, personal, operations, indexing] = includeSearchStatus
      ? await Promise.all([...basePromises, client.rpc(readSearchStatus, {})])
      : [...(await Promise.all(basePromises)), undefined];
    if (subscribers === 0 || token !== epoch) return;
    const patch: Partial<StoreSnapshot> = {
      ai: personal,
      plans: operations,
      error: "",
    };
    if (indexing !== undefined) patch.status = indexing;
    if (!mutating && next.revision >= snapshot.state.revision) {
      patch.state = next;
      if (pinOps.length) {
        patch.optimisticPins = pinOps.reduce(
          (acc, entry) => entry.transform(acc),
          next.preferences.pinnedWorkspaces,
        );
      }
    }
    emit(patch);
  }

  function scheduleNext(token: number) {
    if (subscribers === 0 || token !== epoch) return;
    // 页面隐藏时不轮询，重新可见后立即刷新一次（Native 端没有 document，保持原有定时轮询）。
    const page = (
      globalThis as {
        document?: {
          visibilityState?: string;
          addEventListener?(type: string, listener: () => void): void;
          removeEventListener?(type: string, listener: () => void): void;
        };
      }
    ).document;
    if (page?.visibilityState === "hidden" && typeof page.addEventListener === "function") {
      const onVisible = () => {
        if (page.visibilityState === "hidden") return;
        page.removeEventListener?.("visibilitychange", onVisible);
        if (subscribers === 0 || token !== epoch) return;
        void poll(token);
      };
      page.addEventListener("visibilitychange", onVisible);
      return;
    }
    timer = setTimeout(() => {
      void poll(token);
    }, POLL_INTERVAL_MS);
  }

  async function poll(token: number, includeSearchStatus = false) {
    try {
      await refresh(includeSearchStatus);
    } catch (cause) {
      if (subscribers > 0 && token === epoch) emit({ error: String(cause) });
    } finally {
      if (subscribers > 0 && token === epoch) {
        if (snapshot.loading) emit({ loading: false });
        scheduleNext(token);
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
    acquire() {
      subscribers += 1;
      if (subscribers === 1) {
        const token = ++epoch;
        // 首次挂载加载包含搜索状态，后续 3s 定时轮询不再拉取无 UI 消费的 readSearchStatus。
        void poll(token, true);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        subscribers = Math.max(0, subscribers - 1);
        if (subscribers === 0) {
          epoch += 1;
          clearTimeout(timer);
          timer = undefined;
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
    updatePinned(transform, catalog) {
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
              pinnedWorkspaces: transform(snapshot.state.preferences.pinnedWorkspaces),
            },
          });
          acceptState(next);
        };
        try {
          try {
            await save();
          } catch {
            if (subscribers === 0 || token !== epoch) return;
            // 其他设备或其他操作已更新配置：读取最新状态后基于它重试一次。
            const latest = await client.rpc(readWorkbenchState, {});
            if (subscribers === 0 || token !== epoch) return;
            if (latest.revision >= snapshot.state.revision) acceptState(latest);
            await save();
          }
        } finally {
          // 按对象引用移除，防止卸载早退路径发生双重弹出。
          removePinEntry(entry);
          emit({ optimisticPins: pinOps.length ? projectPins() : null });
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
): WorkbenchModel {
  const store = getHostStore(client, props.host.id);
  const storeSnapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  store.setCatalog(catalog);

  useEffect(() => {
    return store.acquire();
  }, [store]);

  const { state, ai, plans, status, loading, error, optimisticPins } = storeSnapshot;
  const hosts = catalog.hosts.map((host) => ({
    id: host.serverId,
    name: host.label,
    status: host.status,
    error: catalog.errors[host.serverId],
  }));
  const workspaces = Object.values(catalog.catalogs).flatMap((c) =>
    c.workspaces.map((w) => ({
      id: w.id,
      serverId: w.serverId,
      projectId: w.projectId,
      name: w.name,
      path: w.cwd,
    })),
  );
  const sessions = Object.entries(catalog.catalogs)
    .flatMap(([serverId, c]) =>
      (c.sessions ?? []).map((s) => ({ ...s, serverId, title: s.title ?? "未命名会话" })),
    )
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const preferences = nativeProjectPreferences(catalog, {
    ...state.preferences,
    pinnedWorkspaces: optimisticPins ?? state.preferences.pinnedWorkspaces,
  });
  const projects = nativeWorkbenchProjects(catalog, ai).map((project) => ({
    ...project,
    tags: Object.entries(preferences.scenarioProjects ?? {})
      .filter(([, ids]) => ids.includes(project.id))
      .map(([id]) => id),
  }));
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
    indexStatus: status.length
      ? `${status.filter((s) => s.status === "ready").length} 个会话已索引；${status.filter((s) => s.status === "indexing" || s.status === "queued").length} 个处理中${status.some((s) => s.status === "failed") ? "；存在失败任务，可重试" : ""}`
      : "尚未索引历史正文",
    async refresh() {
      await Promise.all([store.refresh(true), refreshCatalog()]);
    },
    savePreferences(update) {
      return store.savePreferences(update, catalogRef.current);
    },
    updatePinned(transform) {
      return store.updatePinned(transform, catalogRef.current);
    },
    async search(query, scope) {
      const needle = query.trim().toLocaleLowerCase();
      if (!needle) return { results: [] };
      const results: WorkbenchSearchResult[] = [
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
      if (scope === "all" || scope === "session") {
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
        } catch {
          coverage += "；正文搜索暂不可用；目录结果来自已读取数据";
        }
      }
      return { results: results.slice(0, 100), coverage };
    },
    async indexSession(session) {
      await client.rpc(indexWorkbenchSession, { ...session, agentId: session.id });
      await store.refresh(true);
    },
    async cancelIndex() {
      for (const item of status.filter((s) => s.status === "queued" || s.status === "indexing"))
        await client.rpc(cancelWorkbenchIndex, item);
      await store.refresh(true);
    },
    async clearSearchIndex() {
      for (const item of status) await client.rpc(clearWorkbenchIndex, item);
      await store.refresh(true);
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
      await Promise.all([store.refresh(false), refreshCatalog()]);
    },
    async cancelPlan(id, revision) {
      await client.rpc(cancelCreationPlan, { id, revision });
      await store.refresh(false);
    },
    async editPlan(plan, update) {
      const previous = plans.find((p) => p.id === plan.id);
      if (!previous) throw new Error("计划已变化，请刷新。");
      const nextWorkspaceId =
        "workspaceId" in update ? update.workspaceId : previous.payload.workspaceId;
      await client.rpc(editCreationPlan, {
        id: plan.id,
        revision: plan.revision,
        payload: {
          ...previous.payload,
          name: update.title,
          serverId: update.serverId,
          workspaceId: nextWorkspaceId,
          ...(previous.payload.kind !== "session" && update.path ? { path: update.path } : {}),
        },
      });
      await store.refresh(false);
    },
  };
}
