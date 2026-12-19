// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { NavigationView } from "./navigation-view";
import { navigationFixture } from "./navigation-fixture";
import { clearNavigationMemoryContext } from "./navigation-device";

const miniAgentRef = { hostId: "b", id: "1", title: "验证发布包" };
const aWsRef = { hostId: "a", id: "w1" };
const bWsRef = { hostId: "b", id: "w1" };
const bEmptyProjectRef = { hostId: "b", id: "empty" };

const { sample } = navigationFixture();

vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: () => null }));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({ children, onPress, disabled, accessibilityLabel }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        disabled,
        "aria-label": accessibilityLabel,
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  const View = ({ children }: any) => React.createElement("div", null, children);
  const ScrollView = ({ children }: any) => React.createElement("div", null, children);
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const TextInput = React.forwardRef(({ value, onChangeText, accessibilityLabel }: any, ref: any) =>
    React.createElement("input", {
      ref,
      "aria-label": accessibilityLabel,
      value: value ?? "",
      onChange: (e: any) => onChangeText?.(e.target.value),
    }),
  );
  return { Platform: { OS: "web" }, Pressable, View, ScrollView, Text, TextInput };
});

vi.mock("@getpaseo/plugin/client", () => ({
  useProjects: () => [bEmptyProjectRef],
  useWorkspaces: () => [aWsRef, bWsRef],
  useAgents: () => [miniAgentRef],
  getPaseoClient: (hostId: string) => ({
    agents: {
      list: async () => ({
        subscription: {
          release: vi.fn(),
          subscribe(observer: any) {
            const entries = sample.agents
              .filter((a) => a.hostId === hostId)
              .map((agent) => ({ agent }));
            observer.snapshot({ entries, pageInfo: { nextCursor: null } });
          },
        },
      }),
    },
  }),
}));

vi.mock("./device", () => ({
  readDevicePreference: () => null,
  writeDevicePreference: vi.fn(),
}));

const theme = {
  colors: {
    surface0: "#000",
    surface1: "#111",
    surface2: "#222",
    foreground: "#fff",
    foregroundMuted: "#999",
    border: "#333",
    accent: "#09f",
  },
} as any;

describe("NavigationView", () => {
  async function renderView() {
    clearNavigationMemoryContext();
    const { snapshot, projects, prefs } = navigationFixture();
    const navigation = {
      openProject: vi.fn(),
      openWorkspace: vi.fn(),
      openAgent: vi.fn(),
    };
    const client = { openScreen: vi.fn() } as any;
    const model = {
      hosts: snapshot.hosts.map((h) => ({ id: h.serverId, name: h.label, status: h.status })),
      projects,
      nativeProjects: projects,
      workspaces: [],
      sessions: [],
      preferences: prefs,
      memories: [],
      skills: [],
      plans: [],
      loading: false,
      editable: true,
      ai: { initialized: false, serverId: "a" },
      refresh: vi.fn(),
      savePreferences: vi.fn(),
      search: vi.fn(),
      setAIReference: vi.fn(),
      saveMemory: vi.fn(),
      removeMemory: vi.fn(),
      toggleSkill: vi.fn(),
      saveSkill: vi.fn(),
      executePlan: vi.fn(),
      cancelPlan: vi.fn(),
    } as any;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <NavigationView
          configurationHost="a"
          model={model}
          snapshot={snapshot}
          client={client}
          theme={theme}
          navigation={navigation as any}
          active={{ workspace: aWsRef as any, agent: null }}
          layout={{ compact: false, platform: "web" }}
          dismiss={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const clickButton = async (label: string) => {
      const btn = container.querySelector(
        `button[aria-label="${label}"]`,
      ) as HTMLButtonElement | null;
      expect(btn, `Expected button "${label}"`).not.toBeNull();
      await act(async () => {
        btn!.click();
      });
    };

    const search = async (text: string) => {
      const input = container.querySelector("input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          text,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const dispose = async () => {
      await act(async () => root.unmount());
      container.remove();
    };
    return { container, clickButton, navigation, search, dispose };
  }

  it("keeps matching ancestors in every mode and restores collapsed branches after search", async () => {
    const { container, clickButton, search, dispose } = await renderView();
    const branch = (name: string) =>
      container.querySelector(`button[aria-label="${name}"]`)?.parentElement;
    await clickButton("tom-product");
    expect(container.textContent).not.toContain("release");
    await search("验证发布包");
    expect(branch("tom-product")?.textContent).toContain("release");
    expect(branch("tom-product")?.textContent).toContain("验证发布包");
    expect(container.textContent).not.toContain("构建前端");
    await search("");
    expect(container.textContent).not.toContain("release");
    await search("web/main");
    expect(branch("tom-product")?.textContent).toContain("web/main");
    expect(container.textContent).not.toContain("api/main");
    await clickButton("Host");
    expect(branch("170")?.textContent).toContain("tom-product");
    expect(branch("170")?.textContent).toContain("web/main");
    expect(branch("mini")).toBeUndefined();
    await clickButton("名称");
    expect(branch("tom-product")?.textContent).toContain("web/main");
    await clickButton("分组");
    expect(branch("产品开发")?.textContent).toContain("web/main");
    expect(branch("产品开发")?.textContent).not.toContain("tom-product");
    expect(branch("维护")?.textContent).toContain("tom-product");
    expect(branch("开发机")).toBeUndefined();
    await search("tom 170");
    expect(branch("产品开发")?.textContent).not.toContain("release");
    expect(container.textContent).toContain("2 项结果");
    await search("blank");
    expect(branch("未分组")?.textContent).toContain("暂无工作区");
    await search("never-matches-anything");
    expect(container.textContent).toContain("没有匹配的结果");
    await dispose();
  });

  it("only shows the matched agent under its workspace and restores the original expansion", async () => {
    const { container, clickButton, search, dispose } = await renderView();
    await search("申请迁移");
    expect(container.textContent).toContain("api/main");
    expect(container.textContent).toContain("申请迁移");
    expect(container.textContent).not.toContain("接口文档");
    expect(container.textContent).not.toContain("web/main");
    expect(container.textContent).not.toContain("暂无工作区");
    await clickButton("清除");
    expect(container.textContent).not.toContain("申请迁移");
    expect(container.textContent).toContain("web/main");
    await dispose();
  });

  it("只为运行中的会话行显示不拦截点击的环绕边框", async () => {
    const { container, clickButton, navigation, dispose } = await renderView();
    await clickButton("运行中 3");
    const rings = container.querySelectorAll<SVGSVGElement>("svg[data-toolkit-running-border]");
    expect(rings).toHaveLength(3);
    for (const ring of rings) {
      expect(ring.closest("button")?.textContent).toMatch(/构建前端|验证发布包|检查路由/);
      expect(ring.getAttribute("aria-hidden")).toBe("true");
      expect(ring.style.pointerEvents).toBe("none");
    }
    await clickButton("验证发布包 · mini · tom-product · release");
    expect(navigation.openAgent).toHaveBeenCalledWith(miniAgentRef);
    await clickButton("待确认 1");
    expect(container.textContent).toContain("申请迁移");
    expect(container.querySelector("svg[data-toolkit-running-border]")).toBeNull();
    await dispose();
  });

  it("filters live running agents, opens exact host-scoped ref, and resets to all projects", async () => {
    const { container, clickButton, navigation, dispose } = await renderView();
    expect(container.textContent).not.toContain("空闲");
    expect(container.querySelector('button[aria-label="docs · ○ 空闲"]')?.textContent).toBe("1");
    expect(container.textContent).not.toContain("idle");
    expect(container.textContent).toContain("待确认 +1");
    await clickButton("运行中 3");
    expect(
      container.querySelector('button[aria-label="tom-product"]')?.parentElement?.textContent,
    ).toContain("验证发布包");
    expect(container.textContent).not.toContain("api/main");
    expect(container.textContent).not.toContain("申请迁移");
    await clickButton("定位当前");
    expect(container.textContent).toContain("清除条件并定位");
    await clickButton("清除条件并定位");
    expect(container.textContent).toContain("archive");
    await clickButton("运行中 3");
    await clickButton("Host");
    expect(
      container.querySelector('button[aria-label="mini"]')?.parentElement?.textContent,
    ).toContain("验证发布包");
    await clickButton("验证发布包 · mini · tom-product · release");
    expect(navigation.openAgent).toHaveBeenCalledTimes(1);
    expect(navigation.openAgent.mock.calls[0]![0]).toBe(miniAgentRef);

    await clickButton("全部项目 7");
    expect(container.textContent).toContain("blank");
    expect(container.textContent).toContain("archive");

    // 离线工作区按钮禁用，点击不触发导航
    const offlineBtn = container.querySelector(
      'button[aria-label="backup · lab"]',
    ) as HTMLButtonElement | null;
    expect(offlineBtn?.disabled).toBe(true);

    await dispose();
  });
});
