import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPageHidden, scheduleVisiblePoll } from "./visibility";

function installDocument(initialState: "visible" | "hidden") {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: initialState as string,
    hidden: initialState === "hidden",
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") listeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") listeners.delete(listener);
    },
    setVisible(visible: boolean) {
      this.visibilityState = visible ? "visible" : "hidden";
      this.hidden = !visible;
      for (const listener of Array.from(listeners)) listener();
    },
    listenerCount() {
      return listeners.size;
    },
  };
  vi.stubGlobal("document", doc);
  return doc;
}

describe("scheduleVisiblePoll", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("runs after delayMs when the page stays visible", () => {
    installDocument("visible");
    const task = vi.fn();
    scheduleVisiblePoll(task, 1000);
    vi.advanceTimersByTime(999);
    expect(task).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("parks on visibilitychange when already hidden and fires once visible", () => {
    const doc = installDocument("hidden");
    expect(isPageHidden()).toBe(true);
    const task = vi.fn();
    scheduleVisiblePoll(task, 1000);
    vi.advanceTimersByTime(5000);
    expect(task).not.toHaveBeenCalled();
    expect(doc.listenerCount()).toBe(1);

    doc.setVisible(true);
    expect(task).toHaveBeenCalledTimes(1);
    expect(doc.listenerCount()).toBe(0);
  });

  it("defers execution if the page hides before the timer fires", () => {
    const doc = installDocument("visible");
    const task = vi.fn();
    scheduleVisiblePoll(task, 1000);

    vi.advanceTimersByTime(500);
    doc.setVisible(false);
    vi.advanceTimersByTime(1000);
    expect(task).not.toHaveBeenCalled();
    expect(doc.listenerCount()).toBe(1);

    doc.setVisible(true);
    expect(task).toHaveBeenCalledTimes(1);
    expect(doc.listenerCount()).toBe(0);
  });

  it("cleans up both pending timers and deferred visibility listeners on cancel", () => {
    const doc = installDocument("visible");
    const task = vi.fn();
    const cancel = scheduleVisiblePoll(task, 1000);

    doc.setVisible(false);
    vi.advanceTimersByTime(1000);
    expect(doc.listenerCount()).toBe(1);

    cancel();
    expect(doc.listenerCount()).toBe(0);
    doc.setVisible(true);
    expect(task).not.toHaveBeenCalled();
  });
});
