import { useSyncExternalStore } from "react";
import type { PluginClientContext, PluginComposer } from "@getpaseo/plugin/client";
import type { EnhanceScope } from "./session";

export interface ComposerOwner extends EnhanceScope {
  agentId: string;
}

type AgentIdentity = { id: string; workspaceId?: string | null };

/**
 * `addComposerItem` 是全局注册：item 只能拿到 composer，拿不到 agent id。
 * 公开 selector 返回的正是 `useComposer()` 给 item 的同一个 composer 对象，
 * 所以对象同一性是回到 agent 及其工作区覆盖的唯一受支持路径。
 * 草稿与新建工作区 composer 没有 selector，刻意不归属任何 agent。
 */
export interface ComposerOwnerLookup {
  subscribe(listener: () => void): () => void;
  getVersion(): number;
  register(agent: AgentIdentity): void;
  unregister(agentId: string): void;
  /** 这个 composer 属于哪个 Agent：按对象同一性比对选择器返回值。 */
  ownerOf(composer: PluginComposer): ComposerOwner | undefined;
  dispose(): void;
}

export function createComposerOwnerLookup(
  source: Pick<PluginClientContext, "composers">,
): ComposerOwnerLookup {
  const agents = new Map<string, string | undefined>();
  const listeners = new Set<() => void>();
  let version = 0;
  let lastComposer: PluginComposer | undefined;
  let lastOwner: ComposerOwner | undefined;

  const bump = () => {
    version++;
    // agent 或 workspace 变了，上一份缓存不能再用。
    lastComposer = undefined;
    lastOwner = undefined;
    for (const listener of listeners) listener();
  };

  const lookup: ComposerOwnerLookup = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getVersion: () => version,
    register(agent) {
      const workspaceId = agent.workspaceId ?? undefined;
      if (agents.has(agent.id) && agents.get(agent.id) === workspaceId) return;
      agents.set(agent.id, workspaceId);
      bump();
    },
    unregister(agentId) {
      if (!agents.delete(agentId)) return;
      bump();
    },
    ownerOf(composer) {
      if (composer === lastComposer) return lastOwner;
      lastComposer = composer;
      lastOwner = undefined;
      if (composer.context !== "agent") return undefined;
      for (const [agentId, workspaceId] of agents) {
        if (source.composers({ agentId })[0] === composer) {
          lastOwner = { agentId, workspaceId };
          break;
        }
      }
      return lastOwner;
    },
    dispose() {
      agents.clear();
      listeners.clear();
      lastComposer = undefined;
      lastOwner = undefined;
      version++;
    },
  };
  return lookup;
}

/** 订阅 lookup 版本并解析 composer 归属；读取协议只在这里，不散进组件。 */
export function useComposerOwner(
  lookup: ComposerOwnerLookup,
  composer: PluginComposer,
): ComposerOwner | undefined {
  useSyncExternalStore(lookup.subscribe, lookup.getVersion, lookup.getVersion);
  return lookup.ownerOf(composer);
}
