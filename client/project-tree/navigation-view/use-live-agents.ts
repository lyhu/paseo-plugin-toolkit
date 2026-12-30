import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getPaseoClient } from "@getpaseo/plugin/client";
import type { CatalogSnapshot } from "../../workbench/catalog";
import type { WorkbenchProject } from "../../workbench/types";
import { createLiveAgentTracker, type LiveAgent, workspaceKey } from "../../ui/sidebar/agent-state";
import { observeAgents } from "../../platform/paseo/agent-directory";

/**
 * 订阅在线 Host 的 Live Agent 目录，并输出排除系统项目后的可见工作区与会话集合。
 * 同一微任务批次内的变更会合并为一次状态刷新，避免初次分页加载时连环重渲染。
 */
export function useLiveAgents(snapshot: CatalogSnapshot, projects: readonly WorkbenchProject[]) {
  const [agentVersion, setAgentVersion] = useState(0);
  const [readyHosts, setReadyHosts] = useState<Set<string>>(new Set());
  const trackerRef = useRef(createLiveAgentTracker());

  // 可见工作区集合（排除系统项目），目录和会话可能以任意顺序到达，在展示时取交集。
  const visibleWorkspaces = useMemo(() => {
    const systemIds = new Set(projects.filter((p) => p.system).map((p) => p.id));
    const set = new Set<string>();
    for (const catalog of Object.values(snapshot.catalogs)) {
      for (const ws of catalog.workspaces) {
        if (systemIds.has(JSON.stringify([ws.serverId, ws.projectId]))) continue;
        set.add(workspaceKey(ws.serverId, ws.id));
      }
    }
    return set;
  }, [snapshot.catalogs, projects]);

  const visibleAgents = useMemo(() => {
    const result = new Map<string, LiveAgent>();
    for (const [key, agent] of trackerRef.current.agents) {
      if (visibleWorkspaces.has(workspaceKey(agent.hostId, agent.workspaceId)))
        result.set(key, agent);
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleWorkspaces, agentVersion]);

  const onlineHostIds = useMemo(
    () => snapshot.hosts.filter((h) => h.status === "online").map((h) => h.serverId),
    [snapshot.hosts],
  );
  const onlineHostKey = JSON.stringify(onlineHostIds);

  // 仅增删发生连接变化的 Host，避免其他 Host 的分页和订阅被重启。
  const subscriptions = useRef(new Map<string, () => void>());
  const agentFlushScheduledRef = useRef(false);
  const agentUnmountedRef = useRef(false);
  const bumpAgentVersion = useCallback(() => {
    // 同一微任务批次内（如初次分页加载或断线重连批量 upsert）合并为一次状态刷新，消除连环全树重渲染。
    if (agentFlushScheduledRef.current || agentUnmountedRef.current) return;
    agentFlushScheduledRef.current = true;
    queueMicrotask(() => {
      agentFlushScheduledRef.current = false;
      if (!agentUnmountedRef.current) setAgentVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    agentUnmountedRef.current = false;
    return () => {
      agentUnmountedRef.current = true;
      agentFlushScheduledRef.current = false;
      for (const stop of subscriptions.current.values()) stop();
      subscriptions.current.clear();
    };
  }, []);

  useEffect(() => {
    const onlineSet = new Set(onlineHostIds);
    for (const [id, stop] of subscriptions.current) {
      if (onlineSet.has(id)) continue;
      stop();
      subscriptions.current.delete(id);
      trackerRef.current.clearHost(id);
      bumpAgentVersion();
      setReadyHosts((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    for (const hostId of onlineHostIds) {
      if (subscriptions.current.has(hostId)) continue;
      let api: ReturnType<typeof getPaseoClient> | null = null;
      try {
        api = getPaseoClient(hostId);
      } catch {
        continue;
      }
      if (!api?.agents?.list) continue;
      const stop = observeAgents(api, {
        reset() {
          trackerRef.current.clearHost(hostId);
          bumpAgentVersion();
        },
        upsert(agent) {
          // 忽略隐藏会话（后台/内部/归档）与展示字段未变的无谓推送，避免触发全树重渲染。
          if (trackerRef.current.upsert(hostId, agent)) bumpAgentVersion();
        },
        remove(id) {
          trackerRef.current.remove(hostId, id);
          bumpAgentVersion();
        },
        phase(value) {
          setReadyHosts((prev) => {
            const next = new Set(prev);
            if (value === "ready") next.add(hostId);
            else next.delete(hostId);
            return next;
          });
        },
      });
      subscriptions.current.set(hostId, stop);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlineHostKey, bumpAgentVersion]);

  return {
    trackerRef,
    visibleWorkspaces,
    visibleAgents,
    onlineHostIds,
    onlineHostKey,
    readyHosts,
  };
}
