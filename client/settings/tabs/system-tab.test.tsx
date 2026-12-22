// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SystemTab } from "./system-tab";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};

const rpcState = vi.hoisted(() => ({
  readResult: {
    status: "error",
    version: "0.19.0",
    error: "Paseo 0.19.0 比已支持的 0.18.x 更新，尚未验证，未修改任何文件。",
  } as Record<string, unknown>,
  applyError: null as Error | null,
}));

vi.mock("../../i18n", () => ({ tr: (key: string) => key }));
vi.mock("@getpaseo/plugin/client", () => ({
  useRpc: (spec: { id?: string }) => {
    if (String(spec).includes("apply") || spec?.id?.includes("apply")) {
      return async () => {
        if (rpcState.applyError) throw rpcState.applyError;
        return { ...rpcState.readResult, status: "applied", error: undefined };
      };
    }
    return async () => rpcState.readResult;
  },
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  SettingsCard: "div",
  SettingsSection: "div",
  SettingsSwitch: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange(value: boolean): void;
  }) => <button onClick={() => onValueChange(!value)}>{label}</button>,
}));
vi.mock("react-native", () => ({
  View: "div",
  Text: "span",
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1 },
}));

describe("SystemTab", () => {
  it("renders detected Paseo version and detailed highlight error message", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const updateChat = vi.fn();
    const node = document.createElement("main");
    const root = createRoot(node);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <SystemTab
            theme={
              {
                colors: {
                  foreground: "#111",
                  foregroundMuted: "#666",
                  surface1: "#f5f5f5",
                  surface2: "#eee",
                  border: "#ddd",
                  accent: "#3b82f6",
                  statusDanger: "#dc2626",
                },
              } as never
            }
            host={{ id: "h1", label: "Local" } as never}
            chatSettings={{ botsEnabled: true, quickQuestionsEnabled: true, saving: false }}
            highlightSettings={{ automatic: true, saving: false }}
            onUpdateChatSettings={updateChat}
            onUpdateHighlightSettings={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(node.textContent).toContain("Paseo 0.19.0");
    expect(node.textContent).toContain("尚未验证，未修改任何文件");
    const bots = [...node.querySelectorAll("button")].find(
      (button) => button.textContent === "启用机器人 [Host]",
    );
    await act(async () => bots!.click());
    expect(updateChat).toHaveBeenCalledExactlyOnceWith({ botsEnabled: false });
    await act(async () => root.unmount());
  });
});
