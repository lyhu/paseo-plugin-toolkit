import { getPaseoClient, usePaseo, useHosts, useRpc } from "@getpaseo/plugin/client";
import type { PaseoApi } from "../platform/paseo/types";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";
import { BOT_LABEL } from "../../shared/bots/bot";
import type { StoredBotChatMeta } from "../../shared/bots/chat-records";
import { paseoToolsState, type PaseoToolsConfig } from "../../shared/bots/paseo-tools";
import { providerEntries } from "../../shared/bots/providers";
import { botChatRecordsRpc } from "../../shared/bots/rpc/chat-records";
import { listAllBotChats, listBotChats, type BotChat, type SessionChat } from "./chat-directory";
import { observeChatActivity } from "./chat-activity";
import { botIdOfAgent, startChatSubscription } from "./chat-subscription";
import { dropAgentTimelines } from "./chat/timeline-cache";

export interface LocalHost {
  id: string;
  label: string;
}

export interface BotHost {
  api: PaseoApi | null;
  /** Stable key for queries; the local host uses its own id. */
  key: string;
  label: string;
  isLocal: boolean;
  online: boolean;
}

type HostSummaries = ReturnType<typeof useHosts>;

function resolveHost(
  hostId: string | null,
  local: LocalHost,
  localApi: PaseoApi,
  hosts: HostSummaries,
): BotHost {
  if (!hostId || hostId === local.id) {
    return { api: localApi, key: local.id, label: local.label, isLocal: true, online: true };
  }
  const summary = hosts.find((host) => host.serverId === hostId);
  const label = summary?.label ?? "Unknown host";
  if (summary?.status !== "online")
    return { api: null, key: hostId, label, isLocal: false, online: false };
  try {
    return { api: getPaseoClient(hostId), key: hostId, label, isLocal: false, online: true };
  } catch {
    return { api: null, key: hostId, label, isLocal: false, online: false };
  }
}

/** Resolves the host a bot runs on. `hostId === null` is the host that stores the bots. */
export function useBotHost(hostId: string | null, local: LocalHost): BotHost {
  const localApi = usePaseo();
  const hosts = useHosts();
  const summary = hostId ? hosts.find((host) => host.serverId === hostId) : undefined;
  const status = summary?.status;
  return useMemo(
    () => resolveHost(hostId, local, localApi, hosts),
    // Only the fields that change the result.
    [hostId, local.id, local.label, localApi, summary?.label, status],
  );
}

/** The same resolution outside render, e.g. for menu actions. */
export function useHostResolver(local: LocalHost): (hostId: string | null) => BotHost {
  const localApi = usePaseo();
  const hosts = useHosts();
  return (hostId) => resolveHost(hostId, local, localApi, hosts);
}

export function useProviders(host: BotHost) {
  return useQuery({
    queryKey: ["paseo-bots", "providers", host.key],
    enabled: !!host.api,
    staleTime: 60_000,
    queryFn: async () => {
      const snapshot = await host.api!.providers.snapshot();
      return providerEntries(snapshot).filter((entry) => entry.enabled);
    },
  });
}

export function useAgentProfiles(host: BotHost) {
  return useQuery({
    queryKey: ["paseo-bots", "profiles", host.key],
    enabled: !!host.api,
    staleTime: 60_000,
    queryFn: async () => (await host.api!.config.get()).config.agentProfiles ?? [],
  });
}

export function useHostWorkspaces(host: BotHost) {
  return useQuery({
    queryKey: ["paseo-bots", "workspaces", host.key],
    enabled: !!host.api,
    staleTime: 30_000,
    queryFn: async () => {
      const result = await host.api!.workspaces.list();
      return result.entries.map((workspace) => ({
        id: workspace.id,
        label:
          workspace.title ||
          (workspace.projectDisplayName
            ? `${workspace.projectDisplayName} · ${workspace.name}`
            : workspace.name),
        directory: workspace.workspaceDirectory ?? workspace.projectRootPath ?? "",
      }));
    },
  });
}

const reconcileRefresh = new Map<string, ReturnType<typeof setTimeout>>();

/** 停用或卸载 Bots 时清理尚未触发的对账刷新定时器。 */
export function clearReconcileRefresh(): void {
  for (const timer of reconcileRefresh.values()) clearTimeout(timer);
  reconcileRefresh.clear();
}

/**
 * 读取本机会话账本（仅本机 Host 可用；失败时降级为空，不影响 Paseo 列表）。
 * 服务端对账尚未完成时，稍后再刷新一次会话目录以显示补齐结果。
 */
export function useStoredChatLister(): (botId: string) => Promise<StoredBotChatMeta[]> {
  const list = useRpc(botChatRecordsRpc);
  const queryClient = useQueryClient();
  return useCallback(
    async (botId: string) => {
      try {
        const result = await list({ botId });
        if (result.reconciling && !reconcileRefresh.has(botId)) {
          reconcileRefresh.set(
            botId,
            setTimeout(() => {
              reconcileRefresh.delete(botId);
              void queryClient.invalidateQueries({
                predicate: (query) =>
                  query.queryKey[0] === "paseo-bots" &&
                  query.queryKey[1] === "chats" &&
                  query.queryKey[3] === botId &&
                  query.queryKey[4] === "all",
              });
            }, 4_000),
          );
        }
        return result.chats;
      } catch {
        return [];
      }
    },
    [list, queryClient],
  );
}

export function botChatQuery(host: BotHost, botId: string) {
  return queryOptions({
    queryKey: ["paseo-bots", "chats", host.key, botId],
    enabled: !!host.api,
    // The local host pushes agent updates (useChatInvalidation); other hosts are polled.
    refetchInterval: host.isLocal ? false : 15_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }): Promise<BotChat[]> =>
      listBotChats(host.api!, botId, signal, host.key),
  });
}

/**
 * 机器人的全部会话（含已归档），供对话页右侧「会话列表」使用。
 * 键挂在 `chats` 之下，归档、新建与 Agent 推送刷新机器人会话目录时一并刷新。
 * 本机 Host 还会补入会话账本里、Paseo 列表已不再返回的会话。
 */
export function botSessionListQuery(
  host: BotHost,
  botId: string,
  readStored?: (botId: string) => Promise<StoredBotChatMeta[]>,
) {
  return queryOptions({
    queryKey: ["paseo-bots", "chats", host.key, botId, "all"],
    enabled: !!host.api,
    refetchInterval: host.isLocal ? false : 15_000,
    refetchIntervalInBackground: false,
    queryFn: async ({ signal }): Promise<SessionChat[]> => {
      const stored = host.isLocal && readStored ? await readStored(botId) : [];
      return listAllBotChats(host.api!, botId, signal, stored);
    },
  });
}

export function useBotChats(host: BotHost, botId: string) {
  return useQuery(botChatQuery(host, botId));
}

/** Refetches chat lists shortly after any agent update, so chats routines start show up too. */
export function useChatInvalidation(local: LocalHost) {
  const paseo = usePaseo();
  const queryClient = useQueryClient();
  const localId = local.id;
  useEffect(
    () =>
      startChatSubscription({
        localHost: localId,
        register: () =>
          paseo.agents.list({
            filter: { includeBackground: true },
            page: { limit: 1 },
            subscribe: {},
          }),
        subscribe: (handler) =>
          paseo.agents.subscribe((update) => {
            if (update.kind === "upsert") {
              observeChatActivity(paseo.agents.ref(update.agent).address.serverId, update.agent);
              handler({
                kind: "upsert",
                agentId: update.agent.id,
                hostKey: localId,
                botId: botIdOfAgent(update.agent, BOT_LABEL),
              });
              return;
            }
            // A removed agent's chat is gone; its warm snapshot would only show a
            // transcript that can no longer be loaded.
            dropAgentTimelines(update.agentId);
            handler({ kind: "remove", agentId: update.agentId });
          }),
        refreshAll: () => void queryClient.invalidateQueries({ queryKey: ["paseo-bots", "chats"] }),
        refresh: (hostKey, botId) =>
          void queryClient.invalidateQueries({
            queryKey: botId
              ? ["paseo-bots", "chats", hostKey, botId]
              : ["paseo-bots", "chats", hostKey],
          }),
      }),
    [paseo, queryClient, localId],
  );
}

/** The host's Paseo-tools settings for a provider, and a way to turn them on. */
export function usePaseoTools(host: BotHost, provider: string) {
  const queryClient = useQueryClient();
  const key = ["paseo-bots", "paseo-tools", host.key];
  const config = useQuery({
    queryKey: key,
    enabled: !!host.api,
    staleTime: 30_000,
    queryFn: async () => (await host.api!.config.get()).config as PaseoToolsConfig,
  });
  const state = config.data ? paseoToolsState(config.data, provider) : null;
  const turnOn = async () => {
    if (!host.api || !state || state.on) return;
    await host.api.config.patch(
      state.reason === "provider"
        ? { providers: { [provider]: { paseoTools: { enabled: true } } } }
        : { mcp: { injectIntoAgents: true } },
    );
    await queryClient.invalidateQueries({ queryKey: key });
  };
  return { state, loading: config.isLoading, turnOn };
}
