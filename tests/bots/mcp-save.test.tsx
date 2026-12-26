import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { useBotSettings } from "../../client/bots/useBotSettings";
import { addMcpServers } from "../../shared/bots/library";
import { botSettings, EMPTY_LIBRARY } from "../../shared/bots/bot";

const mocks = vi.hoisted(() => ({
  save: vi.fn(async () => true),
  protect: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({
    status: "ready",
    revision: "1",
    values: botSettings.schema.parse({ library: EMPTY_LIBRARY }),
    save: mocks.save,
  }),
  useRpc: () => mocks.protect,
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => ({ error: mocks.error }) }));
vi.mock("../../client/bots/i18n", () => ({ useT: () => (s: string) => s }));

it("手动输入先由 Host 保护，设置写入队列只接收脱敏配置", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let root: ReactTestRenderer | undefined;
  let commit!: ReturnType<typeof useBotSettings>["commit"];
  function App() {
    commit = useBotSettings().commit;
    return null;
  }
  try {
    await act(async () => {
      root = create(<App />);
    });
    const config = { type: "stdio" as const, command: "node", args: [], env: { KEY: "MARKER" } };
    const { library } = addMcpServers(EMPTY_LIBRARY, [{ name: "demo", enabled: false, config }]);
    const update = () => commit((values) => ({ ...values, library }));
    mocks.protect.mockResolvedValueOnce([
      { ...config, env: { KEY: "<stored>" }, hostRef: "sealed" },
    ]);
    expect(await update()).toBe(true);
    expect(JSON.stringify(mocks.save.mock.calls)).not.toContain("MARKER");
    expect(JSON.stringify(mocks.save.mock.calls)).toContain("sealed");
    mocks.protect.mockRejectedValueOnce(new Error("未能保存"));
    expect(await update()).toBe(false);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root?.unmount());
    vi.unstubAllGlobals();
  }
});
