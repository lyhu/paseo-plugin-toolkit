import { afterEach, describe, expect, it } from "vitest";
import {
  claimActivityRoute,
  hydrateActivityRoutes,
  parseActivityRoutes,
  planBotsRestore,
  planProjectsRestore,
  readActivityRouteState,
  rememberActivityRoute,
  resetActivityRoutesForTest,
  resolveActivityOwner,
  sanitizeScreenRoute,
  workspaceRecency,
} from "./routes";

afterEach(() => resetActivityRoutesForTest());

describe("归属声明与记忆", () => {
  it("以最后一个有效声明为准，撤销只生效一次", () => {
    const first = claimActivityRoute("bots", {
      screenId: "bot-chat",
      params: { botId: "a", chatId: "c1", draftId: "d", prompt: "hi" },
    });
    expect(readActivityRouteState().claimed).toBe("bots");
    expect(readActivityRouteState().routes.bots).toEqual({
      screenId: "bot-chat",
      params: { botId: "a", chatId: "c1" },
    });
    const second = claimActivityRoute("other");
    expect(readActivityRouteState().claimed).toBe("other");
    second();
    second();
    expect(readActivityRouteState().claimed).toBe("bots");
    first();
    expect(readActivityRouteState().claimed).toBeNull();
  });

  it("相同记忆不重复发布，冷启动补齐时本窗口记忆优先", () => {
    rememberActivityRoute("projects", { hostId: "h", id: "w1" });
    const before = readActivityRouteState();
    rememberActivityRoute("projects", { hostId: "h", id: "w1" });
    expect(readActivityRouteState()).toBe(before);
    hydrateActivityRoutes({
      projects: { hostId: "h", id: "old" },
      bots: { screenId: "bots", params: {} },
    });
    expect(readActivityRouteState().routes).toEqual({
      projects: { hostId: "h", id: "w1" },
      bots: { screenId: "bots", params: {} },
    });
  });

  it("解析持久化记忆时丢弃无效字段与一次性参数", () => {
    expect(parseActivityRoutes("not json")).toEqual({});
    expect(
      parseActivityRoutes(
        JSON.stringify({
          projects: { hostId: "h", id: "" },
          bots: { screenId: "bot-chat", params: { botId: "a", draftId: "x", n: 1 } },
        }),
      ),
    ).toEqual({ bots: { screenId: "bot-chat", params: { botId: "a" } } });
    expect(sanitizeScreenRoute({ screenId: "s", params: { chatTitle: "t", a: "b" } })).toEqual({
      screenId: "s",
      params: { a: "b" },
    });
  });
});

describe("归属判定", () => {
  const available = ["idol-bot.navigation", "bots", "projects"];
  it("可见内容的声明优先，其次工作区路由，都没有时未知", () => {
    expect(
      resolveActivityOwner({ claimed: "bots", extension: undefined, workspace: {}, available }),
    ).toBe("bots");
    expect(
      resolveActivityOwner({
        claimed: null,
        extension: "idol-bot.navigation",
        workspace: {},
        available,
      }),
    ).toBe("idol-bot.navigation");
    expect(
      resolveActivityOwner({ claimed: null, extension: undefined, workspace: {}, available }),
    ).toBe("projects");
    expect(
      resolveActivityOwner({ claimed: null, extension: undefined, workspace: null, available }),
    ).toBeNull();
    // 机器人关闭后不再有 bots 页签，声明视为未知。
    expect(
      resolveActivityOwner({
        claimed: "bots",
        extension: undefined,
        workspace: null,
        available: ["projects"],
      }),
    ).toBeNull();
  });
});

describe("恢复计划", () => {
  const ws = (hostId: string, id: string) => ({ hostId, id, key: `${hostId}:${id}` });

  it("项目优先恢复记忆的工作区，失效或离线时取最近活跃的可达工作区", () => {
    const workspaces = [ws("remote", "r1"), ws("local", "l1"), ws("local", "l2")];
    const online = new Set(["remote"]);
    expect(
      planProjectsRestore({
        memory: { hostId: "local", id: "l2" },
        workspaces,
        onlineHosts: online,
        localHostId: "local",
      }),
    ).toBe(workspaces[2]);
    expect(
      planProjectsRestore({
        memory: { hostId: "local", id: "gone" },
        workspaces,
        onlineHosts: online,
        localHostId: "local",
      }),
    ).toBe(workspaces[0]);
    expect(
      planProjectsRestore({
        memory: { hostId: "remote", id: "r1" },
        workspaces,
        onlineHosts: new Set(),
        localHostId: "local",
      }),
    ).toBe(workspaces[1]);
    expect(
      planProjectsRestore({
        memory: undefined,
        workspaces: [],
        onlineHosts: online,
        localHostId: "local",
      }),
    ).toBeNull();
  });

  it("最近活跃时间依次取最后提问、状态变化与创建时间", () => {
    expect(
      workspaceRecency({ lastPromptAt: "2026-01-02T00:00:00Z", createdAt: "2026-01-01" }),
    ).toBe(Date.parse("2026-01-02T00:00:00Z"));
    expect(workspaceRecency({ statusEnteredAt: null, createdAt: null })).toBe(0);
  });

  it("机器人依次恢复记忆页面、侧栏选中会话与机器人首页", () => {
    const bots = [
      { id: "a", name: "甲" },
      { id: "b", name: "乙", archived: true },
    ];
    const newDraftId = () => "draft";
    expect(
      planBotsRestore({
        memory: { screenId: "bot-chat", params: { botId: "a", chatId: "c", title: "t" } },
        bots,
        selection: null,
        newDraftId,
      }),
    ).toEqual({ screenId: "bot-chat", params: { botId: "a", chatId: "c", title: "t" } });
    expect(
      planBotsRestore({
        memory: { screenId: "bot-chat", params: { botId: "a" } },
        bots,
        selection: null,
        newDraftId,
      }),
    ).toEqual({ screenId: "bot-chat", params: { botId: "a", draftId: "draft" } });
    expect(
      planBotsRestore({
        memory: { screenId: "bot-library", params: {} },
        bots,
        selection: null,
        newDraftId,
      }),
    ).toEqual({ screenId: "bot-library", params: {} });
    expect(
      planBotsRestore({
        memory: { screenId: "bot-chat", params: { botId: "b", chatId: "c" } },
        bots,
        selection: { botId: "a", chatId: "c2" },
        newDraftId,
      }),
    ).toEqual({ screenId: "bot-chat", params: { botId: "a", title: "甲", chatId: "c2" } });
    expect(
      planBotsRestore({
        memory: undefined,
        bots,
        selection: { botId: "b", chatId: null },
        newDraftId,
      }),
    ).toEqual({ screenId: "bots" });
  });
});
