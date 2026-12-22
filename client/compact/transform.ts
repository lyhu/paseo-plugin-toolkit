import type { DisplayMode } from "../../shared/compact/settings";
import {
  createTurnActivityStore,
  defaultTurnActivityStore,
  type TurnActivityStore,
  type TurnActivityStoreOptions,
  type TurnBoundaryItem,
} from "./group-store";

export { createTurnActivityStore, defaultTurnActivityStore };
export type { TurnActivityStore, TurnActivityStoreOptions, TurnBoundaryItem };

export function setDisplayMode(mode: DisplayMode): void {
  defaultTurnActivityStore.setDisplayMode(mode);
}

export function getDisplayMode(): DisplayMode {
  return defaultTurnActivityStore.getDisplayMode();
}

export function recordTurnBoundary(boundaryItem?: TurnBoundaryItem, agentId?: string): void {
  defaultTurnActivityStore.recordTurnBoundary(boundaryItem, agentId);
}

export function markCurrentTurnFinished(timestamp?: number, agentId?: string): void {
  defaultTurnActivityStore.markCurrentTurnFinished(timestamp, agentId);
}

export function getCurrentTurnIndex(agentId?: string): number {
  return defaultTurnActivityStore.getCurrentTurnIndex(agentId);
}

export function getCurrentTurnKey(agentId?: string): string {
  return defaultTurnActivityStore.getCurrentTurnKey(agentId);
}

export function resetTurnIndex(agentId?: string): void {
  defaultTurnActivityStore.resetTurnIndex(agentId);
}

export const transformReasoning = defaultTurnActivityStore.transformReasoning;
export const transformToolCall = defaultTurnActivityStore.transformToolCall;
