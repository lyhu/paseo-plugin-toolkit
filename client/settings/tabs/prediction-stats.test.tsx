// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PredictionStatsNote } from "./prediction-stats";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  refetch: vi.fn(),
  reset: vi.fn(),
  queryKey: [] as unknown[],
}));

vi.mock("../../platform/i18n", () => ({
  tr: (key: string, params?: Record<string, string | number>) =>
    params ? key.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? "")) : key,
}));
vi.mock("../components", () => ({
  NoteRow: ({
    text,
    actionLabel,
    onPress,
  }: {
    text: string;
    actionLabel?: string;
    onPress?: () => void;
  }) => (
    <p>
      {text}
      {actionLabel ? <button onClick={onPress}>{actionLabel}</button> : null}
    </p>
  ),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: unknown[] }) => {
    state.queryKey = options.queryKey;
    return { data: state.data, refetch: state.refetch };
  },
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useRpc: (contract: { name: string }) =>
    contract.name === "composer-prediction.stats.reset" ? state.reset : vi.fn(),
}));

const stats = {
  since: "2026-12-27T08:00:00.000Z",
  generated: 10,
  abstained: 30,
  failed: 1,
  shown: 8,
  accepted: 2,
  dismissed: 1,
  typed: 5,
  sentUnchanged: 1,
  sentEdited: 1,
  sentReplaced: 0,
};

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.innerHTML = "";
});

function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<PredictionStatsNote hostId="h1" theme={{} as never} />));
  unmount = () => act(() => root.unmount());
  return container;
}

describe("PredictionStatsNote", () => {
  it("shows counts and the acceptance rate per host, and resets on request", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    state.data = stats;
    state.reset.mockResolvedValue({ ...stats, shown: 0 });
    const container = render();
    expect(state.queryKey).toEqual(["toolkit", "composer-prediction", "stats", "h1"]);
    expect(container.textContent).toContain("自 2026-12-27 起");
    expect(container.textContent).toContain("显示 8 次，接受 2 次（25%）");
    expect(container.textContent).toContain("主动不预测 30 次");
    expect(container.textContent).toContain("修改后发送 1 次");
    await act(async () => {
      container.querySelector("button")!.click();
    });
    expect(state.reset).toHaveBeenCalledWith({});
    expect(state.refetch).toHaveBeenCalled();
  });

  it("renders nothing until valid stats arrive", () => {
    state.data = undefined;
    expect(render().textContent).toBe("");
    unmount?.();
    state.data = { defaultModel: {} };
    expect(render().textContent).toBe("");
  });
});
