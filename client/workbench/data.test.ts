import { act, createElement, type ReactNode } from "react";
import { createRequire } from "node:module";
interface Root {
  render(node: ReactNode): void;
  unmount(): void;
}
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(container: Element): Root;
};
import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkbenchModel } from "./data";
import type { WorkbenchModel } from "./types";
import { browse } from "../project-tree/navigation";
import { createCatalog } from "../project-tree/catalog";
import {
  defaultWorkbenchState,
  readWorkbenchState,
  saveWorkbenchPreferences,
  saveWorkbenchMemory,
  removeWorkbenchMemory,
} from "../../shared/workbench/state";
import {
  readPersonalAI,
  setPersonalAIReference,
  saveWorkbenchSkill,
  toggleWorkbenchSkill,
} from "../../shared/workbench/ai";
import {
  listCreationPlans,
  executeCreationPlan,
  editCreationPlan,
  cancelCreationPlan,
} from "../../shared/workbench/operations";
import {
  readSearchStatus,
  searchWorkbenchHistory,
  indexWorkbenchSession,
  cancelWorkbenchIndex,
  clearWorkbenchIndex,
} from "../../shared/workbench/search";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}));
vi.mock("../project-tree/device", () => ({
  loadDevicePreferences: mocks.load,
  readDevicePreference: mocks.read,
  writeDevicePreference: mocks.write,
}));
let root: Root | undefined, dom: JSDOM | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  dom?.window.close();
  dom = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
async function setup(emptyProject = false) {
  vi.useFakeTimers();
  dom = new JSDOM("<div id='root'></div>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  mocks.load.mockResolvedValue(undefined);
  const catalog = createCatalog();
  catalog.hosts([
    { serverId: "pro", label: "Pro", status: "online" },
    { serverId: "mini", label: "Mini", status: "offline" },
  ]);
  catalog.restore();
  for (const serverId of ["pro", "mini"])
    catalog.update(serverId, {
      projects: [
        { serverId, projectId: "p", name: "Project " + serverId, root: "/project/" + serverId },
        ...(emptyProject && serverId === "pro"
          ? [{ serverId, projectId: "rd", name: "rd-team", root: "/rd-team" }]
          : []),
      ],
      workspaces: [
        {
          serverId,
          projectId: "p",
          id: "w",
          name: "Workspace " + serverId,
          cwd: "/workspace/" + serverId,
        },
      ],
      sessions: [
        { id: "same", workspaceId: "w", title: "Session " + serverId, updatedAt: "2026-10-24" },
      ],
    });
  catalog.connection(true);
  let saved = { ...defaultWorkbenchState(), revision: 5 };
  const responses = new Map<unknown, unknown>([
    [
      readPersonalAI,
      {
        root: "/ai",
        initialized: true,
        serverId: "pro",
        projectId: "p",
        workspaceId: "w",
        skills: [],
      },
    ],
    [listCreationPlans, []],
    [readSearchStatus, []],
    [searchWorkbenchHistory, { hits: [], coverage: [] }],
  ]);
  const rpc = vi.fn(async (contract: unknown, input: Record<string, unknown>) => {
    if (contract === readWorkbenchState) return saved;
    if (contract === saveWorkbenchPreferences) {
      saved = {
        ...saved,
        revision: saved.revision + 1,
        preferences: input.preferences as typeof saved.preferences,
      };
      return saved;
    }
    if (contract === saveWorkbenchMemory || contract === removeWorkbenchMemory) {
      saved = { ...saved, revision: saved.revision + 1 };
      return saved;
    }
    return responses.get(contract);
  });
  const refreshCatalog = vi.fn(async () => {});
  let model!: WorkbenchModel;
  function Harness() {
    model = useWorkbenchModel(
      { rpc } as never,
      { host: { id: "pro" } } as PluginScreenProps,
      catalog.read(),
      refreshCatalog,
    );
    return null;
  }
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(createElement(Harness)));
  return {
    get model() {
      return model;
    },
    async remount() {
      root = createRoot(document.getElementById("root")!);
      await act(async () => root!.render(createElement(Harness)));
    },
    rpc,
    catalog,
    responses,
    refreshCatalog,
    get saved() {
      return saved;
    },
    set saved(value) {
      saved = value;
    },
  };
}
it("唯一匹配的旧隐藏键恢复隐藏，其他项目仍可单独重命名", async () => {
  const h = await setup(true);
  const branches = () =>
    browse(h.catalog.read(), h.model.projects, h.model.preferences, "project").branches;
  const key = branches().find((branch) => branch.label === "rd-team")!.key;
  await act(async () => h.model.savePreferences({ hiddenProjects: [key] }));
  await act(async () => h.model.refresh());
  expect(branches().map((branch) => branch.label)).toEqual(["Project mini"]);
  const other = branches()[0]!.key;
  await act(async () => h.model.savePreferences({ projectNames: { [other]: "新名称" } }));
  expect(branches().find((branch) => branch.key === other)?.label).toBe("新名称");
  expect(branches().find((branch) => branch.key === key)).toBeUndefined();
});
it("persists Host order through the preference RPC and retains other preferences", async () => {
  const h = await setup();
  await act(async () => h.model.savePreferences({ hostOrder: ["mini", "pro"] }));
  expect(h.rpc).toHaveBeenCalledWith(saveWorkbenchPreferences, {
    revision: 5,
    preferences: { ...defaultWorkbenchState().preferences, hostOrder: ["mini", "pro"] },
  });
  expect(h.model.preferences.hostOrder).toEqual(["mini", "pro"]);
});
it("uses native projects for search groups and saves expanded legacy membership with group display settings", async () => {
  const h = await setup();
  const snapshot = h.catalog.read();
  snapshot.tree = {
    revision: 1,
    nodes: [
      {
        kind: "project",
        id: "merged",
        name: "Display alias",
        parentId: null,
        members: [
          { serverId: "pro", projectId: "p" },
          { serverId: "mini", projectId: "p" },
        ],
      },
    ],
  };
  h.saved = {
    ...h.saved,
    preferences: {
      ...h.saved.preferences,
      tabs: [{ id: "ops", name: "Operations", kind: "manual", projectIds: ["merged"] }],
    },
  };
  await act(async () => h.model.refresh());
  expect(h.model.projects.map((p) => p.name)).toEqual(["Project pro", "Project mini"]);
  const ids = h.model.projects.map((p) => p.id);
  expect(h.model.preferences.tabs[0]!.projectIds).toEqual(ids);
  await act(async () =>
    h.model.savePreferences({
      tabs: h.model.preferences.tabs.map((tab) => ({ ...tab, workspacesOnly: true })),
    }),
  );
  expect(h.saved.preferences.tabs[0]).toEqual({
    id: "ops",
    name: "Operations",
    kind: "manual",
    projectIds: ids,
    workspacesOnly: true,
  });
});
it("hydrates host catalog and device layout, and saves with the latest accepted revision", async () => {
  const h = await setup();
  expect(h.model.loading).toBe(false);
  expect(
    h.model.nativeProjects.map((p) => ({
      id: p.id,
      name: p.name,
      instances: p.instances,
      count: p.workspaceCount,
    })),
  ).toEqual([
    {
      id: JSON.stringify(["pro", "p"]),
      name: "Project pro",
      instances: [{ serverId: "pro", projectId: "p", path: "/project/pro", branch: undefined }],
      count: 1,
    },
    {
      id: JSON.stringify(["mini", "p"]),
      name: "Project mini",
      instances: [{ serverId: "mini", projectId: "p", path: "/project/mini", branch: undefined }],
      count: 1,
    },
  ]);
  expect(h.model.workspaces.map((w) => [w.serverId, w.id])).toEqual([
    ["pro", "w"],
    ["mini", "w"],
  ]);
  await act(async () => h.model.savePreferences({ pinnedWorkspaces: ["project"] }));
  expect(h.rpc).toHaveBeenCalledWith(
    saveWorkbenchPreferences,
    expect.objectContaining({ revision: 5 }),
  );
  await act(async () =>
    h.model.saveMemory({
      title: "Remember",
      body: "Reference",
      scope: "personal",
      confirmed: true,
      enabled: true,
    }),
  );
  expect(h.rpc).toHaveBeenCalledWith(
    saveWorkbenchMemory,
    expect.objectContaining({ revision: 6, confirmed: true }),
  );
  await act(async () => h.model.removeMemory("memory"));
  expect(h.rpc).toHaveBeenCalledWith(removeWorkbenchMemory, { id: "memory", revision: 7 });
});
it("serializes concurrent preference and pin writes and ignores a delayed poll older than a successful mutation", async () => {
  const h = await setup(),
    poll = deferred<unknown>(),
    firstSave = deferred<unknown>();
  const defaultRPC = h.rpc.getMockImplementation()!;
  let held = true;
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === readWorkbenchState) return poll.promise;
    if (contract === saveWorkbenchPreferences && held) {
      held = false;
      return firstSave.promise;
    }
    return defaultRPC(contract, input);
  });
  let refresh!: Promise<void>, first!: Promise<void>, second!: Promise<void>;
  await act(async () => {
    refresh = h.model.refresh();
    first = h.model.savePreferences({ hostOrder: ["mini", "pro"] });
    second = h.model.updatePinned!((pins) => ["pinned-ws", ...pins]);
  });
  // 乐观置顶立即生效，且不会因 savePreferences 正在进行而抛出 busy 错误。
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["pinned-ws"]);
  await act(async () => {
    const afterFirst = {
      ...h.saved,
      revision: 6,
      preferences: { ...h.saved.preferences, hostOrder: ["mini", "pro"] },
    };
    h.saved = afterFirst;
    firstSave.resolve(afterFirst);
    await Promise.all([first, second]);
  });
  await act(async () => {
    poll.resolve({ ...defaultWorkbenchState(), revision: 5 });
    await refresh;
  });
  const saves = h.rpc.mock.calls.filter(([contract]) => contract === saveWorkbenchPreferences);
  expect(saves.map(([, input]) => (input as { revision: number }).revision)).toEqual([5, 6]);
  expect(h.model.preferences.hostOrder).toEqual(["mini", "pro"]);
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["pinned-ws"]);
});

it("shares a single store and 15s poll per host, omitting readSearchStatus from periodic polls", async () => {
  const h = await setup();
  const initialSearchStatusCalls = h.rpc.mock.calls.filter(
    ([contract]) => contract === readSearchStatus,
  ).length;
  expect(initialSearchStatusCalls).toBe(0);
  expect(vi.getTimerCount()).toBe(1);
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(h.rpc.mock.calls.filter(([contract]) => contract === readSearchStatus).length).toBe(0);
  await act(async () => h.model.refresh());
  expect(h.rpc.mock.calls.filter(([contract]) => contract === readSearchStatus).length).toBe(0);
});

it("resets store state cleanly when switching host.id", async () => {
  vi.useFakeTimers();
  dom = new JSDOM("<div id='root'></div>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.load.mockResolvedValue(undefined);
  const catalog = createCatalog();
  catalog.hosts([
    { serverId: "pro", label: "Pro", status: "online" },
    { serverId: "mini", label: "Mini", status: "online" },
  ]);
  catalog.restore();
  catalog.connection(true);
  const stateA = {
    ...defaultWorkbenchState(),
    revision: 5,
    preferences: { ...defaultWorkbenchState().preferences, pinnedWorkspaces: ["ws-a"] },
  };
  const stateB = {
    ...defaultWorkbenchState(),
    revision: 1,
    preferences: { ...defaultWorkbenchState().preferences, pinnedWorkspaces: ["ws-b"] },
  };
  let activeHost = "pro";
  const rpc = vi.fn(async (contract: unknown) => {
    if (contract === readWorkbenchState) return activeHost === "pro" ? stateA : stateB;
    if (contract === readPersonalAI) return { root: "", initialized: false, skills: [] };
    if (contract === listCreationPlans || contract === readSearchStatus) return [];
    return undefined;
  });
  let model!: WorkbenchModel;
  function Harness({ hostId }: { hostId: string }) {
    model = useWorkbenchModel(
      { rpc } as never,
      { host: { id: hostId } } as PluginScreenProps,
      catalog.read(),
      async () => {},
    );
    return null;
  }
  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(createElement(Harness, { hostId: "pro" })));
  expect(model.preferences.pinnedWorkspaces).toEqual(["ws-a"]);
  activeHost = "mini";
  await act(async () => root!.render(createElement(Harness, { hostId: "mini" })));
  expect(model.preferences.pinnedWorkspaces).toEqual(["ws-b"]);
});
it("maps search and indexing results to full host addresses and marks offline history", async () => {
  const h = await setup();
  h.responses.set(searchWorkbenchHistory, {
    hits: [
      {
        serverId: "mini",
        workspaceId: "w",
        agentId: "same",
        title: "History",
        text: "needle body",
        seq: 9,
        epoch: "e",
        indexedAt: "2026-10-24",
      },
    ],
    coverage: [{ status: "ready" }],
  });
  const found = await h.model.search("needle", "session");
  expect(found.results).toEqual([
    expect.objectContaining({ serverId: "mini", workspaceId: "w", agentId: "same", stale: true }),
  ]);
  expect(found.coverage).toContain("1 个会话正文");
  const session = h.model.sessions[0]!;
  await act(async () => h.model.indexSession!(session));
  expect(h.rpc).toHaveBeenCalledWith(
    indexWorkbenchSession,
    expect.objectContaining({ serverId: "pro", workspaceId: "w", agentId: "same" }),
  );
});
it("maps index cancellation and clearing to each stored host/session address", async () => {
  const h = await setup();
  const statuses = [
    { serverId: "pro", workspaceId: "w", agentId: "a", title: "A", status: "queued", count: 0 },
    { serverId: "mini", workspaceId: "w", agentId: "b", title: "B", status: "ready", count: 3 },
  ];
  h.responses.set(readSearchStatus, statuses);
  await act(async () => h.model.refresh());
  await act(async () => h.model.cancelIndex!());
  expect(h.rpc).toHaveBeenCalledWith(cancelWorkbenchIndex, statuses[0]);
  expect(h.rpc).not.toHaveBeenCalledWith(cancelWorkbenchIndex, statuses[1]);
  await act(async () => h.model.clearSearchIndex!());
  expect(h.rpc).toHaveBeenCalledWith(clearWorkbenchIndex, statuses[0]);
  expect(h.rpc).toHaveBeenCalledWith(clearWorkbenchIndex, statuses[1]);
});
it("passes skill and creation-plan identifiers through public RPCs", async () => {
  const h = await setup(),
    personal = { root: "/ai", initialized: true, skills: [] };
  h.responses.set(saveWorkbenchSkill, personal);
  h.responses.set(toggleWorkbenchSkill, personal);
  h.responses.set(setPersonalAIReference, personal);
  await act(async () => h.model.setAIReference());
  expect(h.rpc).toHaveBeenCalledWith(setPersonalAIReference, { project: undefined });
  await act(async () =>
    h.model.saveSkill({ slug: "example", name: "Example", content: "Instructions" }),
  );
  expect(h.rpc).toHaveBeenCalledWith(saveWorkbenchSkill, {
    slug: "example",
    name: "Example",
    description: "Example",
    content: "Instructions",
  });
  await act(async () => h.model.toggleSkill("example", false));
  expect(h.rpc).toHaveBeenCalledWith(toggleWorkbenchSkill, { slug: "example", enabled: false });
  await act(async () => h.model.executePlan("plan", 4));
  expect(h.rpc).toHaveBeenCalledWith(executeCreationPlan, { id: "plan", revision: 4 });
  await act(async () => h.model.cancelPlan("plan", 5));
  expect(h.rpc).toHaveBeenCalledWith(cancelCreationPlan, { id: "plan", revision: 5 });
});
it("surfaces a failed refresh and recovers editability after the host returns", async () => {
  const h = await setup(),
    defaultRPC = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === readWorkbenchState) throw new Error("Host offline");
    return defaultRPC(contract, input);
  });
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(h.model.error).toContain("Host offline");
  expect(h.model.editable).toBe(false);
  h.rpc.mockImplementation(defaultRPC);
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(h.model.error).toBeUndefined();
  expect(h.model.editable).toBe(true);
});

it("keeps a failed write retryable without advancing the local revision", async () => {
  const h = await setup(),
    defaultRPC = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementationOnce(async () => {
    throw new Error("revision conflict");
  });
  await expect(h.model.savePreferences({ pinnedWorkspaces: ["stale"] })).rejects.toThrow(
    "revision conflict",
  );
  h.rpc.mockImplementation(defaultRPC);
  await act(async () => h.model.savePreferences({ pinnedWorkspaces: ["retry"] }));
  expect(h.rpc).toHaveBeenLastCalledWith(
    saveWorkbenchPreferences,
    expect.objectContaining({ revision: 5 }),
  );
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["retry"]);
});

it("returns cached metadata with explicit coverage when history Host is offline", async () => {
  const h = await setup(),
    original = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === searchWorkbenchHistory) throw new Error("offline");
    return original(contract, input);
  });
  const found = await h.model.search(h.model.projects[0]!.name, "all");
  expect(found.results.some((r) => r.kind === "project")).toBe(true);
  expect(found.coverage).toContain("正文搜索暂不可用");
});

it("releases polling timers over thirty mount/unmount cycles", async () => {
  const harness = await setup();
  for (let cycle = 0; cycle < 30; cycle++) {
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => root!.unmount());
    root = undefined;
    expect(vi.getTimerCount()).toBe(0);
    if (cycle < 29) await harness.remount();
  }
  const reads = harness.rpc.mock.calls.length;
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(harness.rpc).toHaveBeenCalledTimes(reads);
});

it("置顶变更排队保存并立即显示乐观结果，连续操作不互相冲突", async () => {
  const h = await setup(),
    defaultRPC = h.rpc.getMockImplementation()!,
    first = deferred<void>();
  let held = true;
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === saveWorkbenchPreferences && held) {
      held = false;
      await first.promise;
    }
    return defaultRPC(contract, input);
  });
  let a!: Promise<void>, b!: Promise<void>;
  await act(async () => {
    a = h.model.updatePinned!((pins) => ["a", ...pins]);
    b = h.model.updatePinned!((pins) => ["b", ...pins]);
  });
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["b", "a"]);
  await act(async () => {
    first.resolve();
    await Promise.all([a, b]);
  });
  const saves = h.rpc.mock.calls.filter(([contract]) => contract === saveWorkbenchPreferences);
  expect(saves.map(([, input]) => (input as { revision: number }).revision)).toEqual([5, 6]);
  expect(h.saved.preferences.pinnedWorkspaces).toEqual(["b", "a"]);
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["b", "a"]);
});

it("置顶保存遇到修订冲突时基于最新状态自动重试一次", async () => {
  const h = await setup(),
    defaultRPC = h.rpc.getMockImplementation()!;
  // 其他设备已置顶 remote 并推进修订号，本地仍持有旧修订号。
  h.saved = {
    ...h.saved,
    revision: 9,
    preferences: { ...h.saved.preferences, pinnedWorkspaces: ["remote"] },
  };
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === saveWorkbenchPreferences && (input as { revision: number }).revision !== 9)
      throw new Error("工作台已在其他设备更新，请刷新后重试。");
    return defaultRPC(contract, input);
  });
  await act(async () => h.model.updatePinned!((pins) => ["local", ...pins]));
  expect(h.saved.preferences.pinnedWorkspaces).toEqual(["local", "remote"]);
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["local", "remote"]);
});

it("置顶重试仍失败时回滚乐观结果并抛出错误", async () => {
  const h = await setup(),
    defaultRPC = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === saveWorkbenchPreferences) throw new Error("offline");
    return defaultRPC(contract, input);
  });
  await act(async () => {
    await expect(h.model.updatePinned!((pins) => ["x", ...pins])).rejects.toThrow("offline");
  });
  expect(h.model.preferences.pinnedWorkspaces).toEqual([]);
});

it("uses tiered polling: sidebar only polls readWorkbenchState and full mode upgrades immediately", async () => {
  vi.useFakeTimers();
  dom = new JSDOM("<div id='root'></div>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.load.mockResolvedValue(undefined);
  const catalog = createCatalog();
  catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
  catalog.restore();
  catalog.connection(true);
  const saved = { ...defaultWorkbenchState(), revision: 1 };
  const rpc = vi.fn(async (contract: unknown) => {
    if (contract === readWorkbenchState) return saved;
    if (contract === readPersonalAI) return { root: "/ai", initialized: true, skills: [] };
    if (contract === listCreationPlans || contract === readSearchStatus) return [];
    return undefined;
  });
  const count = (target: unknown) =>
    rpc.mock.calls.filter(([contract]) => contract === target).length;

  function Sidebar() {
    useWorkbenchModel(
      { rpc } as never,
      { host: { id: "pro" } } as PluginScreenProps,
      catalog.read(),
      async () => {},
      "sidebar",
    );
    return null;
  }
  function Full() {
    useWorkbenchModel(
      { rpc } as never,
      { host: { id: "pro" } } as PluginScreenProps,
      catalog.read(),
      async () => {},
      "full",
    );
    return null;
  }

  root = createRoot(document.getElementById("root")!);
  await act(async () => root!.render(createElement("div", null, createElement(Sidebar))));
  // 侧栏首次挂载：仅读 readWorkbenchState + readPersonalAI
  expect(count(readWorkbenchState)).toBe(1);
  expect(count(readPersonalAI)).toBe(1);
  expect(count(listCreationPlans)).toBe(0);
  expect(count(readSearchStatus)).toBe(0);

  // 后续 15s 轮询：仅读 readWorkbenchState
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(count(readWorkbenchState)).toBe(2);
  expect(count(readPersonalAI)).toBe(1);
  expect(count(listCreationPlans)).toBe(0);
  expect(count(readSearchStatus)).toBe(0);

  // 全屏订阅者挂载（保留同一 Sidebar 实例）：立即补拉全量（含 readPersonalAI / listCreationPlans）
  await act(async () =>
    root!.render(createElement("div", null, createElement(Sidebar), createElement(Full))),
  );
  expect(count(readWorkbenchState)).toBe(3);
  expect(count(readPersonalAI)).toBe(2);
  expect(count(listCreationPlans)).toBe(1);
  expect(count(readSearchStatus)).toBe(0);

  // 全屏打开期间的 15s 轮询包含 readPersonalAI + listCreationPlans，但不含 readSearchStatus
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(count(readWorkbenchState)).toBe(4);
  expect(count(readPersonalAI)).toBe(3);
  expect(count(listCreationPlans)).toBe(2);
  expect(count(readSearchStatus)).toBe(0);

  // 全屏卸载后仅剩侧栏：下一轮 15s 轮询自动退回仅 readWorkbenchState
  await act(async () => root!.render(createElement("div", null, createElement(Sidebar))));
  await act(async () => vi.advanceTimersByTimeAsync(15_000));
  expect(count(readWorkbenchState)).toBe(5);
  expect(count(readPersonalAI)).toBe(3);
  expect(count(listCreationPlans)).toBe(2);
  expect(count(readSearchStatus)).toBe(0);
});

it.each([" 编辑后\n🙂  ", ""])("修改方案只提交用户确认的提示词 %s", async (prompt) => {
  const h = await setup();
  const payload = {
    kind: "session",
    serverId: "pro",
    workspaceId: "w",
    name: "测试",
    provider: "codex/model",
    prompt: "旧",
  };
  h.responses.set(listCreationPlans, [{ id: "plan", revision: 3, payload, status: "pending" }]);
  await act(async () => h.model.refresh());
  await act(async () =>
    h.model.editPlan!(h.model.plans[0]!, { title: "测试", serverId: "pro", path: "", prompt }),
  );
  expect(h.rpc).toHaveBeenCalledWith(editCreationPlan, {
    id: "plan",
    revision: 3,
    payload: { ...payload, prompt: prompt || undefined },
  });
});
it("已保存或清空的参考项目不被旧读取覆盖", async () => {
  const h = await setup();
  const ai = { root: "/ai", initialized: true, skills: [] };
  const project = { id: "p", name: "本地", instances: [] };
  for (const next of [project, undefined]) {
    const old = deferred<unknown>();
    h.responses.set(readPersonalAI, old.promise);
    const refresh = h.model.refresh();
    h.responses.set(setPersonalAIReference, { ...ai, referenceProject: next });
    await act(async () => h.model.setAIReference(next));
    await act(async () => {
      old.resolve({ ...ai, referenceProject: next ? undefined : project });
      await refresh;
    });
    expect(h.model.ai.referenceProject).toEqual(next);
  }
});
it("最后一个订阅释放后重新挂载时不残留排队的乐观置顶", async () => {
  const h = await setup(),
    first = deferred<void>();
  const rpc = h.rpc.getMockImplementation()!;
  h.rpc.mockImplementationOnce(async (contract, input) => {
    await first.promise;
    return rpc(contract, input);
  });
  let saves!: Promise<void[]>;
  await act(async () => {
    saves = Promise.all(["a", "b"].map((key) => h.model.updatePinned!((pins) => [key, ...pins])));
  });
  await act(async () => root!.unmount());
  await act(async () => {
    first.resolve();
    await saves;
  });
  await h.remount();
  expect(h.saved.preferences.pinnedWorkspaces).toEqual(["a"]);
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["a"]);
});
it("移除项目遇到并发置顶只丢弃目标键并保留远端隐藏记录", async () => {
  const h = await setup(),
    rpc = h.rpc.getMockImplementation()!;
  h.saved = {
    ...h.saved,
    revision: 7,
    preferences: {
      ...h.saved.preferences,
      pinnedWorkspaces: ["A", "C", "B"],
      hiddenProjects: ["remote"],
    },
  };
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === saveWorkbenchPreferences && input.revision !== 7)
      throw new Error("工作台已在其他设备更新，请刷新后重试。");
    return rpc(contract, input);
  });
  await act(async () => h.model.updatePinned!((pins) => pins.filter((k) => k !== "B"), ["local"]));
  expect(h.saved.preferences).toMatchObject({
    pinnedWorkspaces: ["A", "C"],
    hiddenProjects: ["remote", "local"],
  });
});

it("第二次冲突后停止重试，显示配置 Host 最后保存的置顶", async () => {
  const h = await setup(),
    rpc = h.rpc.getMockImplementation()!;
  let attempts = 0;
  h.rpc.mockImplementation(async (contract, input) => {
    if (contract === saveWorkbenchPreferences) {
      attempts++;
      h.saved = {
        ...h.saved,
        revision: h.saved.revision + 1,
        preferences: { ...h.saved.preferences, pinnedWorkspaces: ["远端" + attempts] },
      };
      throw new Error("工作台已在其他设备更新，请刷新后重试。");
    }
    return rpc(contract, input);
  });
  await act(async () => {
    await expect(h.model.updatePinned!((pins) => ["本地", ...pins])).rejects.toThrow("其他设备");
  });
  expect(attempts).toBe(2);
  expect(h.model.preferences.pinnedWorkspaces).toEqual(["远端2"]);
});
it("正文模式只查询快照，不混入同名会话标题", async () => {
  const h = await setup();
  expect((await h.model.search("Session", "history")).results).toEqual([]);
  expect(h.rpc).toHaveBeenCalledWith(searchWorkbenchHistory, { query: "Session", limit: 30 });
});
