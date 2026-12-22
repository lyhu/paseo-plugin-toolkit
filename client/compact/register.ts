import type { PluginClientContext } from "@getpaseo/plugin/client";

import { ColorfulReasoning, ColorfulToolCall } from "./activity";
import { normalizeTimestamp } from "./group-store";
import {
  markCurrentTurnFinished,
  recordTurnBoundary,
  resetTurnIndex,
  setDisplayMode,
  transformReasoning,
  transformToolCall,
} from "./transform";
import { setupNaturalImageSizing } from "./image-sizer";
import type { DisplayMode } from "../../shared/compact/settings";
import {
  REASONING_RENDERER_KIND,
  TOOL_CALL_RENDERER_KIND,
  REASONING_RENDERER_VERSION,
  TOOL_CALL_RENDERER_VERSION,
  reasoningItemDataSchema,
  toolCallItemDataSchema,
} from "../../shared/compact/timeline";

function readBoundaryAgentId(context: unknown): string | undefined {
  if (!context || typeof context !== "object") return undefined;
  const direct = Reflect.get(context, "agentId");
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const item = Reflect.get(context, "item");
  if (item && typeof item === "object") {
    const nested = Reflect.get(item, "agentId");
    if (typeof nested === "string" && nested.trim()) return nested.trim();
  }
  return undefined;
}

function readBoundaryTimestamp(item: unknown): number | undefined {
  if (!item || typeof item !== "object") return undefined;
  const candidate = item as { timestamp?: unknown; createdAt?: unknown };
  const rawTs = candidate.timestamp ?? candidate.createdAt;
  if (rawTs === undefined || rawTs === null) return undefined;
  const normalized = normalizeTimestamp(rawTs, Number.NaN);
  return Number.isFinite(normalized) ? normalized : undefined;
}

export function createCompactActivity(client: PluginClientContext) {
  let mode: DisplayMode | undefined;
  let removers: Array<() => unknown> = [];
  let pendingDispose: Promise<void> | null = null;

  function runRemovers(list: Array<() => unknown>, startIndex = 0): Promise<void> | null {
    for (let i = startIndex; i < list.length; i++) {
      try {
        const result = list[i]!();
        if (result && typeof (result as PromiseLike<unknown>).then === "function") {
          return Promise.resolve(result).then(
            () => runRemovers(list, i + 1) ?? undefined,
            () => runRemovers(list, i + 1) ?? undefined,
          );
        }
      } catch {
        // 单个 remover 失败不应阻断其余资源释放。
      }
    }
    return null;
  }

  function dispose(): Promise<void> {
    if (!mode && removers.length === 0) {
      return pendingDispose ?? Promise.resolve();
    }
    const toRemove = removers;
    removers = [];
    mode = undefined;
    resetTurnIndex();
    if (!pendingDispose) {
      const maybeAsync = runRemovers(toRemove);
      if (!maybeAsync) return Promise.resolve();
      const task = maybeAsync.finally(() => {
        if (pendingDispose === task) pendingDispose = null;
      });
      pendingDispose = task;
      return task;
    }
    const task = pendingDispose
      .then(() => runRemovers(toRemove) ?? undefined)
      .finally(() => {
        if (pendingDispose === task) pendingDispose = null;
      });
    pendingDispose = task;
    return task;
  }

  function apply(next: DisplayMode | undefined) {
    if (mode === next) return;
    void dispose();
    if (!next) return;
    mode = next;
    setDisplayMode(next);
    removers.push(setupNaturalImageSizing());

    removers.push(
      client.addTimelineTransformer({
        id: "boundary-user",
        query: { itemType: "user_message" },
        transform: (context) => {
          const agentId = readBoundaryAgentId(context);
          markCurrentTurnFinished(readBoundaryTimestamp(context.item), agentId);
          recordTurnBoundary(context.item, agentId);
          return undefined;
        },
      }),
    );
    removers.push(
      client.addTimelineTransformer({
        id: "boundary-assistant",
        query: { itemType: "assistant_message" },
        transform: (context) => {
          const agentId = readBoundaryAgentId(context);
          markCurrentTurnFinished(readBoundaryTimestamp(context.item), agentId);
          recordTurnBoundary(context.item, agentId);
          return undefined;
        },
      }),
    );
    removers.push(
      client.addTimelineTransformer({
        id: "reasoning",
        query: { itemType: "reasoning" },
        transform: transformReasoning,
      }),
    );
    removers.push(
      client.addTimelineTransformer({
        id: "tool-calls",
        query: { itemType: "tool_call" },
        transform: transformToolCall,
      }),
    );
    removers.push(
      client.addTimelineRenderer({
        kind: REASONING_RENDERER_KIND,
        version: REASONING_RENDERER_VERSION,
        schema: reasoningItemDataSchema,
        Component: ColorfulReasoning,
      }),
    );
    removers.push(
      client.addTimelineRenderer({
        kind: TOOL_CALL_RENDERER_KIND,
        version: TOOL_CALL_RENDERER_VERSION,
        schema: toolCallItemDataSchema,
        Component: ColorfulToolCall,
      }),
    );
  }

  return { apply, dispose };
}
