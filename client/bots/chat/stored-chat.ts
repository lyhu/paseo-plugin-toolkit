import type { StoredBotChatMeta, StoredChatMessage } from "../../../shared/bots/chat-records";
import type { ChatEntry } from "./session/timeline";
import type { ChatState } from "./session/useChat";

const noop = () => {};

/**
 * 把本地正文副本转换成 projected 时间线条目，交给现有的 `ChatStream` 渲染
 * （保留 Markdown、代码块、复制、查找与书签）。序号沿用 Paseo 的 seq，书签行键保持一致。
 */
export function storedEntries(
  messages: readonly StoredChatMessage[],
  chat: Pick<StoredBotChatMeta, "provider" | "createdAt">,
): ChatEntry[] {
  return messages.map((message, index) => {
    const seq = message.seq ?? index;
    return {
      provider: chat.provider ?? "claude",
      item:
        message.role === "user"
          ? { type: "user_message", text: message.text, messageId: message.id }
          : { type: "assistant_message", text: message.text },
      timestamp: message.at ?? chat.createdAt,
      seqStart: seq,
      seqEnd: seq,
      ...(message.turnId ? { turnId: message.turnId } : {}),
    } as unknown as ChatEntry;
  });
}

/** 只读会话的静态 `ChatState`：没有 Agent、不分页、不重试。 */
export function storedChatState(
  messages: readonly StoredChatMessage[],
  chat: Pick<StoredBotChatMeta, "provider" | "createdAt">,
): ChatState {
  return {
    entries: storedEntries(messages, chat),
    agent: null,
    loading: false,
    error: null,
    hasOlder: false,
    loadingOlder: false,
    retrying: false,
    loadOlder: noop,
    retry: noop,
  };
}
