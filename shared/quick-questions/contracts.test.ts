import { expect, it } from "vitest";
import { canSendQuestionToStatus } from "./contracts";

it("仅把空闲、已关闭与出错结束的会话视为可直接发送快捷提问", () => {
  for (const status of ["idle", "closed", "error"] as const) {
    expect(canSendQuestionToStatus(status)).toBe(true);
  }
  for (const status of ["running", "initializing"] as const) {
    expect(canSendQuestionToStatus(status)).toBe(false);
  }
  for (const status of [null, undefined]) {
    expect(canSendQuestionToStatus(status)).toBe(false);
  }
});
