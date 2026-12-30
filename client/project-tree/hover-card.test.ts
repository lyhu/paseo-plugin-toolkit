// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  createHoverCard,
  agoText,
  computeHoverCardPosition,
  formatCreated,
  sessionContent,
  summarySections,
  workspaceContent,
  type WorkspaceSummary,
} from "./hover-card";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ copyText: vi.fn() }));

const now = new Date(2026, 11, 23, 12, 0).getTime();
const base: WorkspaceSummary = {
  name: "release",
  project: "tom-product",
  host: "mini",
  online: true,
  path: "/b/tom/release",
  sessions: { total: 0, running: 0 },
};
const text = (sections: ReturnType<typeof summarySections>) =>
  sections.map((rows) =>
    rows.map((row) => `${row.label}: ${row.parts.map((part) => part.text).join(" ")}`),
  );

describe("summarySections", () => {
  it("完整摘要分为 Git 与元信息两段", () => {
    const sections = summarySections(
      {
        ...base,
        branch: "release/2.1",
        aheadBehind: { ahead: 2, behind: 0 },
        diffStat: { additions: 12, deletions: 3 },
        paseoWorktree: true,
        pullRequest: {
          number: 128,
          title: "修复登录",
          state: "OPEN",
          isMerged: false,
          checksStatus: "success",
        },
        sessions: { total: 3, running: 1 },
        createdAt: new Date(2026, 11, 20, 14, 32).toISOString(),
        lastActiveAt: new Date(now - 3 * 3_600_000).toISOString(),
      },
      now,
    );
    expect(text(sections)).toEqual([
      [
        "分支: release/2.1 ↑2 ↓0 +12 −3",
        "PR: #128 修复登录 · 打开中 ✓ 检查通过",
        "类型: Paseo 工作树",
        "路径: /b/tom/release",
      ],
      ["会话: 3 个 · 1 个运行中", "创建: 12-20 14:32 · 2d 前", "最后交互: 3h 前"],
    ]);
    expect(sections[0]![3]!.keepEnd).toBe(true);
    expect(sections[0]![3]!.copy).toEqual({ text: "/b/tom/release", label: "复制路径" });
  });

  it("缺失的字段整行省略；无行数统计时用未提交标记", () => {
    expect(text(summarySections({ ...base, branch: "main", isDirty: true }, now))).toEqual([
      ["分支: main 有未提交改动", "路径: /b/tom/release"],
      ["会话: 暂无会话"],
    ]);
    expect(text(summarySections({ ...base, worktreeSlug: "feat" }, now))[0]).toContain(
      "类型: 工作树",
    );
    expect(text(summarySections({ ...base, paseoWorktree: false }, now))[0]).toContain(
      "类型: 项目主目录",
    );
  });
});

describe("workspaceContent / sessionContent", () => {
  it("工作区副标题为项目 · 机器，离线时追加标记", () => {
    expect(workspaceContent(base, now).subtitle).toBe("tom-product · mini");
    expect(workspaceContent({ ...base, online: false }, now).subtitle).toBe(
      "tom-product · mini · 离线",
    );
  });

  it("会话卡片：模型信息作副标题，状态明细仅在有值时出现，ID 可复制", () => {
    const content = sessionContent(
      {
        id: "a1b2c3d4-e5f6",
        title: "你好，你是谁？",
        status: { label: "运行中", color: "#09f" },
        provider: "claude",
        model: "claude-opus-4",
        thinking: "high",
        mode: "计划",
        pendingPermissions: 2,
        lastError: "Rate limit exceeded",
        backgroundCount: 3,
        context: { used: 80_000, max: 100_000 },
        createdAt: new Date(2026, 11, 8, 12, 45).toISOString(),
        lastUserMessageAt: new Date(now - 2 * 3_600_000).toISOString(),
        lastActiveAt: new Date(now - 30_000).toISOString(),
      },
      now,
    );
    expect(content.subtitle).toBe("Claude · claude-opus-4 · 思考 high · 计划");
    expect(text(content.sections)).toEqual([
      ["待确认: 2 个权限请求", "错误: Rate limit exceeded", "后台任务: 3 个", "上下文: 已用 80%"],
      ["创建: 12-08 12:45 · 14d 前", "最后输入: 2h 前", "最后更新: 刚刚", "ID: a1b2c3d4"],
    ]);
    const [state, meta] = content.sections;
    expect(state![1]!.lines).toBe(2);
    expect(state![3]!.parts[0]!.tone).toBe("warning");
    expect(meta![3]!.copy).toEqual({ text: "a1b2c3d4-e5f6", label: "复制 agentId" });
  });

  it("空闲会话只有时间与 ID 段，缺少模型信息时不显示副标题", () => {
    const content = sessionContent({ id: "x1", title: "t" }, now);
    expect(content.subtitle).toBeUndefined();
    expect(text(content.sections)).toEqual([["ID: x1"]]);
  });
});

describe("时间格式", () => {
  it("创建时间同年省略年份，跨年显示年份", () => {
    expect(formatCreated(new Date(2026, 0, 5, 9, 3).toISOString(), now)).toBe("01-05 09:03");
    expect(formatCreated(new Date(2025, 11, 31, 23, 59).toISOString(), now)).toBe(
      "2025-12-31 23:59",
    );
    expect(formatCreated("bad", now)).toBeUndefined();
  });

  it("相对时间带「前」，不足一分钟显示刚刚", () => {
    expect(agoText(new Date(now - 10_000).toISOString(), now)).toBe("刚刚");
    expect(agoText(new Date(now - 5 * 60_000).toISOString(), now)).toBe("5m 前");
    expect(agoText(undefined, now)).toBeUndefined();
  });
});

it("悬停等待期间或卡片显示后关闭开关，均不保留浮层", () => {
  vi.useFakeTimers();
  let enabled = true;
  const card = createHoverCard({ isEnabled: () => enabled });
  const anchor = document.createElement("div");
  card.setColors({
    surface: "white",
    foreground: "black",
    border: "gray",
    muted: "gray",
    success: "green",
    warning: "orange",
    danger: "red",
  });
  card.register("workspace", () => workspaceContent(base, now));
  try {
    card.enter("workspace", anchor);
    enabled = false;
    vi.advanceTimersByTime(500);
    expect(card.visibleKey).toBeNull();
    enabled = true;
    card.enter("workspace", anchor);
    vi.advanceTimersByTime(500);
    expect(card.visibleKey).toBe("workspace");
    enabled = false;
    card.refresh();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    card.enter("workspace", anchor);
    vi.advanceTimersByTime(500);
    expect(card.visibleKey).toBeNull();
  } finally {
    card.hide();
    vi.useRealTimers();
  }
});

describe("computeHoverCardPosition", () => {
  it("右侧空间足够时紧贴锚点或容器右缘，空间不足时翻到左侧并夹紧视口", () => {
    expect(
      computeHoverCardPosition({
        anchor: { left: 8, right: 272, top: 120, height: 40 },
        container: { left: 0, right: 280, top: 0, height: 600 },
        cardWidth: 260,
        cardHeight: 140,
        viewportWidth: 1200,
        viewportHeight: 800,
        offset: 4,
        edge: 8,
        round: true,
      }),
    ).toEqual({ left: 284, top: 120 });

    expect(
      computeHoverCardPosition({
        anchor: { left: 900, right: 1180, top: 760, height: 40 },
        cardWidth: 280,
        cardHeight: 180,
        viewportWidth: 1200,
        viewportHeight: 800,
        offset: 6,
        edge: 8,
        topShift: -4,
      }),
    ).toEqual({ left: 614, top: 612 });
  });
});
