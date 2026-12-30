import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MarkdownFindPanel } from "../../client/markdown-find/MarkdownFindPanel";

const mocked = vi.hoisted(() => ({
  find: null as null | (() => void),
  escape: null as null | (() => void),
  apply: vi.fn(() => 4),
  clear: vi.fn(),
  focus: vi.fn(),
  focused: vi.fn(() => true),
}));

vi.mock("react-native", async () => {
  const React = await import("react");
  return {
    Platform: { OS: "web" },
    View: React.forwardRef((props: Record<string, unknown>, ref) =>
      React.createElement("View", { ...props, ref }),
    ),
    Text: "Text",
    Pressable: "Pressable",
    TextInput: "TextInput",
  };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useFileText: () => ({ status: "ready", text: "# Invoice\n\nAn invoice" }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  Loading: "Loading",
  Markdown: "Markdown",
  ScrollView: "ScrollView",
}));
vi.mock("../../client/platform/i18n", () => ({ useLocale: () => "en-US" }));
vi.mock("../../client/bots/i18n", () => ({
  translate: (_locale: string, source: string, values?: Record<string, unknown>) =>
    source.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) =>
      values && name in values ? String(values[name]) : match,
    ),
}));
vi.mock("../../client/platform/web", () => ({
  listenForFind: (onFind: () => void) => {
    mocked.find = onFind;
    return () => {
      mocked.find = null;
    };
  },
}));
vi.mock("../../client/markdown-find/find-web", () => ({
  applyMarkdownFind: mocked.apply,
  clearMarkdownFind: mocked.clear,
  focusMarkdownFindRoot: mocked.focus,
  listenForMarkdownEscape: (onEscape: () => void) => {
    mocked.escape = onEscape;
    return () => {
      mocked.escape = null;
    };
  },
  markdownFindIsFocused: mocked.focused,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
let root: ReactTestRenderer | undefined;

beforeEach(() => vi.clearAllMocks());
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

it("opens through the find shortcut, counts and steps matches, then closes with Escape", async () => {
  const colors = {
    surface0: "#fff",
    surface1: "#f5f5f5",
    surface2: "#eee",
    border: "#ddd",
    foreground: "#111",
    foregroundMuted: "#777",
  };
  const panelProps = {
    file: {},
    theme: { colors },
    layout: { compact: false },
  } as unknown as Parameters<typeof MarkdownFindPanel>[0];
  await act(async () => {
    root = create(<MarkdownFindPanel {...panelProps} />, {
      createNodeMock: () => ({ focus: vi.fn() }),
    });
  });
  expect(mocked.focus).toHaveBeenCalled();
  expect(root!.root.findAllByType("TextInput" as never)).toHaveLength(0);

  await act(async () => mocked.find?.());
  const input = root!.root.findByType("TextInput" as never);
  await act(async () => input.props.onChangeText("invoice"));
  expect(mocked.apply).toHaveBeenLastCalledWith(
    expect.anything(),
    "invoice",
    0,
    expect.stringContaining("paseo-markdown-find"),
    expect.objectContaining(colors),
  );
  expect(JSON.stringify(root!.toJSON())).toContain("1 of 4");

  await act(async () =>
    root!.root.findByProps({ accessibilityLabel: "Next match" }).props.onPress(),
  );
  expect(mocked.apply).toHaveBeenLastCalledWith(
    expect.anything(),
    "invoice",
    1,
    expect.anything(),
    expect.anything(),
  );
  expect(JSON.stringify(root!.toJSON())).toContain("2 of 4");

  await act(async () => mocked.escape?.());
  expect(root!.root.findAllByType("TextInput" as never)).toHaveLength(0);
  expect(mocked.clear).toHaveBeenCalled();
});
