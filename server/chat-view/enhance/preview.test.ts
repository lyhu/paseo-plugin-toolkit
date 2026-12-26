import { expect, it, vi } from "vitest";
import { registerEnhance } from "./index";
import {
  enhancePromptRpc,
  previewEnhanceRpc,
  type EnhanceRequest,
} from "../../../shared/chat-view/enhance";

const { complete, profile } = vi.hoisted(() => ({
  complete: vi.fn(async (_messages: unknown) => "输出"),
  profile: {
    root: "/private-project",
    projectKind: "unknown",
    languages: [],
    packageManagers: [],
    frameworks: [],
    commands: {},
    hotspots: [],
    constraints: [],
    conventions: [],
    references: [
      { path: "README.md", excerpt: "示例" },
      { path: "AGENTS.md", excerpt: "keep" },
    ],
  },
}));
vi.mock("./probe", () => ({ collectEnvironmentProfile: async () => profile }));
vi.mock("./provider", () => ({ createProvider: () => ({ complete }) }));

it("预览只返回摘要，排除、只发草稿和过期确认都在主机执行", async () => {
  const handlers = new Map();
  const model = { baseUrl: "https://provider.invalid", model: "test", apiKey: "secret" };
  registerEnhance(
    { handle: (rpc: unknown, handle: unknown) => handlers.set(rpc, handle) } as never,
    async () => ({ enhanceEnabled: true }) as never,
    { resolve: () => model } as never,
  );
  const ctx = {
    paseo: {
      workspaces: { ref: () => ({ refresh: () => ({ workspaceDirectory: "/private-project" }) }) },
    },
  };
  const workspaceId = "w";
  const preview = await handlers.get(previewEnhanceRpc)({ workspaceId }, ctx);
  expect(preview.references[0]).toEqual({ path: "README.md", bytes: 6 });
  expect(preview.skipped).toEqual([]);
  expect(JSON.stringify(preview)).not.toMatch(/private-project|secret|示例|keep/);
  expect(complete).not.toHaveBeenCalled();
  const send = (draftOnly = false) =>
    handlers.get(enhancePromptRpc)(
      {
        raw: "草稿",
        workspaceId,
        preview: { fingerprint: preview.fingerprint, draftOnly, exclude: ["README.md"] },
      } satisfies EnhanceRequest,
      ctx,
    );
  await send();
  expect(JSON.stringify(complete.mock.calls[0])).toContain("keep");
  expect(JSON.stringify(complete.mock.calls[0])).not.toContain("示例");
  await send(true);
  expect(JSON.stringify(complete.mock.calls[1])).not.toMatch(/keep|示例|private-project/);
  model.model = "other";
  expect((await send()).reason.code).toBe("previewExpired");
  model.model = "test";
  // Agent 写文件导致的 Git 变更路径变化不使预览失效。
  profile.hotspots = [{ path: "src/new.ts", reason: "工作区已改动" }] as never;
  await send();
  expect(complete).toHaveBeenCalledTimes(3);
  profile.references[1]!.excerpt = "changed";
  expect((await send()).reason.code).toBe("previewExpired");
  expect(complete).toHaveBeenCalledTimes(3);
});
