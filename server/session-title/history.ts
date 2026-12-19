import { createHash } from "node:crypto";
import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import { TimelineWalkError, walkTimelineBackwards } from "../paseo/timeline";
import { TITLE_MESSAGES, TitleFailureError } from "./errors";

export interface HistoryMessage {
  role: "user" | "assistant";
  text: string;
  seq: number;
  key: string;
}
export interface History {
  messages: HistoryMessage[];
  fingerprint: string;
  epoch: string;
  through: number;
}
export function checkCanceled(signal: AbortSignal) {
  if (signal.aborted) throw new TitleFailureError("canceled", TITLE_MESSAGES.canceled);
}

/** Freeze the first tail's boundary; later pages cannot accidentally include a new turn. */
export async function readConversation(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  signal: AbortSignal,
): Promise<History> {
  const messages: HistoryMessage[] = [];
  const identities = new Set<string>();
  let result;
  try {
    result = await walkTimelineBackwards(
      timeline,
      { signal, limit: 100, projection: "canonical", freezeTail: true },
      (page) => {
        for (const entry of page.entries) {
          const item = entry.item;
          if (
            (item.type !== "user_message" && item.type !== "assistant_message") ||
            !item.text.trim()
          )
            continue;
          const key =
            item.messageId ??
            (item.type === "user_message" ? item.clientMessageId : undefined) ??
            `${page.epoch}:${entry.seqStart}`;
          const identity = `${item.type}:${entry.seqStart}`;
          if (identities.has(identity)) continue;
          identities.add(identity);
          messages.push({
            role: item.type === "user_message" ? "user" : "assistant",
            text: item.text,
            seq: entry.seqStart,
            key,
          });
        }
      },
    );
  } catch (error) {
    if (error instanceof TimelineWalkError) {
      if (error.code === "canceled")
        throw new TitleFailureError("canceled", TITLE_MESSAGES.canceled);
      if (error.code === "readFailed")
        throw new TitleFailureError("history.read", TITLE_MESSAGES.historyRead, {
          cause: error.cause,
        });
      if (error.code === "noProgress")
        throw new TitleFailureError("history.incomplete", TITLE_MESSAGES.historyPageStuck);
      throw new TitleFailureError("history.incomplete", TITLE_MESSAGES.historyIncomplete, {
        cause: error.cause,
      });
    }
    throw error;
  }
  messages.sort((a, b) => a.seq - b.seq);
  const fingerprint = historyFingerprint(result.epoch, messages);
  return { messages, fingerprint, epoch: result.epoch, through: result.through };
}
export function historyFingerprint(epoch: string, messages: HistoryMessage[]) {
  return createHash("sha256")
    .update(JSON.stringify([epoch, messages]))
    .digest("hex");
}
