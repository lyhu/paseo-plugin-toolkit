import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

import { watchWorkspaceRoute } from "./route-watch";

describe("watchWorkspaceRoute", () => {
  const listeners = new Map<string, Set<() => void>>();
  let originalPushState: History["pushState"];
  let originalReplaceState: History["replaceState"];
  let mockHistory: History;

  beforeEach(() => {
    listeners.clear();
    originalPushState = vi.fn(() => "push-result") as unknown as History["pushState"];
    originalReplaceState = vi.fn(() => "replace-result") as unknown as History["replaceState"];
    mockHistory = {
      pushState: originalPushState,
      replaceState: originalReplaceState,
    } as unknown as History;
    vi.stubGlobal("window", {
      history: mockHistory,
      addEventListener(name: string, fn: () => void) {
        const set = listeners.get(name) ?? new Set();
        set.add(fn);
        listeners.set(name, set);
      },
      removeEventListener(name: string, fn: () => void) {
        listeners.get(name)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("restores original history methods when unwrapped cleanly", () => {
    const onRoute = vi.fn();
    const dispose = watchWorkspaceRoute(onRoute);
    mockHistory.pushState({}, "", "/h/local/workspace/a");
    expect(onRoute).toHaveBeenCalledTimes(1);
    dispose();
    expect(mockHistory.pushState).toBe(originalPushState);
    expect(mockHistory.replaceState).toBe(originalReplaceState);
  });

  it("keeps external wrappers intact and stops notifying after dispose", () => {
    const onRoute = vi.fn();
    const dispose = watchWorkspaceRoute(onRoute);
    const inner = mockHistory.pushState;
    const outer = vi.fn(function (this: History, ...args: Parameters<History["pushState"]>) {
      return inner.apply(this, args);
    }) as unknown as History["pushState"];
    mockHistory.pushState = outer;

    const firstResult = mockHistory.pushState({}, "", "/h/local/workspace/a");
    expect(firstResult).toBe("push-result");
    expect(onRoute).toHaveBeenCalledTimes(1);

    // 注销后即便外部包裹仍调用旧函数，也不应再触发通知或破坏外层引用。
    dispose();
    expect(mockHistory.pushState).toBe(outer);
    const secondResult = mockHistory.pushState({}, "", "/h/local/workspace/b");
    expect(secondResult).toBe("push-result");
    expect(onRoute).toHaveBeenCalledTimes(1);
    expect(originalPushState).toHaveBeenCalledTimes(2);
  });
});
