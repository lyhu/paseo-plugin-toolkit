// @vitest-environment jsdom
import { createRequire } from "node:module";
import { act, createElement, Profiler, type ReactNode } from "react";
import { it, expect, vi } from "vitest";
import { ColorfulToolCall } from "./activity";
import { defaultTurnActivityStore as store } from "./group-store";

vi.mock("@getpaseo/plugin/client", () => ({ useSettings: () => ({ status: "loading" }) }));
vi.mock("@getpaseo/plugin/client/react-native", () => ({ Icon: () => null }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  Text: ({ children }: { children: ReactNode }) => createElement("span", null, children),
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) =>
    createElement("button", { onClick: onPress }, children),
}));
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};
function tool(i: number) {
  return store.transformToolCall({
    phase: "complete",
    item: {
      type: "tool_call",
      name: "shell",
      callId: String(i),
      status: "completed",
      detail: { type: "shell", command: "pwd", output: "/project" },
      error: null,
    },
  });
}

// TOOLKIT_COMPACT_BENCH=1 npm run test -- run client/compact/replay.test.tsx --silent=false
it("历史重放按批更新真实折叠行，下一条实时活动单独发布", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const bench = process.env.TOOLKIT_COMPACT_BENCH === "1";
  try {
    for (const count of bench ? [100, 500, 1000, 2000, 4000] : [100]) {
      const samples: number[][] = [];
      for (let repeat = 0; repeat < (bench ? 32 : 1); repeat++) {
        store.resetTurnIndex();
        store.setDisplayMode("folded");
        const host = document.createElement("section"),
          root = createRoot(host);
        const leader = tool(0)?.items[0];
        let commits = 0,
          notifications = 0,
          renderMs = 0;
        const unsubscribe = store.subscribeGroup("turn_0", () => notifications++);
        await act(async () =>
          root.render(
            createElement(
              Profiler,
              {
                id: "row",
                onRender: (_id, _phase, duration) => {
                  commits++;
                  renderMs += duration;
                },
              },
              createElement(ColorfulToolCall, {
                agentId: "agent",
                item: leader,
                theme: { colors: new Proxy({}, { get: () => "#333333" }) },
              } as never),
            ),
          ),
        );
        const initial = renderMs;
        let elapsed = 0;
        await act(async () => {
          const start = performance.now();
          for (let i = 1; i < count; i++) tool(i);
          store.getTurnGroup("turn_0");
          elapsed = performance.now() - start;
        });
        expect(host.textContent).toContain(String(count));
        expect([notifications, commits]).toEqual([1, 2]);
        const batch = renderMs - initial;
        const start = performance.now();
        await act(async () => {
          tool(count);
        });
        const realtime = performance.now() - start;
        expect([notifications, commits]).toEqual([2, 3]);
        expect(host.textContent).toContain(String(count + 1));
        if (repeat >= 2) samples.push([elapsed, initial, batch, realtime]);
        unsubscribe();
        await act(async () => root.unmount());
      }
      if (bench)
        console.log(
          count,
          "处理、首渲染、批渲染、单条增量(ms，P50/P95)",
          [0, 1, 2, 3].map((i) => {
            const sorted = samples.map((row) => row[i]!).sort((a, b) => a - b);
            return [((sorted[14]! + sorted[15]!) / 2).toFixed(3), sorted[28]!.toFixed(3)];
          }),
        );
    }
  } finally {
    store.resetTurnIndex();
    vi.unstubAllGlobals();
  }
}, 30000);
