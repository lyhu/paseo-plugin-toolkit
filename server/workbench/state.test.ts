import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createWorkbenchStateStore, registerWorkbenchState } from "./state";
import {
  OUTDATED_CLIENT_ERROR,
  defaultWorkbenchState,
  saveWorkbenchPreferences,
} from "../../shared/workbench/state";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
it("persists preferences and memories, rejects stale revisions and leaves corrupt files intact", () => {
  const root = mkdtempSync(join(tmpdir(), "workbench-state-"));
  roots.push(root);
  const store = createWorkbenchStateStore(root);
  const changed = store.update(0, (state) => ({
    ...state,
    preferences: {
      ...state.preferences,
      pinnedWorkspaces: ['["host","workspace"]'],
      hostOrder: ["host-b", "host-a"],
      tabs: [
        {
          id: "custom",
          name: "Custom",
          kind: "manual",
          projectOrder: ["second", "first"],
          workspacesOnly: true,
        },
      ],
    },
  }));
  expect(changed.revision).toBe(1);
  expect(createWorkbenchStateStore(root).read()).toEqual(changed);
  expect(() => store.update(0, (state) => state)).toThrow("其他设备");
  const updated = store.update(1, (state) => ({
    ...state,
    memories: [
      {
        id: "memory",
        title: "Title",
        body: "Reference",
        scope: "personal",
        confirmed: false,
        enabled: false,
        updatedAt: "2026-10-24",
      },
    ],
  }));
  expect(updated.memories[0]?.confirmed).toBe(false);
  expect(() =>
    store.update(2, (state) => ({ ...state, memories: [{ ...state.memories[0]!, body: "" }] })),
  ).toThrow();
  expect(store.read().revision).toBe(2);
  writeFileSync(join(root, "toolkit", "workbench", "state.json"), "corrupt");
  expect(() => store.read()).toThrow();
});

it("迁移旧收藏时保留离线项目和手工分组，空收藏不生成分组", () => {
  for (const favorites of [[], ["offline", "other"]]) {
    const root = mkdtempSync(join(tmpdir(), "legacy-workbench-"));
    roots.push(root);
    const store = createWorkbenchStateStore(root);
    const state = store.update(0, (state) => state);
    const custom = { id: "favorites", name: "自定义", kind: "manual" };
    writeFileSync(
      join(root, "toolkit", "workbench", "state.json"),
      JSON.stringify({
        ...state,
        preferences: { tabs: [custom], favorites, focusTasks: [] },
      }),
    );
    const fresh = createWorkbenchStateStore(root);
    const expected = {
      tabs: favorites.length
        ? [{ id: "favorites-2", name: "原收藏", kind: "manual", projectIds: favorites }, custom]
        : [custom],
      pinnedWorkspaces: [],
      focusTasks: [],
    };
    expect(fresh.read().preferences).toEqual(expected);
    fresh.update(1, (state) => state);
    expect(createWorkbenchStateStore(root).read().preferences).toEqual(expected);
  }
});

it("旧客户端提交收藏偏好时返回可读的升级提示且不改写存档", () => {
  const root = mkdtempSync(join(tmpdir(), "workbench-outdated-"));
  roots.push(root);
  vi.stubEnv("PASEO_HOME", root);
  try {
    const handlers = new Map<unknown, (input: any) => unknown>();
    const store = registerWorkbenchState({
      handle: (contract: unknown, handler: (input: any) => unknown) =>
        handlers.set(contract, handler),
    } as never);
    const legacy = {
      revision: 0,
      preferences: {
        tabs: [{ id: "favorites", name: "收藏", kind: "favorites" }],
        favorites: ["p"],
        focusTasks: [],
      },
    };
    const input = saveWorkbenchPreferences.input.parse(legacy);
    expect(() => handlers.get(saveWorkbenchPreferences)!(input)).toThrow(OUTDATED_CLIENT_ERROR);
    expect(store.read().revision).toBe(0);
    const current = saveWorkbenchPreferences.input.parse({
      revision: 0,
      preferences: defaultWorkbenchState().preferences,
    });
    expect(handlers.get(saveWorkbenchPreferences)!(current)).toMatchObject({ revision: 1 });
  } finally {
    vi.unstubAllEnvs();
  }
});
