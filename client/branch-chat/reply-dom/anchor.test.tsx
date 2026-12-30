import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";

const dom = vi.hoisted(() => ({
  viewport: { id: "viewport" } as unknown,
  release: vi.fn(),
  install: vi.fn(),
  update: vi.fn(),
}));
const directory = vi.hoisted(() => ({
  upsert: undefined as undefined | ((agent: { id: string; status: string }) => void),
}));

vi.mock("react-native", async () => {
  const React = await import("react");
  return {
    Platform: { OS: "web" },
    View: React.forwardRef(function View(_props: unknown, ref: React.Ref<unknown>) {
      React.useImperativeHandle(ref, () => ({}));
      return null;
    }),
  };
});
vi.mock("./dom", () => ({
  findAgentViewport: () => dom.viewport,
  installReplyBranchButtons: (...args: unknown[]) => {
    dom.install(...args);
    return dom.release;
  },
  updateReplyBranchOptions: (...args: unknown[]) => dom.update(...args),
  removeAllReplyBranchButtons: () => {},
}));
vi.mock("../../platform/paseo/agent-directory", () => ({
  observeAgents: (
    _paseo: unknown,
    handlers: { upsert: (agent: { id: string; status: string }) => void },
  ) => {
    directory.upsert = handlers.upsert;
    return () => {};
  },
}));
vi.mock("../../../shared/core/paseo-helpers", () => ({
  isAgentBusy: (agent: { status: string }) => agent.status === "running",
}));

import { createReplyBranch } from ".";

const theme = {
  colors: {
    statusDanger: "red",
    surface1: "#111",
    surface2: "#222",
    border: "#333",
    foreground: "#eee",
  },
  fontSize: { sm: 13 },
};

afterEach(() => {
  vi.clearAllMocks();
});

async function mountAnchor() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let Component!: (props: PluginComposerPillItemProps) => ReactNode;
  const client = {
    paseo: {},
    addComposerPillItem: vi.fn((item: { Component: typeof Component }) => {
      Component = item.Component;
      return () => {};
    }),
  };
  const domain = createReplyBranch(client as never);
  domain.setEnabled(true);
  const props = { agentId: "a-1", theme, host: { id: "local" } } as never;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<Component {...(props as PluginComposerPillItemProps)} />);
  });
  return { tree, domain };
}

it("会话运行状态变化时就地更新选项，不拆除注入（不打断进行中的分支）", async () => {
  const { tree, domain } = await mountAnchor();
  expect(dom.install).toHaveBeenCalledOnce();
  expect(dom.install.mock.calls[0]![0]).toBe(dom.viewport);
  expect(dom.install.mock.calls[0]![1]).toMatchObject({ sessionBusy: false, label: "Fork对话" });

  await act(async () => directory.upsert?.({ id: "a-1", status: "running" }));
  expect(dom.release).not.toHaveBeenCalled();
  expect(dom.install).toHaveBeenCalledOnce();
  expect(dom.update).toHaveBeenLastCalledWith(
    dom.viewport,
    expect.objectContaining({ sessionBusy: true }),
  );

  await act(async () => tree.unmount());
  expect(dom.release).toHaveBeenCalledOnce();
  await domain.dispose();
  vi.unstubAllGlobals();
});
