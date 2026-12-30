import type { PluginClientContext } from "@getpaseo/plugin/client";

import { ColorfulReasoning, ColorfulToolCall } from "./activity";
import {
  markCurrentTurnFinished,
  normalizeTimestamp,
  recordTurnBoundary,
  resetTurnIndex,
  setDisplayMode,
  transformReasoning,
  transformToolCall,
} from "./group-store";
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
  let desiredMode: DisplayMode | undefined;
  let removers: Array<() => unknown> = [];
  let pendingDispose: Promise<void> | null = null;
  let generation = 0;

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
    generation += 1;
    desiredMode = undefined;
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

  function mount(next: DisplayMode) {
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

  function apply(next: DisplayMode | undefined) {
    if (desiredMode === next && mode === next && !pendingDispose) return;
    const prevDispose = dispose();
    desiredMode = next;
    const ticket = generation;
    if (!next) return;
    // 无异步卸载在途时走同步挂载；若前一次卸载包含异步 remover，则等待其彻底完成后再挂载，防止新旧 renderer 交错。
    if (!pendingDispose) {
      mount(next);
      return;
    }
    void prevDispose.then(() => {
      if (generation !== ticket || desiredMode !== next) return;
      mount(next);
    });
  }

  return { apply, dispose };
}
