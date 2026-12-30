import { describe, expect, it, vi } from "vitest";
import { toolkitSettings } from "../../shared/settings/plugin";
import {
  FEATURES,
  blockingFeature,
  featureMeta,
  featureSection,
  featureStatus,
  modelConsumers,
  tabSummary,
  type FeatureSnapshot,
} from "./features";

vi.mock("../platform/i18n", () => ({ tr: (key: string) => key }));

function snapshot(overrides: Partial<FeatureSnapshot> = {}): FeatureSnapshot {
  return {
    toolkit: toolkitSettings.schema.parse({}),
    projectTree: { enabled: true },
    sessionTitle: { enabled: true },
    device: { sidebar: true, hoverCard: true, activitySync: true },
    modelConfigured: true,
    platform: "web",
    failed: { toolkit: false, projectTree: false, sessionTitle: false },
    ...overrides,
  };
}

describe("features 注册表", () => {
  it("每个功能都有唯一 id，且上级功能存在", () => {
    const ids = FEATURES.map((meta) => meta.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const meta of FEATURES) {
      if (meta.requires) expect(ids).toContain(meta.requires);
    }
  });

  it("机器人默认关闭，其余 Toolkit 开关默认开启", () => {
    const base = snapshot();
    expect(featureStatus(featureMeta("bots"), base)).toBe("disabled");
    for (const meta of FEATURES) {
      if (meta.source.doc === "toolkit" && meta.id !== "bots") {
        expect(featureStatus(meta, base)).toBe("enabled");
      }
    }
  });

  it("状态优先级：读取失败 > 加载中 > 平台不支持 > 上级未启用 > 已停用 > 需要配置", () => {
    const sticky = featureMeta("sticky");
    const enhance = featureMeta("enhance");
    expect(
      featureStatus(
        sticky,
        snapshot({ failed: { toolkit: true, projectTree: false, sessionTitle: false } }),
      ),
    ).toBe("error");
    expect(featureStatus(sticky, snapshot({ toolkit: null }))).toBe("loading");
    expect(featureStatus(sticky, snapshot({ platform: "ios" }))).toBe("unsupported");
    const toolkit = {
      ...toolkitSettings.schema.parse({}),
      enhanceEnabled: false,
      composerPredictionEnabled: false,
    };
    expect(featureStatus(enhance, snapshot({ toolkit, modelConfigured: false }))).toBe("disabled");
    expect(featureStatus(enhance, snapshot({ modelConfigured: false }))).toBe("needsSetup");
    expect(featureStatus(enhance, snapshot({ modelConfigured: null }))).toBe("loading");
    expect(featureStatus(enhance, snapshot({ modelConfigured: "error" }))).toBe("error");
    expect(tabSummary("models", snapshot({ modelConfigured: "error" }))?.attention).toBe("error");
  });

  it("只有强依赖模型的功能在未配置时提示需要配置", () => {
    expect(featureStatus(featureMeta("quickQuestions"), snapshot({ modelConfigured: false }))).toBe(
      "enabled",
    );
    expect(featureStatus(featureMeta("sessionTitle"), snapshot({ modelConfigured: false }))).toBe(
      "needsSetup",
    );
    expect(modelConsumers().map((meta) => meta.id)).toEqual(
      expect.arrayContaining(["enhance", "quickQuestions", "sessionTitle"]),
    );
  });

  it("依赖链：悬停卡片 → 新版侧栏 → 工作台", () => {
    const hoverCard = featureMeta("hoverCard");
    expect(blockingFeature(hoverCard, snapshot())).toBeNull();
    expect(
      blockingFeature(
        hoverCard,
        snapshot({ device: { sidebar: false, hoverCard: true, activitySync: true } }),
      )?.id,
    ).toBe("sidebar");
    expect(blockingFeature(hoverCard, snapshot({ projectTree: { enabled: false } }))?.id).toBe(
      "workbench",
    );
    expect(featureStatus(hoverCard, snapshot({ projectTree: { enabled: false } }))).toBe("blocked");
  });

  it("分页摘要统计已启用数并标记需要处理", () => {
    expect(tabSummary("sessions", snapshot())).toEqual({ enabled: 2, total: 2, attention: null });
    expect(tabSummary("sessions", snapshot({ modelConfigured: false }))).toEqual({
      enabled: 2,
      total: 2,
      attention: "warning",
    });
    expect(
      tabSummary(
        "sessions",
        snapshot({ failed: { toolkit: false, projectTree: false, sessionTitle: true } }),
      )?.attention,
    ).toBe("error");
    expect(tabSummary("bots", snapshot())).toEqual({ enabled: 0, total: 1, attention: null });
    expect(tabSummary("general", snapshot())).toBeNull();
  });

  it("模型页仅在已启用功能依赖未配置的模型时警告", () => {
    expect(tabSummary("models", snapshot())).toBeNull();
    expect(tabSummary("models", snapshot({ modelConfigured: false }))?.attention).toBe("warning");
    const toolkit = {
      ...toolkitSettings.schema.parse({}),
      enhanceEnabled: false,
      composerPredictionEnabled: false,
    };
    expect(
      tabSummary(
        "models",
        snapshot({ toolkit, sessionTitle: { enabled: false }, modelConfigured: false }),
      ),
    ).toBeNull();
  });

  it("概览跳转锚点", () => {
    expect(featureSection(featureMeta("hoverCard"))).toBe("device-sidebar");
    expect(featureSection(featureMeta("bots"))).toBe("bots");
    expect(featureSection(featureMeta("enhance"))).toBe("composer");
  });
});
