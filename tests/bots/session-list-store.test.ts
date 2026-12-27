import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARCHIVE_UNDO_MS,
  dismissArchiveUndo,
  readSessionList,
  runArchiveUndo,
  setSessionListOpen,
  setSessionListWidth,
  showArchiveUndo,
} from "../../client/bots/chat/session-list-store";

const entry = (undo: () => Promise<void>) => ({
  hostKey: "host-1",
  botId: "bot-1",
  chatId: "chat-1",
  title: "Plan",
  undo,
});

describe("bot session list store", () => {
  afterEach(() => {
    dismissArchiveUndo();
    setSessionListOpen(false);
    vi.useRealTimers();
  });

  it("opens the list and hides the undo entry after a few seconds", () => {
    vi.useFakeTimers();
    showArchiveUndo(entry(async () => undefined));
    expect(readSessionList()).toMatchObject({ open: true, undo: { chatId: "chat-1" } });
    vi.advanceTimersByTime(ARCHIVE_UNDO_MS - 1);
    expect(readSessionList().undo).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(readSessionList().undo).toBeNull();
  });

  it("keeps the entry with the reason when undo fails", async () => {
    showArchiveUndo(
      entry(async () => {
        throw new Error("offline");
      }),
    );
    await runArchiveUndo((error) => (error as Error).message);
    expect(readSessionList().undo).toMatchObject({ pending: false, error: "offline" });
  });

  it("clamps the column width", () => {
    setSessionListWidth(10);
    expect(readSessionList().width).toBe(260);
    setSessionListWidth(9999);
    expect(readSessionList().width).toBe(560);
  });
});
