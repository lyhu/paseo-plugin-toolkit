import { type PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { type CatalogSnapshot } from "./catalog";
import { hideProjectPreferenceUpdate } from "./groups";
import { nativeWorkbenchProjects, nativeProjectPreferences } from "./native-projects";
import {
  defaultWorkbenchState,
  readWorkbenchState,
  saveWorkbenchPreferences,
  type WorkbenchState,
} from "../../shared/workbench/state";
import {
  readSearchStatus,
  searchWorkbenchHistory,
  indexWorkbenchSession,
  cancelWorkbenchIndex,
  clearWorkbenchIndex,
} from "../../shared/workbench/search";
import { scheduleVisiblePoll } from "../platform/web/visibility";
import type { WorkbenchModel, WorkbenchSearchResult } from "./types";

interface StoreSnapshot {
  state: WorkbenchState;
  loading: boolean;
  error: string;
  optimisticPins: string[] | null;
}

interface PinEntry {
  transform: (pins: string[]) => string[];
}

export type WorkbenchAcquireMode = "sidebar" | "full";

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
    loading: true,
    error: "",
    optimisticPins: null,
  };
  let catalogRef: CatalogSnapshot | null = null;
  let mutating = false;
  let mutationQueue: Promise<void> = Promise.resolve();
  const pinOps: PinEntry[] = [];
  let cancelPoll: (() => void) | undefined;
  let subscribers = 0;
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

  async function fetchState() {
    const token = epoch;
    const next = await client.rpc(readWorkbenchState, {});
    if (subscribers === 0 || token !== epoch) return;
    const patch: Partial<StoreSnapshot> = {};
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
    return fetchState();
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

  async function poll(token: number) {
    const activePollId = ++pollId;
    cancelPoll?.();
    cancelPoll = undefined;
    try {
      await fetchState();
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
    acquire(_mode: WorkbenchAcquireMode = "full") {
      subscribers += 1;
      if (subscribers === 1) {
        const token = ++epoch;
        // 首次挂载只拉取工作台偏好；历史正文状态仅在打开检索时读取。
        void poll(token);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        subscribers = Math.max(0, subscribers - 1);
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

  // 在 effect 中同步外部 store 引用，避免 render 阶段产生副作用导致并发渲染撕裂。
  useEffect(() => {
    store.setCatalog(catalog);
  }, [store, catalog]);

  useEffect(() => {
    return store.acquire(mode);
  }, [store, mode]);

  const { state, loading, error, optimisticPins } = storeSnapshot;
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
      nativeWorkbenchProjects(catalog).map((project) => ({
        ...project,
        tags: Object.entries(preferences.scenarioProjects ?? {})
          .filter(([, ids]) => ids.includes(project.id))
          .map(([id]) => id),
      })),
    [catalog, preferences.scenarioProjects],
  );
  return {
    hosts,
    projects,
    nativeProjects: projects,
    workspaces,
    sessions,
    preferences,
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
  };
}
