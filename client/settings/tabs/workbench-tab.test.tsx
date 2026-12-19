// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { WorkbenchTab } from "./workbench-tab";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};

vi.mock("../../i18n", () => ({ tr: (key: string) => key }));
vi.mock("../../project-tree/navigation-device", () => ({
  readSidebarTrial: () => false,
  subscribeSidebarTrial: () => () => {},
  writeSidebarTrial: vi.fn(),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  SettingsCard: "div",
  SettingsSection: "div",
  SettingsSwitch: () => null,
  SettingsRow: ({ label, children }: { label: string; children?: ReactNode }) => (
    <div>
      <label>{label}</label>
      {children}
    </div>
  ),
}));
vi.mock("react-native", () => ({
  View: "div",
  Text: "span",
  StyleSheet: { hairlineWidth: 1 },
  TextInput: ({
    value,
    editable,
    onChangeText,
    onBlur,
  }: {
    value: string;
    editable: boolean;
    onChangeText: (v: string) => void;
    onBlur: () => void;
  }) =>
    createElement("input", {
      disabled: !editable,
      value,
      onChange: (e) => onChangeText(e.currentTarget.value),
      onBlur,
    }),
}));

describe("WorkbenchTab", () => {
  it("labels viewName as Host scope and syncs controlled input when viewName prop updates", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const node = document.createElement("main");
    const root = createRoot(node);
    const props = {
      theme: {
        colors: {
          foreground: "#111",
          foregroundMuted: "#666",
          border: "#ddd",
          surface1: "#fff",
          surface2: "#eee",
          statusDanger: "#dc2626",
        },
      } as never,
      hostId: "h1",
      enabled: true,
      viewName: "初始名称",
      saving: false,
      onUpdate: vi.fn(),
    };
    await act(async () => root.render(<WorkbenchTab {...props} />));
    expect(node.querySelector("label")?.textContent).toBe("左侧导航视图名称 [Host]");
    expect(node.querySelector("input")?.value).toBe("初始名称");
    await act(async () => root.render(<WorkbenchTab {...props} viewName="远端新名称" />));
    expect(node.querySelector("input")?.value).toBe("远端新名称");
    await act(async () => root.unmount());
  });
});
