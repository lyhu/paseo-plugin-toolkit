import { describe, expect, it } from "vitest";
import { REDACTED, redactSecrets } from "./redact";

describe("redactSecrets", () => {
  it.each([
    [
      "OpenAI 风格 Key",
      "用这个 sk-proj-AbCdEf0123456789xyzXYZ 调用",
      "sk-proj-AbCdEf0123456789xyzXYZ",
    ],
    [
      "Anthropic Key",
      "key 是 sk-ant-api03-abcdefghijklmnop0123",
      "sk-ant-api03-abcdefghijklmnop0123",
    ],
    [
      "GitHub Token",
      "export GH=ghp_abcdefghijklmnopqrstuvwxyz0123",
      "ghp_abcdefghijklmnopqrstuvwxyz0123",
    ],
    ["AWS Access Key", "AKIAABCDEFGHIJKLMNOP 是 ak", "AKIAABCDEFGHIJKLMNOP"],
    [
      "JWT",
      "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      "eyJhbGciOiJIUzI1NiJ9",
    ],
    ["Bearer 头", "Authorization: Bearer abcDEF0123456789ghiJKL", "abcDEF0123456789ghiJKL"],
    ["赋值", 'api_key = "Zx9y8W7v6U5t4S3r"', "Zx9y8W7v6U5t4S3r"],
    ["JSON 字段", '{"password":"hunter2hunter2"}', "hunter2hunter2"],
    [
      "链接中的配对密钥",
      "wss://relay.example.com/srv?key=uGm%2BOEWkLOTVWgzHkK2IQ1Md&ssl=true",
      "uGm%2BOEWkLOTVWgzHkK2IQ1Md",
    ],
    [
      "无前缀的长随机串",
      "#offer=eyJ2ZXJzaW9uIjoxLCJkYWVtb24iOnsibGlzdGVuIjoiMTI3LjAuMC4xIn19Q2",
      "eyJ2ZXJzaW9uIjoxLCJkYWVtb24iOnsibGlzdGVuIjoiMTI3LjAuMC4xIn19Q2",
    ],
    [
      "PEM 私钥",
      "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk\n-----END OPENSSH PRIVATE KEY-----",
      "b3BlbnNzaC1rZXk",
    ],
  ])("hides %s", (_name, input, secret) => {
    const output = redactSecrets(input);
    expect(output).not.toContain(secret);
    expect(output).toContain(REDACTED);
  });

  it("keeps the name of an assignment and the auth scheme", () => {
    expect(redactSecrets("token: a1b2c3d4e5f6g7h8")).toBe(`token: ${REDACTED}`);
    expect(redactSecrets("Bearer abcDEF0123456789ghiJKL")).toBe(`Bearer ${REDACTED}`);
  });

  it.each([
    [
      "文件路径",
      "/Users/lyhu/project/paseo-plugin-toolkit/client/settings/tabs/conversation-tab.tsx#L12",
    ],
    ["提交号", "commit 2bdf73b4c0e1a9d8f7e6b5a4c3d2e1f0a9b8c7d6"],
    ["UUID", "agent 4aeaa500-4609-400c-997f-a7aa009fad17"],
    ["类型声明", "password: string; token: Token;"],
    ["普通配置", "apiKey: process.env.KEY"],
    ["长标识符", "createComposerPredictionControllerWithLayoutObserver"],
    ["中文", "请把输入框预测的统计显示在设置页"],
  ])("leaves %s untouched", (_name, input) => {
    expect(redactSecrets(input)).toBe(input);
  });

  it("stays valid JSON when applied to a serialized payload", () => {
    const payload = JSON.stringify({
      text: 'curl -H "Authorization: Bearer abcDEF0123456789ghiJKL"',
    });
    expect(() => JSON.parse(redactSecrets(payload))).not.toThrow();
    expect(JSON.parse(redactSecrets(payload)).text).toContain(REDACTED);
  });
});
