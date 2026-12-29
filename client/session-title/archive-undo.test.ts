import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_ARCHIVE_UNDO_MS,
  dismissSessionArchiveUndo,
  readSessionArchiveUndo,
  runSessionArchiveUndo,
  showSessionArchiveUndo,
} from "./archive-undo";

const entry = (undo: () => Promise<void>) => ({
  hostId: "host-1",
  workspaceId: "ws-1",
  agentId: "agent-1",
  title: "Plan",
  undo,
});

describe("session archive undo store", () => {
  afterEach(() => {
    dismissSessionArchiveUndo();
    vi.useRealTimers();
  });

  it("hides the undo entry after about 8 seconds", () => {
    vi.useFakeTimers();
    showSessionArchiveUndo(entry(async () => undefined));
    expect(readSessionArchiveUndo().undo).toMatchObject({
      agentId: "agent-1",
      pending: false,
      error: null,
    });
    vi.advanceTimersByTime(SESSION_ARCHIVE_UNDO_MS - 1);
    expect(readSessionArchiveUndo().undo).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(readSessionArchiveUndo().undo).toBeNull();
  });

  it("removes the entry and reports success when undo succeeds", async () => {
    const undo = vi.fn(async () => undefined);
    showSessionArchiveUndo(entry(undo));
    await expect(runSessionArchiveUndo((error) => String(error))).resolves.toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(readSessionArchiveUndo().undo).toBeNull();
  });

  it("keeps the entry with the reason when undo fails and retries the countdown", async () => {
    vi.useFakeTimers();
    showSessionArchiveUndo(
      entry(async () => {
        throw new Error("offline");
      }),
    );
    await expect(runSessionArchiveUndo((error) => (error as Error).message)).resolves.toBe(false);
    expect(readSessionArchiveUndo().undo).toMatchObject({ pending: false, error: "offline" });
    vi.advanceTimersByTime(SESSION_ARCHIVE_UNDO_MS - 1);
    expect(readSessionArchiveUndo().undo).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(readSessionArchiveUndo().undo).toBeNull();
  });

  it("does not dismiss while undo is pending", async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    showSessionArchiveUndo(entry(() => pending));
    const running = runSessionArchiveUndo((error) => String(error));
    expect(readSessionArchiveUndo().undo?.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(SESSION_ARCHIVE_UNDO_MS * 2);
    expect(readSessionArchiveUndo().undo?.pending).toBe(true);
    finish();
    await expect(running).resolves.toBe(true);
    expect(readSessionArchiveUndo().undo).toBeNull();
  });

  it("ignores another undo request while one is already running", async () => {
    let finish!: () => void;
    const undo = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    showSessionArchiveUndo(entry(undo));
    const first = runSessionArchiveUndo((error) => String(error));
    await expect(runSessionArchiveUndo((error) => String(error))).resolves.toBe(false);
    expect(undo).toHaveBeenCalledTimes(1);
    finish();
    await expect(first).resolves.toBe(true);
  });
});
