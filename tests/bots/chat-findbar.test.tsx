import { afterEach, describe, expect, it, vi } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { FindBar } from "../../client/bots/chat/FindBar";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  TextInput: "TextInput",
  ActivityIndicator: "ActivityIndicator",
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: "Icon" }));
vi.mock("../../client/bots/native", () => ({
  CONTENT_MAX_WIDTH: 820,
  nativeTokens: () => ({ dark: true, borderAccent: "#444" }),
  useHover: () => ({ hovered: false, hoverProps: {} }),
}));
vi.mock("../../client/bots/i18n", () => ({
  translate: (...args: unknown[]) => args[0],
  useI18n: () => ({ locale: "en" }),
  useT: () => (text: string) => text,
}));
vi.mock("../../client/bots/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));

let root: ReactTestRenderer | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

async function mount(contentWidth: number | undefined) {
  await act(async () => {
    root = create(
      <FindBar
        colors={
          {
            surface0: "#000",
            surface2: "#111",
            foreground: "#fff",
            foregroundMuted: "#aaa",
          } as never
        }
        query=""
        position={0}
        total={0}
        busy={false}
        contentWidth={contentWidth}
        onQuery={() => {}}
        onOlder={() => {}}
        onNewer={() => {}}
        onClose={() => {}}
      />,
    );
  });
  const tree = root!.toJSON() as unknown as {
    props: { style: Record<string, unknown> };
    children: { props: { style: Record<string, unknown> } }[];
  };
  return tree;
}

describe("FindBar floating layout", () => {
  it("floats above the stream instead of taking a row in the column", async () => {
    const tree = await mount(1200);
    expect(tree.props.style.position).toBe("absolute");
    expect(tree.props.style.left).toBe(0);
    expect(tree.props.style.right).toBe(0);
    expect(tree.props.style.zIndex).toBeGreaterThan(0);
    expect(tree.props.style.borderBottomWidth).toBeUndefined();
    expect(tree.props.style.backgroundColor).toBeUndefined();
  });

  it("caps its width and narrows with the host content width", async () => {
    const wide = await mount(1200);
    expect(wide.children[0]!.props.style.maxWidth).toBe(480);
    await act(async () => root!.unmount());
    root = undefined;
    const narrow = await mount(360);
    expect(narrow.children[0]!.props.style.maxWidth).toBe(360);
  });
});
