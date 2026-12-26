import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { I18nValueProvider } from "../../client/bots/i18n";
import { RoutinesScreen } from "../../client/bots/RoutinesScreen";
import { makeBot, NOW } from "./helpers";

vi.mock("react-native", () => ({
  Platform: { OS: "ios", select: () => "monospace" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  ScrollView: "ScrollView",
  SettingsAction: "SettingsAction",
  SettingsCard: "SettingsCard",
  SettingsInput: "SettingsInput",
  SettingsRow: "SettingsRow",
  SettingsSection: "SettingsSection",
  SettingsSelect: "SettingsSelect",
  useToast: () => ({}),
}));
vi.mock("@getpaseo/plugin/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@getpaseo/plugin/client")>()),
  useSettings: () => ({ status: "ready", values: { bots } }),
  useRpc: () => vi.fn(),
  usePaseo: () => ({}),
  useHosts: () => [],
}));

const bots = ["甲", "乙", "远程"].map((name, index) =>
  makeBot({
    id: name,
    name,
    hostId: index === 2 ? "remote" : null,
    routines: [
      {
        id: name,
        name: "日报",
        prompt: "汇总",
        enabled: true,
        resultsChatId: null,
        schedule: { kind: "interval", minutes: 1440 },
        createdAt: NOW,
      },
    ],
  }),
);

it("在本机例程概览列出需关注的例程，点按切换 Bot 并展示原因", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const failure = { status: "failed", startedAt: NOW };
  const record = { runs: [failure, failure, failure] };
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        initialData: { routines: { 乙: record, 远程: record } },
        staleTime: Infinity,
      },
    },
  });
  const props = {
    host: { id: "local", label: "主机" },
    layout: { compact: true },
    theme: { colors: new Proxy({}, { get: () => "#222" }) },
    params: {},
  } as unknown as Parameters<typeof RoutinesScreen>[0];
  let root!: ReactTestRenderer;
  try {
    await act(async () => {
      root = create(
        <QueryClientProvider client={client}>
          <I18nValueProvider locale="zh-CN">
            <RoutinesScreen {...props} />
          </I18nValueProvider>
        </QueryClientProvider>,
      );
    });
    const rows = root.root.findAllByType("SettingsAction" as never);
    expect(rows.map((row) => row.props.label)).toEqual(["乙 · 日报"]);
    expect(rows[0]!.props.hint).toBe("连续失败 3 次");
    await act(async () => rows[0]!.props.onPress());
    expect(root.root.findByType("SettingsSelect" as never).props.value).toBe("乙");
    const text = root.root.findAllByType("Text" as never).map((row) => row.props.children);
    expect(text).toContain("需要注意");
    expect(text).toContainEqual(expect.stringContaining("连续失败 3 次"));
  } finally {
    await act(async () => root?.unmount());
    client.clear();
    vi.unstubAllGlobals();
  }
});
