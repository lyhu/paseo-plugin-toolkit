import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { ShortcutEditor, useActivityShortcuts } from "./activity-shortcuts";

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock("./device", () => ({
  readDevicePreference: (key: string) => storage.get(key),
  writeDevicePreference: (key: string, value: string) => storage.set(key, value),
}));
vi.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  TextInput: "TextInput",
  Pressable: "Pressable",
}));

it("可清理已卸载页签的快捷键，拒绝重复，保存后重开，绑定失败只清除失败项", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const key = JSON.stringify(["local", "activity-shortcuts.v1"]);
  storage.set(
    key,
    JSON.stringify({ "activity.select.old.panel": "Mod+Alt+J", "activity.next": "Mod+Alt+N" }),
  );
  let tree!: ReactTestRenderer;
  function Editor() {
    const bindings = useActivityShortcuts("local", true);
    return (
      <ShortcutEditor
        tab={{ id: "projects", label: "项目" }}
        theme={{ colors: {} } as never}
        bindings={bindings}
      />
    );
  }
  const button = (index: number) =>
    tree.root.findAllByProps({ accessibilityRole: "button" })[index];
  const edit = (index: number, value: string) =>
    act(async () => tree.root.findAllByType("TextInput" as never)[index].props.onChangeText(value));
  const click = (index: number) => act(async () => button(index).props.onPress());
  try {
    await act(async () => {
      tree = create(<Editor />);
    });
    await click(0);
    await edit(0, "Alt+Mod+J");
    expect(button(1).props.disabled).toBe(true);
    await edit(3, "");
    expect(button(1).props.disabled).toBe(false);
    await click(1);
    expect(JSON.parse(storage.get(key)!)).toEqual({
      "activity.select.projects": "Alt+Mod+J",
      "activity.next": "Mod+Alt+N",
    });
    await act(async () => tree.unmount());
    await act(async () => {
      tree = create(<Editor />);
    });
    await click(0);
    expect(tree.root.findAllByType("TextInput" as never)[0].props.value).toBe("Alt+Mod+J");
    await edit(0, "");
    await click(0);
    expect(JSON.parse(storage.get(key)!)["activity.select.projects"]).toBe("Alt+Mod+J");
    await act(async () =>
      tree.root.findByType(ShortcutEditor).props.bindings.onShortcutError("activity.next"),
    );
    expect(tree.root.findByProps({ accessibilityRole: "alert" })).toBeDefined();
    expect(JSON.parse(storage.get(key)!)).toEqual({ "activity.select.projects": "Alt+Mod+J" });
  } finally {
    await act(async () => tree?.unmount());
    vi.unstubAllGlobals();
  }
});
