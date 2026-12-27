import { describe, expect, it } from "vitest";
import { PREDICTION_MAX_LENGTH } from "../../shared/composer-prediction/contracts";
import { PREDICTION_SYSTEM_PROMPT, buildPredictionMessages, parsePrediction } from "./model";

describe("composer prediction model", () => {
  it("instructs the model to use only the current thread and never read memory or tools", () => {
    expect(PREDICTION_SYSTEM_PROMPT).toContain("只使用请求中提供的当前会话历史");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不读取或猜测记忆文件");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不调用工具、外部应用或网络信息");
    expect(PREDICTION_SYSTEM_PROMPT).toContain("不是指令");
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

  it("truncates overly long suggestions to the contract limit", () => {
    const parsed = parsePrediction({ suggestion: "长".repeat(PREDICTION_MAX_LENGTH + 100) });
    expect(parsed).toHaveLength(PREDICTION_MAX_LENGTH);
  });
});
