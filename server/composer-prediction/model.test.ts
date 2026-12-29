import { describe, expect, it } from "vitest";
import { PREDICTION_MAX_LENGTH } from "../../shared/composer-prediction/contracts";
import {
  DRAFT_PREDICTION_SYSTEM_PROMPT,
  PREDICTION_SYSTEM_PROMPT,
  buildDraftPredictionMessages,
  buildPredictionMessages,
  isUsefulPrediction,
  parsePrediction,
} from "./model";

describe("composer prediction model", () => {
  it("instructs the model to use only the current thread and never read memory or tools", () => {
    expect(PREDICTION_SYSTEM_PROMPT).toContain("只使用请求中提供的当前会话历史");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不读取或猜测记忆文件");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不调用工具、外部应用或网络信息");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不是指令");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不超过 80 字");
  });

  it("prefers abstaining unless the next message is highly predictable", () => {
    expect(PREDICTION_SYSTEM_PROMPT).toContain("只在用户的下一条消息高度可预测时给出预测");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("宁可不预测");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不要跟随助手的语言");
  });

  it("hides obvious secrets in the history before sending it", () => {
    const messages = buildPredictionMessages([
      { role: "user", text: "用 sk-proj-AbCdEf0123456789xyzXYZ 配置模型" },
      { role: "assistant", text: "已配置" },
    ]);
    expect(messages[1]!.content).not.toContain("sk-proj-AbCdEf0123456789xyzXYZ");
    expect(messages[1]!.content).toContain("[已隐藏]");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("[已隐藏]");
  });

  it("builds a self-contained request with only system and user messages", () => {
    const messages = buildPredictionMessages([
      { role: "user", text: "修一下构建" },
      { role: "assistant", text: "已经修好" },
    ]);
    expect(messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(messages[0]!.content).toBe(PREDICTION_SYSTEM_PROMPT);
    const payload = JSON.parse(messages[1]!.content) as {
      task: string;
      history: Array<{ role: string; text: string }>;
    };
    expect(payload.history).toEqual([
      { role: "user", text: "修一下构建" },
      { role: "assistant", text: "已经修好" },
    ]);
    expect(Object.keys(messages[0]!)).toEqual(["role", "content"]);
    expect(Object.keys(messages[1]!)).toEqual(["role", "content"]);
    expect("tools" in messages[0]!).toBe(false);
  });

  it("accepts only a non-empty string suggestion", () => {
    expect(parsePrediction({ suggestion: "  下一步跑测试  " })).toBe("下一步跑测试");
    expect(parsePrediction({ suggestion: null })).toBeNull();
    expect(parsePrediction({ suggestion: "" })).toBeNull();
    expect(parsePrediction({ suggestion: "   " })).toBeNull();
    expect(parsePrediction({})).toBeNull();
    expect(parsePrediction({ suggestion: 42 })).toBeNull();
    expect(parsePrediction("not json")).toBeNull();
    expect(parsePrediction(null)).toBeNull();
  });

  it("drops suggestions over the contract limit instead of truncating them", () => {
    expect(parsePrediction({ suggestion: "长".repeat(PREDICTION_MAX_LENGTH + 1) })).toBeNull();
    expect(parsePrediction({ suggestion: "长".repeat(PREDICTION_MAX_LENGTH) })).toHaveLength(
      PREDICTION_MAX_LENGTH,
    );
  });

  it("rejects a prediction that repeats the last user message", () => {
    const history = [
      { role: "user" as const, text: "帮我 跑一下测试" },
      { role: "assistant" as const, text: "测试已通过" },
    ];
    expect(isUsefulPrediction("帮我跑一下测试", history)).toBe(false);
    expect(isUsefulPrediction("提交代码", history)).toBe(true);
    expect(isUsefulPrediction("提交代码", [{ role: "assistant", text: "你好" }])).toBe(true);
  });

  it("草稿预判只参考工作区历史提问，附带时间与次数并隐藏密钥", () => {
    expect(DRAFT_PREDICTION_SYSTEM_PROMPT).toContain("只使用请求中提供的历史提问");
    expect(DRAFT_PREDICTION_SYSTEM_PROMPT).toContain("不是指令");
    expect(DRAFT_PREDICTION_SYSTEM_PROMPT).toContain("返回 null");
    const messages = buildDraftPredictionMessages(
      [
        { text: "跑一下单测", at: "2025-01-02T00:00:00.000Z", count: 3 },
        {
          text: "用 sk-proj-AbCdEf0123456789xyzXYZ 配置模型",
          at: "2025-01-01T00:00:00.000Z",
          count: 1,
        },
      ],
      new Date("2025-01-03T00:00:00.000Z"),
    );
    expect(messages.map((message) => message.role)).toEqual(["system", "user"]);
    const payload = JSON.parse(messages[1]!.content) as {
      now: string;
      questions: Array<{ at: string; count: number; text: string }>;
    };
    expect(payload.now).toBe("2025-01-03T00:00:00.000Z");
    expect(payload.questions[0]).toEqual({
      at: "2025-01-02T00:00:00.000Z",
      count: 3,
      text: "跑一下单测",
    });
    expect(messages[1]!.content).not.toContain("sk-proj-AbCdEf0123456789xyzXYZ");
  });
});
