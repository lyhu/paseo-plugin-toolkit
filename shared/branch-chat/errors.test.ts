import { describe, expect, it } from "vitest";
import {
  MAX_BRANCH_ERROR_DETAIL,
  decodeBranchError,
  encodeBranchError,
  isMissingProviderConfig,
  isTransientAgentStartError,
} from "./errors";

describe("分支对话错误编码", () => {
  it("原因为空时只有提示，否则以换行附上压缩空白后的原因", () => {
    expect(encodeBranchError("失败", undefined)).toBe("失败");
    expect(encodeBranchError("失败", "  \n ")).toBe("失败");
    expect(encodeBranchError("失败", " a\n  b ")).toBe("失败\na b");
  });

  it("超长原因截断并以省略号结尾", () => {
    const encoded = encodeBranchError("失败", "x".repeat(1_000));
    const detail = encoded.split("\n")[1]!;
    expect(detail).toHaveLength(MAX_BRANCH_ERROR_DETAIL);
    expect(detail.endsWith("…")).toBe(true);
  });

  it("解码时剥掉 Paseo 的 RPC 包装", () => {
    expect(
      decodeBranchError("Request failed: 失败\n原因 requestType=plugin.rpc code=plugin_rpc_failed"),
    ).toEqual({ message: "失败", detail: "原因" });
    expect(decodeBranchError("Request failed: 失败 requestType=plugin.rpc")).toEqual({
      message: "失败",
    });
    expect(decodeBranchError("失败")).toEqual({ message: "失败" });
    expect(decodeBranchError(encodeBranchError("失败", "原因"))).toEqual({
      message: "失败",
      detail: "原因",
    });
  });

  it("识别 Provider 启动阶段的瞬时失败", () => {
    expect(isTransientAgentStartError("ACP session does not expose model configuration")).toBe(
      true,
    );
    expect(isTransientAgentStartError("ACP session does not expose thinking configuration")).toBe(
      true,
    );
    expect(isTransientAgentStartError("ACP process exited during session open")).toBe(true);
    expect(isTransientAgentStartError("Unknown provider")).toBe(false);
    expect(isMissingProviderConfig("ACP session does not expose model configuration")).toBe(true);
    expect(isMissingProviderConfig("ACP process exited")).toBe(false);
  });
});
