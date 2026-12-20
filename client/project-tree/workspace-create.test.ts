// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("@getpaseo/plugin/client", () => ({ getPaseoClient: vi.fn(), useTerminals: () => [] }));

const { triggerNewAgentShortcut } = await import("./workspace-create");

describe("triggerNewAgentShortcut", () => {
  let listener: ((event: KeyboardEvent) => void) | undefined;
  afterEach(() => {
    if (listener) window.removeEventListener("keydown", listener);
    listener = undefined;
  });

  it("派发 Mod+Shift+A，并以 Paseo 是否 preventDefault 作为结果", () => {
    const seen: KeyboardEvent[] = [];
    listener = (event) => {
      seen.push(event);
      event.preventDefault();
    };
    window.addEventListener("keydown", listener);
    expect(triggerNewAgentShortcut()).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ key: "a", code: "KeyA", shiftKey: true });
    expect(seen[0]!.metaKey || seen[0]!.ctrlKey).toBe(true);
  });

  it("无人处理快捷键时返回 false，供调用方重试或提示", () => {
    expect(triggerNewAgentShortcut()).toBe(false);
  });
});
