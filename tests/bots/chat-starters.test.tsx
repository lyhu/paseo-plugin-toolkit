import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatPane, type ChatPaneProps } from "../../client/bots/ChatPane";
import { useDraftStore } from "../../client/bots/chat/composer/drafts";
import { I18nValueProvider } from "../../client/bots/i18n";
import { makeBot } from "./helpers";

vi.mock("react-native", () => ({
  Platform: { OS: "web", select: (values: { web: string }) => values.web },
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  Image: "Image",
}));
vi.mock("@getpaseo/plugin/client", () => ({
  defineTranslations: (value: unknown) => value,
  useSettings: () => ({ status: "loading" }),
  useRpc: () => vi.fn(),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  AgentChat: undefined,
  Icon: "Icon",
  ScrollView: "ScrollView",
  useToast: () => ({ error: vi.fn() }),
}));
vi.mock("../../client/bots/chat/Composer", () => ({ Composer: "Composer" }));
vi.mock("../../client/bots/chat/Stream", () => ({ ChatStream: "ChatStream" }));
vi.mock("../../client/bots/chat/NativeChat", () => ({ NativeChat: "NativeChat" }));
vi.mock("../../client/platform/web", () => ({ readWebStorage: () => null }));
vi.mock("../../client/bots/chat/composer/storage", () => ({
  useDeviceStorage: () => storage,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let storage: object;
let root: ReactTestRenderer | undefined;
let drafts: ReturnType<typeof useDraftStore>;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  await drafts.flush();
});

async function render(patch: Partial<ChatPaneProps> = {}) {
  storage = {
    readItemSync: () => null,
    readItem: async () => null,
    writeItem: async () => {},
    subscribe: () => () => {},
  };
  const onStart = vi.fn();
  const props: ChatPaneProps = {
    theme: {
      colors: {
        surface0: "#111",
        surface2: "#333",
        foreground: "#eee",
        foregroundMuted: "#999",
        border: "#444",
        accent: "#fff",
      },
    } as never,
    bot: makeBot(),
    host: { key: "local", label: "Local", isLocal: true, online: true, api: {} as never },
    chat: { entries: [] } as never,
    chatId: null,
    panelOpen: false,
    layout: { compact: false, platform: "web" },
    keyboardOpen: false,
    typeVersion: 0,
    onBotMenu: vi.fn(),
    onTogglePanel: vi.fn(),
    onOpenChat: vi.fn(),
    onStart,
    ...patch,
  };
  function Pane() {
    drafts = useDraftStore();
    return (
      <I18nValueProvider locale="zh-CN">
        <ChatPane {...props} />
      </I18nValueProvider>
    );
  }
  await act(async () => {
    root = create(<Pane />);
  });
  return onStart;
}

const button = (label: string) =>
  root!.root
    .findAllByType("Pressable" as never)
    .find((node) => node.props.accessibilityLabel === label);

describe("新对话示例", () => {
  it("把示例追加到对应机器人的草稿，保留附件且不发送", async () => {
    const onStart = await render();
    const attachments = [{ kind: "text", name: "log", text: "ok", size: 2, id: "a" } as const];
    drafts.set("new:local:bot-1", { text: "已有内容", attachments });
    await act(async () => button("项目进展")!.props.onPress());
    expect(drafts.get("new:local:bot-1")).toMatchObject({
      text: expect.stringMatching(/^已有内容\n\n.*24 小时.*人工操作/),
      attachments,
    });
    expect(onStart).not.toHaveBeenCalled();
  });

  it.each([
    { local: true, admin: false, off: false, labels: ["项目进展", "运维巡检", "制定计划"] },
    { local: true, admin: true, off: true, labels: ["项目进展", "机群概览", "制定计划"] },
    { local: true, admin: false, off: true, labels: ["项目进展", "制定计划"] },
    { local: false, admin: true, off: false, labels: ["审阅草稿", "制定计划"] },
  ])("按所在主机和已有权限展示 $labels", async ({ local, admin, off, labels }) => {
    await render({
      host: { key: "host", label: "Host", isLocal: local, online: true, api: {} as never },
      bot: makeBot({ fleetAdmin: admin, contactBots: off ? "off" : "ask" }),
      layout: { compact: true, platform: "ios" },
    });
    expect(["项目进展", "运维巡检", "机群概览", "审阅草稿", "制定计划"].filter(button)).toEqual(
      labels,
    );
  });

  it("创建期间隐藏示例，已开始的按压也不改写新对话草稿", async () => {
    await render();
    const press = button("制定计划")!.props.onPress;
    let release!: () => void;
    await act(async () => {
      release = drafts.beginCreation("new:local:bot-1");
      press();
    });
    expect(drafts.get("new:local:bot-1")).toBeNull();
    expect(button("制定计划")).toBeUndefined();
    await act(async () => release());
    expect(button("制定计划")).toBeDefined();
  });

  it.each([{ chatId: "existing" }, { keyboardOpen: true }])(
    "已有会话或窄屏键盘展开时不展示示例 %j",
    async (props) => {
      await render({ layout: { compact: true, platform: "ios" }, ...props });
      expect(button("制定计划")).toBeUndefined();
    },
  );
});
