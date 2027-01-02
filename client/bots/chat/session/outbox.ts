import { useSyncExternalStore } from "react";
import type { PaseoAgentSendOptions, PaseoApi } from "../../../platform/paseo/types";
import type { ComposerAttachment, WireAttachment } from "../../../../shared/bots/attachments";
import { toWire } from "../../../../shared/bots/attachments";
import { expandLearn } from "../../../../shared/bots/skills";
import { withContextNote, type ContextNoteResult } from "../../../../shared/bots/context-note";
import {
  activeTurnBehaviorFor,
  enqueue,
  takeQueued,
  type QueuedMessage,
  type SendBehavior,
} from "../composer/logic";

// The session's outgoing side: messages the user sent from this app, the
// per-chat queue behind a busy agent, and the one place a message leaves here.

// ---------------------------------------------------------------- sent attachments

// Paseo's timeline keeps only the text of user messages, so attachments sent
// from this app are remembered per chat, like Paseo's own composer does.
// Keying by chat keeps the text fallback from matching another chat's message.
interface Sent {
  messageId: string;
  text: string;
  attachments: ComposerAttachment[];
  sessionKey: string;
  bytes: number;
}

const sent = new Map<string, Sent[]>();
/** All remembered sends, oldest first, for the global budget. */
const sentOrder = new Set<Sent>();
let sentBytes = 0;
/**
 * Attachment payloads stay in memory only for rendering this app's own rows; a long session
 * of screenshots would otherwise grow without bound. The oldest sends lose their previews first.
 */
const SENT_MAX_BYTES = 48 * 1024 * 1024;
const SENT_MAX_PER_CHAT = 40;

function attachmentBytes(attachments: ComposerAttachment[]): number {
  let total = 0;
  for (const attachment of attachments)
    total +=
      attachment.kind === "image"
        ? attachment.data.length
        : attachment.kind === "text"
          ? attachment.text.length
          : attachment.path.length;
  return total;
}

function forgetSent(entry: Sent): void {
  if (!sentOrder.delete(entry)) return;
  sentBytes -= entry.bytes;
  const entries = sent.get(entry.sessionKey);
  if (!entries) return;
  const index = entries.indexOf(entry);
  if (index !== -1) entries.splice(index, 1);
  if (entries.length === 0) sent.delete(entry.sessionKey);
}

export function rememberSent(
  sessionKey: string,
  messageId: string,
  text: string,
  attachments: ComposerAttachment[],
): void {
  if (attachments.length === 0) return;
  const entries = sent.get(sessionKey) ?? [];
  const entry: Sent = {
    messageId,
    text,
    attachments,
    sessionKey,
    bytes: attachmentBytes(attachments),
  };
  entries.push(entry);
  sent.set(sessionKey, entries);
  sentOrder.add(entry);
  sentBytes += entry.bytes;
  while (entries.length > SENT_MAX_PER_CHAT) forgetSent(entries[0]!);
  for (const oldest of sentOrder) {
    // The newest send always stays, even alone over budget, so its own row can show it.
    if (sentBytes <= SENT_MAX_BYTES || oldest === entry) break;
    forgetSent(oldest);
  }
}

/** Matches by message id, then by text for providers that assign their own ids. */
export function sentAttachments(
  sessionKey: string,
  item: { text: string; messageId?: string; clientMessageId?: string },
): ComposerAttachment[] {
  const entries = sent.get(sessionKey) ?? [];
  const ids = [item.messageId, item.clientMessageId].filter(Boolean);
  return (
    (
      entries.find((entry) => ids.includes(entry.messageId)) ??
      entries.findLast((entry) => entry.text === item.text.trim())
    )?.attachments ?? []
  );
}

/** A new chat starts under its draft key; its first row arrives under the agent id. */
export function moveSentAttachments(from: string, to: string): void {
  if (from === to) return;
  const entries = sent.get(from);
  if (!entries?.length) return;
  sent.delete(from);
  for (const entry of entries) entry.sessionKey = to;
  const merged = [...(sent.get(to) ?? []), ...entries];
  sent.set(to, merged);
  while (merged.length > SENT_MAX_PER_CHAT) forgetSent(merged[0]!);
}

export function newMessageId(): string {
  return "msg-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** Test hook: forgets every remembered send. */
export function clearSentAttachments(): void {
  sent.clear();
  sentOrder.clear();
  sentBytes = 0;
}

/** 停用或卸载 Bots 时清空所有待发队列、暂停状态及最高 48MB 的已发附件缓存。 */
export function clearOutboxState(): void {
  clearSentAttachments();
  queues.clear();
  pausedQueues.clear();
  emitQueue();
  emitQueuePause();
}

// ---------------------------------------------------------------- send queue

// Queued messages live for the session, per chat, like Paseo's session-store queue.
const queues = new Map<string, QueuedMessage[]>();
const pausedQueues = new Set<string>();
const listeners = new Set<() => void>();
const pauseListeners = new Set<() => void>();
const EMPTY_QUEUE: QueuedMessage[] = [];

function emitQueue(): void {
  for (const listener of listeners) listener();
}

function emitQueuePause(): void {
  for (const listener of pauseListeners) listener();
}

export function isQueuePaused(key: string): boolean {
  return pausedQueues.has(key);
}

export function setQueuePaused(key: string, value: boolean): void {
  if (pausedQueues.has(key) === value) return;
  if (value) pausedQueues.add(key);
  else pausedQueues.delete(key);
  emitQueuePause();
}

export function subscribeQueuePause(listener: () => void): () => void {
  pauseListeners.add(listener);
  return () => {
    pauseListeners.delete(listener);
  };
}

export function useQueuePaused(key: string): boolean {
  return useSyncExternalStore(
    subscribeQueuePause,
    () => isQueuePaused(key),
    () => isQueuePaused(key),
  );
}

function subscribeQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readQueue(key: string): QueuedMessage[] {
  return queues.get(key) ?? EMPTY_QUEUE;
}

function writeQueue(key: string, next: QueuedMessage[]): void {
  if (next.length === 0) queues.delete(key);
  else queues.set(key, next);
  emitQueue();
}

export function queueMessage(key: string, message: QueuedMessage): void {
  writeQueue(key, enqueue(readQueue(key), message));
}

export function takeQueuedMessage(key: string, id: string): QueuedMessage | null {
  const { item, rest } = takeQueued(readQueue(key), id);
  if (item) writeQueue(key, rest);
  return item;
}

/** Puts a message back at the front after a failed send. */
export function requeueFront(key: string, message: QueuedMessage): void {
  writeQueue(key, [message, ...readQueue(key).filter((entry) => entry.id !== message.id)]);
}

export function readQueued(key: string): QueuedMessage[] {
  return readQueue(key);
}

/** Test hook: drops every queued message and pause flag. */
export function clearQueues(): void {
  queues.clear();
  pausedQueues.clear();
  emitQueue();
  emitQueuePause();
}

/** React binding for the queue (`useSyncExternalStore`); the queue itself is plain state. */
export function useQueue(key: string): QueuedMessage[] {
  return useSyncExternalStore(
    subscribeQueue,
    () => readQueue(key),
    () => readQueue(key),
  );
}

// ---------------------------------------------------------------- send

export interface OutgoingMessage {
  text: string;
  messageId: string;
  images: { data: string; mimeType: string }[];
  attachments: WireAttachment[];
}

export interface DeliverInput {
  api: PaseoApi | null;
  agentId: string | null;
  /** The chat this send belongs to; remembers attachments for its timeline. */
  sessionKey: string;
  /** The bot's host runs this plugin's tools (so /learn expands there). */
  isLocal: boolean;
  message: { text: string; attachments: ComposerAttachment[] };
  sendBehavior: SendBehavior;
  /** Starts a new chat when there is no agent yet (the chat's first message). */
  onStart(message: OutgoingMessage): Promise<void>;
  /**
   * 会话开始后人设/常驻指令或记忆被改过时，要加在消息前的上下文更新；
   * 只对已有会话调用，超时或失败时照常发送。返回的 token 非空时，表示服务端账本尚未推进。
   */
  contextNote?: (agentId: string) => Promise<ContextNoteResult | null>;
  /**
   * 消息成功发出后确认已送达的上下文更新（按 token 推进服务端账本）；
   * 确认失败不影响已发出的消息，账本保持未推进，下一条消息会再次附带提示。
   */
  contextNoteAck?: (agentId: string, token: string) => Promise<void>;
}

/** 取上下文更新最多等这么久，不能让发送卡住。 */
const CONTEXT_NOTE_TIMEOUT_MS = 1500;

async function noteFor(input: DeliverInput, agentId: string): Promise<ContextNoteResult | null> {
  if (!input.contextNote || !input.isLocal) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      input.contextNote(agentId),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), CONTEXT_NOTE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Sends one composer message: to the open agent, or as a new chat's first
 * message. Remembers its attachments before the network so the timeline row
 * can show them.
 */
export async function deliverOutgoing(input: DeliverInput): Promise<void> {
  const typed = input.message.text.trim();
  // /learn only works where the plugin's tools are mounted (bots on this host).
  const outgoing =
    (input.agentId && input.isLocal ? expandLearn(typed) : null) ??
    (typed || "See the attached files.");
  const messageId = newMessageId();
  const wire = toWire(input.message.attachments);
  rememberSent(input.sessionKey, messageId, outgoing, input.message.attachments);
  if (input.agentId && input.api) {
    // `activeTurnBehavior` is forwarded to the daemon as-is (send_agent_message_request).
    const options = {
      messageId,
      activeTurnBehavior: activeTurnBehaviorFor(input.sendBehavior),
      ...(wire.images.length ? { images: wire.images } : {}),
      ...(wire.attachments.length ? { attachments: wire.attachments } : {}),
    } as PaseoAgentSendOptions;
    const context = await noteFor(input, input.agentId);
    await input.api.agents
      .ref(input.agentId)
      .send(withContextNote(context?.note ?? null, outgoing), options);
    // 只有消息确认发出后才推进账本；超时、取消失败或发送失败时账本不动，提示不会丢失。
    if (context?.token && input.contextNoteAck) {
      try {
        await input.contextNoteAck(input.agentId, context.token);
      } catch {
        // 确认失败时账本保持未推进，下一条消息会再次附带同一段上下文更新。
      }
    }
  } else {
    await input.onStart({ text: outgoing, messageId, ...wire });
  }
}
