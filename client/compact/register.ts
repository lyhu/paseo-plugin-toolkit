import type { PluginClientContext } from "@getpaseo/plugin/client";

import { ColorfulReasoning, ColorfulToolCall } from "./activity";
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

export function createCompactActivity(client: PluginClientContext) {
  let mode: DisplayMode | undefined;
  let removers: Array<() => unknown> = [];
  function dispose() {
    if (!mode) return;
    for (const remove of removers) void remove();
    removers = [];
    resetTurnIndex();
    mode = undefined;
  }
  function apply(next: DisplayMode | undefined) {
    if (mode === next) return;
    dispose();
    if (!next) return;
    mode = next;
    setDisplayMode(next);
    removers.push(setupNaturalImageSizing());

    removers.push(
      client.addTimelineTransformer({
        id: "boundary-user",
        query: { itemType: "user_message" },
        transform: ({ item }) => {
          const ts =
            (item as { timestamp?: number | Date; createdAt?: number | Date }).timestamp ??
            (item as { timestamp?: number | Date; createdAt?: number | Date }).createdAt;
          const numTs = typeof ts === "number" ? ts : ts instanceof Date ? ts.getTime() : undefined;
          markCurrentTurnFinished(numTs);
          recordTurnBoundary(item);
          return undefined;
        },
      }),
    );
    removers.push(
      client.addTimelineTransformer({
        id: "boundary-assistant",
        query: { itemType: "assistant_message" },
        transform: ({ item }) => {
          const ts =
            (item as { timestamp?: number | Date; createdAt?: number | Date }).timestamp ??
            (item as { timestamp?: number | Date; createdAt?: number | Date }).createdAt;
          const numTs = typeof ts === "number" ? ts : ts instanceof Date ? ts.getTime() : undefined;
          markCurrentTurnFinished(numTs);
          recordTurnBoundary(item);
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
