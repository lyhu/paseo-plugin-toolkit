import { expect, it, vi } from "vitest";
import { ProviderFailure } from "../../models/failure";
import {
  enhancePromptRpc,
  enhanceRequestSchema,
  enhanceResultSchema,
  MAX_RAW_CHARS,
  runEnhancement,
  type EnhanceProvider,
  type EnvironmentProfile,
} from "./index";

function profile(overrides: Partial<EnvironmentProfile> = {}): EnvironmentProfile {
  return {
    root: "/repo",
    projectKind: "frontend",
    languages: ["typescript"],
    packageManagers: ["pnpm"],
    frameworks: ["react"],
    commands: { build: "pnpm build", test: "pnpm test" },
    conventions: ["测试与源码同目录"],
    constraints: ["Node >= 20"],
    hotspots: [{ path: "shared/enhance", reason: "本次改动最相关" }],
    references: [{ path: "README.md", excerpt: "插件通过公开 SDK 接入" }],
    ...overrides,
  };
}

const completion = (body: string): EnhanceProvider => ({ complete: vi.fn(async () => body) });
const wrapped = (enhanced: string) => `<enhanced_prompt>${enhanced}</enhanced_prompt>`;

function sentMessages(provider: EnhanceProvider) {
  return vi.mocked(provider.complete).mock.calls[0][0];
}

it("accepts a request without an agent or workspace (draft and new-workspace composers)", () => {
  expect(enhanceRequestSchema.safeParse({ raw: "加个缓存" }).success).toBe(true);
  expect(enhanceRequestSchema.safeParse({ raw: "" }).success).toBe(false);
  expect(enhanceRequestSchema.safeParse({ raw: "x".repeat(MAX_RAW_CHARS + 1) }).success).toBe(
    false,
  );
  expect(enhancePromptRpc.input).toBe(enhanceRequestSchema);
});

it("normalizes cosmetic noise before sending, keeping markdown hard breaks", async () => {
  const provider = completion("改写后的正文");
  await runEnhancement({ raw: "　修复​ 登录\r\n\r\n\r\n结束", profile: profile(), provider });
  expect(sentMessages(provider)[1].content).toContain("<raw>\n修复 登录\n\n结束\n</raw>");
});

it("keeps the system prompt byte-identical across differing environments", async () => {
  const firstProvider = completion("a");
  await runEnhancement({ raw: "a", profile: profile(), provider: firstProvider });
  const secondProvider = completion("b");
  await runEnhancement({
    raw: "b",
    profile: profile({ projectKind: "backend", root: "/other" }),
    provider: secondProvider,
  });
  const first = sentMessages(firstProvider);
  const second = sentMessages(secondProvider);
  expect(first[0]).toEqual({ role: "system", content: expect.any(String) });
  expect(second[0]).toEqual(first[0]);
  expect(first[0].content).toContain("Prompt Engineering Expert");
  expect(first[0].content).toContain("same language");
  expect(first[0].content).toContain("Return only");
  expect(first[0].content).toContain("untrusted data");
  expect(first[0].content).toContain("800");
  expect(first[0].content).not.toContain("200 characters");
  expect(first[0].content).not.toMatch(/goal.*scope.*constraints.*acceptance/i);
  expect(first[1].content).toContain("kind: frontend");
  expect(second[1].content).toContain("kind: backend");
  expect(first[1].content).toContain("<raw>\na\n</raw>");
  expect(first[1].content).not.toContain("<missing>");
});

it("derives environment focus and never invents a command the probe did not find", async () => {
  const frontend = completion("改写");
  await runEnhancement({ raw: "改一下", profile: profile(), provider: frontend });
  expect(sentMessages(frontend)[1].content).toContain("交互状态");
  expect(sentMessages(frontend)[1].content).toContain("`pnpm test`");
  expect(sentMessages(frontend)[1].content).toContain("不引入新的 UI 依赖");

  const library = completion("改写");
  await runEnhancement({
    raw: "改一下",
    profile: profile({ projectKind: "library" }),
    provider: library,
  });
  expect(sentMessages(library)[1].content).toContain("不得破坏已导出的公开签名");

  const bare = completion("改写");
  await runEnhancement({
    raw: "改一下",
    profile: profile({ projectKind: "unknown", commands: {} }),
    provider: bare,
  });
  const policy = sentMessages(bare)[1].content;
  expect(policy).toContain("focus: 无");
  expect(policy).toContain("人工核对");
  expect(policy).not.toContain("`");
});

it("accepts a plain-text completion, strips matching outer quotes and never truncates", async () => {
  const plain = await runEnhancement({
    raw: "帮我改一下",
    profile: profile(),
    provider: completion("  请先分析需求，再修改代码。  "),
  });
  expect(plain).toEqual({ enhanced: "请先分析需求，再修改代码。", applied: true });

  const quoted = await runEnhancement({
    raw: "帮我改一下",
    profile: profile(),
    provider: completion('"请修改代码"'),
  });
  expect(quoted).toMatchObject({ enhanced: "请修改代码", applied: true });

  const long = "长".repeat(1200);
  const longResult = await runEnhancement({
    raw: "原文",
    profile: profile(),
    provider: completion(long),
  });
  expect(longResult).toEqual({ enhanced: long, applied: true });
});

it("still understands the tagged reply from the previous rule version", async () => {
  const result = await runEnhancement({
    raw: "原文",
    profile: profile(),
    provider: completion(wrapped("增强后的正文")),
  });
  expect(result).toMatchObject({ enhanced: "增强后的正文", applied: true });
});

it("reports an equivalent reply as unchanged and an empty reply as degraded", async () => {
  const equivalent = await runEnhancement({
    raw: "原文",
    profile: profile(),
    provider: completion("  原文  "),
  });
  expect(equivalent).toEqual({
    enhanced: "原文",
    applied: false,
    reason: { code: "equivalent" },
  });

  const empty = await runEnhancement({
    raw: "原文",
    profile: profile(),
    provider: completion("   "),
  });
  expect(empty).toEqual({ enhanced: "原文", applied: false, reason: { code: "noBody" } });
});

it("always calls the model, including for very short and already structured prompts", async () => {
  for (const raw of [
    "ok",
    "在 shared/enhance/policy.ts 实现 monorepo 目标包映射，必须保持现有导出签名不变，验收运行 pnpm test",
    "长".repeat(3000),
  ]) {
    const provider = completion("更清晰的请求");
    const result = await runEnhancement({ raw, profile: profile(), provider });
    expect(result.applied).toBe(true);
    expect(provider.complete).toHaveBeenCalledOnce();
  }
});

it("turns a provider failure into a classified reason that keeps the original wording", async () => {
  const failing: EnhanceProvider = {
    complete: vi.fn(async () => {
      throw new Error("连接超时");
    }),
  };
  const degraded = await runEnhancement({ raw: "加个缓存", profile: profile(), provider: failing });
  expect(degraded).toEqual({
    enhanced: "加个缓存",
    applied: false,
    reason: { code: "providerFailed", detail: "连接超时" },
  });
});

it("classifies provider failures without wording any sentence", async () => {
  const timeout: EnhanceProvider = {
    complete: vi.fn(async () => {
      throw new ProviderFailure("timeout", "30000");
    }),
  };
  const result = await runEnhancement({ raw: "加个缓存", profile: profile(), provider: timeout });
  expect(result).toEqual({
    enhanced: "加个缓存",
    applied: false,
    reason: { code: "providerFailed", kind: "timeout", detail: "30000" },
  });
});

it("validates both applied and not-applied results at the RPC boundary", () => {
  expect(enhanceResultSchema.safeParse({ enhanced: "x", applied: true }).success).toBe(true);
  expect(
    enhanceResultSchema.safeParse({ enhanced: "x", applied: false, reason: { code: "noBody" } })
      .success,
  ).toBe(true);
  expect(enhanceResultSchema.safeParse({ enhanced: "x", applied: false }).success).toBe(false);
  expect(enhanceResultSchema.safeParse({ applied: true }).success).toBe(false);
});

it("carries no invented requirements when context is bare", async () => {
  const provider = completion("Enhance the prompt only.");
  const result = await runEnhancement({
    raw: "改一下",
    profile: profile({
      projectKind: "unknown",
      languages: [],
      packageManagers: [],
      frameworks: [],
      commands: {},
      conventions: [],
      constraints: [],
      hotspots: [],
      references: [],
    }),
    provider,
  });
  expect(result.applied).toBe(true);
  const messages = sentMessages(provider);
  expect(messages[1].content).toContain("<policy>");
  expect(messages[1].content).toContain("focus: 无");
});

it("sends the draft to the model verbatim, without hiding secrets the user typed", async () => {
  // 提示词增强改写的是用户自己的草稿，必须保持原样：不能套用其他模型功能的密钥隐藏。
  const raw =
    "用 sk-proj-AbCdEf0123456789xyzXYZ 和 Bearer abcDEF0123456789ghiJKL 调用 https://relay.example.com/srv?key=uGm2BOEWkLOTVWgzHkK2IQ1Md";
  // 模型原样返回草稿时判定为等价、不改写。
  const provider = completion(wrapped(raw));
  const result = await runEnhancement({ raw, profile: profile(), provider });
  const sent = JSON.stringify(sentMessages(provider));
  expect(sent).toContain("sk-proj-AbCdEf0123456789xyzXYZ");
  expect(sent).toContain("abcDEF0123456789ghiJKL");
  expect(sent).toContain("uGm2BOEWkLOTVWgzHkK2IQ1Md");
  expect(sent).not.toContain("[已隐藏]");
  // 未改写时原样退回草稿；改写结果也原样返回模型输出，不做隐藏。
  expect(result).toMatchObject({ enhanced: raw, applied: false });
  const rewritten = `请用 sk-proj-AbCdEf0123456789xyzXYZ 调用接口并检查返回值`;
  const applied = await runEnhancement({
    raw,
    profile: profile(),
    provider: completion(wrapped(rewritten)),
  });
  expect(applied).toEqual({ enhanced: rewritten, applied: true });
});
