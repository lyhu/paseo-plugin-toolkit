import type { PluginTimelineTransformerContribution } from "@getpaseo/plugin/client";
import type { DisplayMode } from "../../shared/compact/settings";
import {
  createReasoningData,
  createToolCallData,
  REASONING_RENDERER_KIND,
  REASONING_RENDERER_VERSION,
  TOOL_CALL_RENDERER_KIND,
  TOOL_CALL_RENDERER_VERSION,
  type ReasoningItemData,
  type ToolCallItemData,
} from "../../shared/compact/timeline";

type ReasoningTransformer = PluginTimelineTransformerContribution<"reasoning">["transform"];
type ToolCallTransformer = PluginTimelineTransformerContribution<"tool_call">["transform"];
type TransformReasoningInput = Parameters<ReasoningTransformer>[0];
type TransformToolCallInput = Parameters<ToolCallTransformer>[0];

export interface GroupItemData {
  id: string;
  type: "reasoning" | "tool_call";
  timestamp: number;
  reasoningData?: ReasoningItemData;
  toolCallData?: ToolCallItemData;
}

export interface TurnGroup {
  turnIndex: number;
  agentId?: string;
  leaderId: string;
  items: GroupItemData[];
  hasReasoning: boolean;
  commandCount: number;
  editCount: number;
  readCount: number;
  searchCount: number;
  otherToolCount: number;
  isRunning: boolean;
  isFinished?: boolean;
  hasError: boolean;
  startedAt: number;
  completedAt?: number;
}

export interface TurnBoundaryItem {
  id?: string;
  messageId?: string;
  clientMessageId?: string;
  text?: string;
}

interface TurnLeader {
  id: string;
  type: "reasoning" | "tool_call";
}

interface AgentTurnState {
  turnIndex: number;
  turnKey: string;
  reasoningCounter: number;
  activeReasoningId: string | null;
}

export interface TurnActivityStoreOptions {
  maxGroups?: number;
}

export interface TurnActivityStore {
  setDisplayMode(mode: DisplayMode): void;
  getDisplayMode(): DisplayMode;
  recordTurnBoundary(boundaryItem?: TurnBoundaryItem, agentId?: string): string;
  markCurrentTurnFinished(timestamp?: number, agentId?: string): void;
  getCurrentTurnIndex(agentId?: string): number;
  getCurrentTurnKey(agentId?: string): string;
  resetTurnIndex(agentId?: string): void;
  transformReasoning: ReasoningTransformer;
  transformToolCall: ToolCallTransformer;
  subscribeGroup(key: string, listener: () => void): () => void;
  markTurnFinished(key: string, timestamp?: number): void;
  registerGroupItem(
    turnKeyOrAgent: string,
    turnIndexOrItem: number | GroupItemData,
    maybeItem?: GroupItemData,
  ): { isLeader: boolean; groupKey: string };
  clearGroups(): void;
  getTurnGroup(key: string): TurnGroup | undefined;
}

const DEFAULT_AGENT_BUCKET = "__default__";
const DEFAULT_MAX_GROUPS = 200;

function normalizeAgentBucket(agentId?: string): string {
  const trimmed = typeof agentId === "string" ? agentId.trim() : "";
  return trimmed ? trimmed : DEFAULT_AGENT_BUCKET;
}

function makeTurnKey(bucket: string, rawBoundaryId: string): string {
  return bucket === DEFAULT_AGENT_BUCKET ? rawBoundaryId : `${bucket}:${rawBoundaryId}`;
}

export function normalizeTimestamp(rawTs: unknown, fallback = Date.now()): number {
  const safeFallback = Number.isFinite(fallback) ? fallback : Date.now();
  if (typeof rawTs === "number") {
    return Number.isFinite(rawTs) ? rawTs : safeFallback;
  }
  if (rawTs instanceof Date) {
    const time = rawTs.getTime();
    return Number.isFinite(time) ? time : safeFallback;
  }
  if (typeof rawTs === "string") {
    const parsed = Date.parse(rawTs);
    return Number.isFinite(parsed) ? parsed : safeFallback;
  }
  return safeFallback;
}

function readItemTimestamp(item: unknown): number {
  if (!item || typeof item !== "object") return Date.now();
  const candidate = item as {
    timestamp?: unknown;
    createdAt?: unknown;
    metadata?: { timestamp?: unknown };
  };
  const rawTs = candidate.timestamp ?? candidate.createdAt ?? candidate.metadata?.timestamp;
  return normalizeTimestamp(rawTs);
}

function readContextAgentId(context: unknown): string | undefined {
  if (!context || typeof context !== "object") return undefined;
  const direct = Reflect.get(context, "agentId");
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const item = Reflect.get(context, "item");
  if (item && typeof item === "object") {
    const itemAgent = Reflect.get(item, "agentId");
    if (typeof itemAgent === "string" && itemAgent.trim()) return itemAgent.trim();
  }
  return undefined;
}

function readExplicitReasoningId(item: unknown): string | undefined {
  if (!item || typeof item !== "object") return undefined;
  for (const field of ["id", "itemId", "callId"]) {
    const value = Reflect.get(item, field);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  for (const field of ["seqStart", "seq"]) {
    const value = Reflect.get(item, field);
    if (typeof value === "number" && Number.isFinite(value)) return `reasoning_seq_${value}`;
  }
  return undefined;
}

function isSamePresentation(
  left: ToolCallItemData["presentation"] | undefined,
  right: ToolCallItemData["presentation"] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.category === right.category &&
    left.icon === right.icon &&
    left.label === right.label &&
    left.summary === right.summary &&
    left.filePath === right.filePath &&
    left.fileIcon === right.fileIcon &&
    left.language === right.language &&
    left.diffStats?.additions === right.diffStats?.additions &&
    left.diffStats?.deletions === right.diffStats?.deletions
  );
}

function isSameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (typeof left !== "object") return false;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

function isSameGroupItem(existing: GroupItemData, next: GroupItemData): boolean {
  if (existing.type !== next.type) return false;
  if (existing.type === "reasoning") {
    return (
      existing.reasoningData?.phase === next.reasoningData?.phase &&
      existing.reasoningData?.text === next.reasoningData?.text
    );
  }
  const leftTc = existing.toolCallData;
  const rightTc = next.toolCallData;
  if (leftTc === rightTc) return true;
  if (!leftTc || !rightTc) return false;
  return (
    leftTc.status === rightTc.status &&
    leftTc.errorText === rightTc.errorText &&
    isSamePresentation(leftTc.presentation, rightTc.presentation) &&
    isSameJsonValue(leftTc.detail, rightTc.detail)
  );
}

export function isFileEditAction(tc: ToolCallItemData): boolean {
  if (tc.detail && typeof tc.detail === "object") {
    const detailType = (tc.detail as { type?: string }).type;
    if (
      detailType === "edit" ||
      detailType === "write" ||
      detailType === "patch" ||
      detailType === "create"
    ) {
      return true;
    }
    if (detailType === "read") {
      return false;
    }
  }

  if (tc.presentation.diffStats) {
    return true;
  }

  const label = tc.presentation.label.toLowerCase();
  if (
    label.includes("write") ||
    label.includes("edit") ||
    label.includes("patch") ||
    label.includes("create")
  ) {
    return true;
  }

  const name = tc.name.toLowerCase();
  if (
    name.includes("write") ||
    name.includes("edit") ||
    name.includes("replace") ||
    name.includes("patch") ||
    name.includes("create")
  ) {
    return true;
  }

  return false;
}

export function getGroupKey(agentIdOrKey: string, turnIndex?: number): string {
  if (turnIndex !== undefined) {
    return `${agentIdOrKey}:${turnIndex}`;
  }
  return agentIdOrKey;
}

// 同一批转换可能连续写入数千条，按 ID 保序合并，首次读取时再发布不可变快照。
interface TurnState {
  turnIndex: number;
  agentId?: string;
  leaderId: string;
  startedAt: number;
  completedAt: number;
  isFinished?: boolean;
  entries: Map<string, GroupItemData>;
  snapshot?: TurnGroup;
}

function readGroup(group: TurnState): TurnGroup {
  if (group.snapshot) return group.snapshot;
  const items = [...group.entries.values()];
  let hasReasoning = false;
  let commandCount = 0;
  let editCount = 0;
  let readCount = 0;
  let searchCount = 0;
  let otherToolCount = 0;
  let isRunning = false;
  let hasError = false;

  for (const item of items) {
    if (item.type === "reasoning") {
      hasReasoning = true;
      if (item.reasoningData?.phase === "streaming") isRunning = true;
    } else if (item.type === "tool_call" && item.toolCallData) {
      const tc = item.toolCallData;
      if (tc.status === "running") isRunning = true;
      if (tc.status === "failed" || tc.errorText) hasError = true;

      const cat = tc.presentation.category;
      if (cat === "shell") {
        commandCount++;
      } else if (cat === "file") {
        if (isFileEditAction(tc)) {
          editCount++;
        } else {
          readCount++;
        }
      } else if (cat === "search") {
        searchCount++;
      } else {
        otherToolCount++;
      }
    }
  }

  group.snapshot = {
    turnIndex: group.turnIndex,
    agentId: group.agentId,
    leaderId: group.leaderId,
    startedAt: group.startedAt,
    completedAt: group.completedAt,
    ...(group.isFinished ? { isFinished: true } : {}),
    items,
    hasReasoning,
    commandCount,
    editCount,
    readCount,
    searchCount,
    otherToolCount,
    isRunning: !group.isFinished && isRunning,
    hasError,
  };
  return group.snapshot;
}

export function createTurnActivityStore(options?: TurnActivityStoreOptions): TurnActivityStore {
  const maxGroups = options?.maxGroups ?? DEFAULT_MAX_GROUPS;
  const groupsByTurn = new Map<string, TurnState>();
  const turnListeners = new Map<string, Set<() => void>>();
  const itemToTurnKey = new Map<string, string>();
  const turnKeyToItemIds = new Map<string, Set<string>>();
  const turnLeaders = new Map<string, TurnLeader>();
  const agentStates = new Map<string, AgentTurnState>();
  const pendingNotifies = new Set<string>();
  let notifyMicrotaskScheduled = false;
  let currentDisplayMode: DisplayMode = "folded";

  const MAX_AGENT_STATES = 64;
  function ensureAgentState(agentId?: string): { bucket: string; state: AgentTurnState } {
    const bucket = normalizeAgentBucket(agentId);
    let state = agentStates.get(bucket);
    if (state) {
      agentStates.delete(bucket);
      agentStates.set(bucket, state);
      return { bucket, state };
    }
    state = {
      turnIndex: 0,
      turnKey: makeTurnKey(bucket, "turn_0"),
      reasoningCounter: 0,
      activeReasoningId: null,
    };
    agentStates.set(bucket, state);
    while (agentStates.size > MAX_AGENT_STATES) {
      const oldest = agentStates.keys().next().value;
      if (oldest === undefined) break;
      agentStates.delete(oldest);
    }
    return { bucket, state };
  }

  function trackItemTurnKey(itemKey: string, turnKey: string): void {
    const previous = itemToTurnKey.get(itemKey);
    if (previous && previous !== turnKey) {
      turnKeyToItemIds.get(previous)?.delete(itemKey);
    }
    itemToTurnKey.set(itemKey, turnKey);
    let ids = turnKeyToItemIds.get(turnKey);
    if (!ids) {
      ids = new Set();
      turnKeyToItemIds.set(turnKey, ids);
    }
    ids.add(itemKey);
  }

  function deleteGroupAndIndexes(groupKey: string): void {
    groupsByTurn.delete(groupKey);
    turnLeaders.delete(groupKey);
    const ids = turnKeyToItemIds.get(groupKey);
    if (ids) {
      for (const itemKey of ids) {
        if (itemToTurnKey.get(itemKey) === groupKey) {
          itemToTurnKey.delete(itemKey);
        }
      }
      turnKeyToItemIds.delete(groupKey);
    }
  }

  function evictOverflowGroups(): void {
    if (groupsByTurn.size <= maxGroups) return;
    for (const key of Array.from(groupsByTurn.keys())) {
      if (groupsByTurn.size <= maxGroups) break;
      if (!turnListeners.has(key)) deleteGroupAndIndexes(key);
    }
    while (groupsByTurn.size > maxGroups) {
      const oldest = groupsByTurn.keys().next().value;
      if (oldest === undefined) break;
      deleteGroupAndIndexes(oldest);
    }
  }

  function flushGroupNotifications(): void {
    notifyMicrotaskScheduled = false;
    const keys = Array.from(pendingNotifies);
    pendingNotifies.clear();
    for (const key of keys) {
      const listeners = turnListeners.get(key);
      if (listeners && listeners.size > 0) {
        for (const listener of listeners) {
          listener();
        }
      }
    }
  }

  function notifyGroup(key: string): void {
    const listeners = turnListeners.get(key);
    if (!listeners || listeners.size === 0) return;
    pendingNotifies.add(key);
    if (!notifyMicrotaskScheduled) {
      notifyMicrotaskScheduled = true;
      if (typeof queueMicrotask === "function") {
        queueMicrotask(flushGroupNotifications);
      } else {
        setTimeout(flushGroupNotifications, 0);
      }
    }
  }

  function subscribeGroup(key: string, listener: () => void): () => void {
    let listeners = turnListeners.get(key);
    if (!listeners) {
      listeners = new Set();
      turnListeners.set(key, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners?.delete(listener);
      if (listeners && listeners.size === 0) {
        turnListeners.delete(key);
      }
    };
  }

  function markTurnFinished(key: string, timestamp?: number): void {
    const group = groupsByTurn.get(key);
    if (!group) return;
    const completedAt =
      typeof timestamp === "number" && Number.isFinite(timestamp)
        ? Math.max(group.completedAt, timestamp)
        : group.completedAt;
    if (group.isFinished && group.completedAt === completedAt) return;
    group.isFinished = true;
    group.completedAt = completedAt;
    group.snapshot = undefined;
    notifyGroup(key);
  }

  function registerGroupItem(
    turnKeyOrAgent: string,
    turnIndexOrItem: number | GroupItemData,
    maybeItem?: GroupItemData,
  ): { isLeader: boolean; groupKey: string } {
    let key: string;
    let item: GroupItemData;
    let turnIndex = 0;
    let agentId: string | undefined;

    if (typeof turnIndexOrItem === "number") {
      agentId = turnKeyOrAgent;
      turnIndex = turnIndexOrItem;
      item = maybeItem!;
      key = getGroupKey(agentId, turnIndex);
    } else {
      key = turnKeyOrAgent;
      item = turnIndexOrItem;
    }

    const safeTimestamp = normalizeTimestamp(item.timestamp);
    const normalizedItem =
      safeTimestamp === item.timestamp ? item : { ...item, timestamp: safeTimestamp };
    let group = groupsByTurn.get(key);
    if (!group) {
      group = {
        turnIndex,
        agentId,
        leaderId: normalizedItem.id,
        startedAt: safeTimestamp,
        completedAt: safeTimestamp,
        entries: new Map(),
      };
      groupsByTurn.set(key, group);
      evictOverflowGroups();
    }

    const previous = group.entries.get(normalizedItem.id);
    if (!previous || !isSameGroupItem(previous, normalizedItem)) {
      group.entries.set(normalizedItem.id, normalizedItem);
      group.startedAt = Math.min(group.startedAt, safeTimestamp);
      group.completedAt = Math.max(group.completedAt, safeTimestamp);
      group.snapshot = undefined;
      notifyGroup(key);
    }
    return { isLeader: group.leaderId === normalizedItem.id, groupKey: key };
  }

  function clearGroups(): void {
    groupsByTurn.clear();
    turnListeners.clear();
    turnLeaders.clear();
    itemToTurnKey.clear();
    turnKeyToItemIds.clear();
    pendingNotifies.clear();
  }

  function recordTurnBoundary(boundaryItem?: TurnBoundaryItem, agentId?: string): string {
    const { bucket, state } = ensureAgentState(agentId);
    state.turnIndex += 1;
    state.activeReasoningId = null;
    const rawId =
      boundaryItem?.id ??
      boundaryItem?.messageId ??
      boundaryItem?.clientMessageId ??
      `turn_${state.turnIndex}`;
    state.turnKey = makeTurnKey(bucket, rawId);
    return state.turnKey;
  }

  function markCurrentTurnFinished(timestamp?: number, agentId?: string): void {
    const { state } = ensureAgentState(agentId);
    markTurnFinished(state.turnKey, timestamp);
  }

  function getCurrentTurnIndex(agentId?: string): number {
    return ensureAgentState(agentId).state.turnIndex;
  }

  function getCurrentTurnKey(agentId?: string): string {
    return ensureAgentState(agentId).state.turnKey;
  }

  function resetTurnIndex(agentId?: string): void {
    if (agentId !== undefined) {
      const bucket = normalizeAgentBucket(agentId);
      const prefix = `${bucket}:`;
      for (const key of Array.from(groupsByTurn.keys())) {
        if (bucket === DEFAULT_AGENT_BUCKET ? !key.includes(":") : key.startsWith(prefix)) {
          deleteGroupAndIndexes(key);
          turnListeners.delete(key);
          pendingNotifies.delete(key);
        }
      }
      agentStates.delete(bucket);
      return;
    }
    agentStates.clear();
    clearGroups();
  }

  function resolveReasoningItemId(
    item: unknown,
    phase: "streaming" | "complete",
    state: AgentTurnState,
  ): string {
    const explicitId = readExplicitReasoningId(item);
    if (explicitId) {
      if (phase === "streaming") state.activeReasoningId = explicitId;
      else if (state.activeReasoningId === explicitId) state.activeReasoningId = null;
      return explicitId;
    }

    // 无显式 ID 时，同一 turn 内连续流式 reasoning 复用槽位，避免每次 delta 重复入组。
    if (phase === "streaming") {
      if (!state.activeReasoningId) {
        state.reasoningCounter += 1;
        state.activeReasoningId = `reasoning_${state.turnIndex}_${state.reasoningCounter}`;
      }
      return state.activeReasoningId;
    }

    if (state.activeReasoningId) {
      const stableId = state.activeReasoningId;
      state.activeReasoningId = null;
      return stableId;
    }

    state.reasoningCounter += 1;
    return `reasoning_${state.turnIndex}_${state.reasoningCounter}`;
  }

  const transformReasoning: ReasoningTransformer = (context: TransformReasoningInput) => {
    const { item, phase } = context;
    const agentId = readContextAgentId(context);
    const { bucket, state } = ensureAgentState(agentId);
    const ts = readItemTimestamp(item);

    const itemId = resolveReasoningItemId(item, phase, state);
    const itemLookupKey = `${bucket}::${itemId}`;
    const turnKey = itemToTurnKey.get(itemLookupKey) ?? state.turnKey;
    trackItemTurnKey(itemLookupKey, turnKey);

    const data = createReasoningData(item, phase, state.turnIndex, itemId, turnKey);

    registerGroupItem(turnKey, {
      id: itemId,
      type: "reasoning",
      timestamp: ts,
      reasoningData: data,
    });

    if (!turnLeaders.has(turnKey)) {
      turnLeaders.set(turnKey, { id: itemId, type: "reasoning" });
    }

    const isLeader = turnLeaders.get(turnKey)?.id === itemId;
    if (currentDisplayMode === "folded" && !isLeader) {
      return { items: [] };
    }

    return {
      items: [
        {
          type: "plugin",
          kind: REASONING_RENDERER_KIND,
          version: REASONING_RENDERER_VERSION,
          data,
        },
      ],
    };
  };

  const transformToolCall: ToolCallTransformer = (context: TransformToolCallInput) => {
    const { item } = context;
    // Paseo renders this exact shape as a SpeakMessage, not an ordinary tool card.
    if (
      item.name === "speak" &&
      item.detail?.type === "unknown" &&
      typeof item.detail.input === "string" &&
      item.detail.input.trim()
    ) {
      return undefined;
    }

    const agentId = readContextAgentId(context);
    const { bucket, state } = ensureAgentState(agentId);
    const ts = readItemTimestamp(item);
    const itemId = item.callId;
    const itemLookupKey = `${bucket}::${itemId}`;
    const turnKey = itemToTurnKey.get(itemLookupKey) ?? state.turnKey;
    trackItemTurnKey(itemLookupKey, turnKey);

    const data = createToolCallData(item, state.turnIndex, itemId, turnKey);

    registerGroupItem(turnKey, {
      id: itemId,
      type: "tool_call",
      timestamp: ts,
      toolCallData: data,
    });

    if (!turnLeaders.has(turnKey)) {
      turnLeaders.set(turnKey, { id: itemId, type: "tool_call" });
    }

    const isLeader = turnLeaders.get(turnKey)?.id === itemId;
    if (currentDisplayMode === "folded" && !isLeader) {
      return { items: [] };
    }

    return {
      items: [
        {
          type: "plugin",
          kind: TOOL_CALL_RENDERER_KIND,
          version: TOOL_CALL_RENDERER_VERSION,
          data,
        },
      ],
    };
  };

  return {
    setDisplayMode(mode) {
      currentDisplayMode = mode;
    },
    getDisplayMode() {
      return currentDisplayMode;
    },
    recordTurnBoundary,
    markCurrentTurnFinished,
    getCurrentTurnIndex,
    getCurrentTurnKey,
    resetTurnIndex,
    transformReasoning,
    transformToolCall,
    subscribeGroup,
    markTurnFinished,
    registerGroupItem,
    clearGroups,
    getTurnGroup(key) {
      const group = groupsByTurn.get(key);
      return group && readGroup(group);
    },
  };
}

export const defaultTurnActivityStore = createTurnActivityStore();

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

export const subscribeGroup = defaultTurnActivityStore.subscribeGroup;
export const markTurnFinished = defaultTurnActivityStore.markTurnFinished;
export const registerGroupItem = defaultTurnActivityStore.registerGroupItem;
export const clearGroups = defaultTurnActivityStore.clearGroups;
export const getTurnGroup = defaultTurnActivityStore.getTurnGroup;

export function formatGroupSummary(group: TurnGroup): string {
  const parts: string[] = [];

  if (group.hasReasoning) {
    parts.push("Thought");
  }
  if (group.commandCount > 0) {
    parts.push(`Ran ${group.commandCount} command${group.commandCount > 1 ? "s" : ""}`);
  }
  if (group.editCount > 0) {
    parts.push(`Edited ${group.editCount} file${group.editCount > 1 ? "s" : ""}`);
  }
  if (group.readCount > 0) {
    parts.push(`Read ${group.readCount} file${group.readCount > 1 ? "s" : ""}`);
  }
  if (group.searchCount > 0) {
    parts.push(`Searched ${group.searchCount} time${group.searchCount > 1 ? "s" : ""}`);
  }
  if (group.otherToolCount > 0) {
    parts.push(`Called ${group.otherToolCount} tool${group.otherToolCount > 1 ? "s" : ""}`);
  }

  return parts.length > 0 ? parts.join(" · ") : "Activity";
}
