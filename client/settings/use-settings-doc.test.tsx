// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineSettings } from "@getpaseo/plugin";
import { useSettingsDoc } from "./use-settings-doc";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(el: Element): { render(node: ReactNode): void; unmount(): void };
};
const definition = defineSettings({
  id: "example",
  scope: "host",
  version: 1,
  schema: z.object({ defaults: z.object({ provider: z.string(), contact: z.string() }) }),
});
const initial = { defaults: { provider: "auto", contact: "ask" } };
const remote = { defaults: { provider: "auto", contact: "off" } };
const write = vi.fn(),
  read = vi.fn(),
  reset = vi.fn(),
  error = vi.fn(),
  saved = vi.fn();
vi.mock("../platform/i18n", () => ({ tr: (s: string) => s }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ useToast: () => ({ error }) }));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({
    status: "ready",
    revision: "1",
    values: initial,
    save: write,
    reset,
    reload: read,
    saving: false,
  }),
  useRpc: ({ name }: { name: string }) =>
    name.endsWith(".write") ? write : name.endsWith(".reset") ? reset : read,
}));
let doc: ReturnType<typeof useSettingsDoc<typeof definition.schema>>;
function Probe() {
  doc = useSettingsDoc(definition, saved);
  return null;
}
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.resetAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
});
afterEach(async () => {
  await act(async () => root.unmount());
});
it("冲突时从新版本重放嵌套补丁，宿主尚未重绘时仍保留已确认的值", async () => {
  write
    .mockResolvedValueOnce({ status: "conflict", error: "冲突" })
    .mockImplementation(async (input) => ({ ...input, status: "saved", revision: "3" }));
  read.mockResolvedValue({ status: "ready", revision: "2", values: remote });
  await act(async () => {
    await doc.update((current) => ({ defaults: { ...current.defaults, provider: "new" } }));
  });
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith({
    revision: "2",
    values: { defaults: { provider: "new", contact: "off" } },
  });
  expect(doc.values?.defaults.contact).toBe("off");
  expect(doc.revision).toBe("3");
});
it("校验失败立即回滚，手动重试后清除错误", async () => {
  write
    .mockResolvedValueOnce({ status: "invalid", error: "无效" })
    .mockResolvedValueOnce({ status: "saved", revision: "2", values: remote });
  await act(async () => {
    await doc.update(remote);
  });
  expect(doc.values).toEqual(initial);
  expect(doc.error).toBe("无效");
  expect(read).not.toHaveBeenCalled();
  expect(write).toHaveBeenCalledOnce();
  await act(async () => {
    await doc.retry();
  });
  expect(doc.error).toBeNull();
  expect(doc.values).toEqual(remote);
});
it("保存、恢复默认和重载串行执行，重置使用已确认版本", async () => {
  write.mockResolvedValue({ status: "saved", revision: "2", values: remote });
  reset.mockResolvedValue({ status: "saved", revision: "3", values: initial });
  read.mockResolvedValue({ status: "ready", revision: "4", values: remote });
  await act(async () => {
    await Promise.all([doc.update(remote), doc.reset(), doc.reload()]);
  });
  expect(reset).toHaveBeenCalledWith({ revision: "2" });
  expect(reset.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]!);
  expect(saved).toHaveBeenNthCalledWith(2, initial);
  expect(doc.revision).toBe("4");
});
it("卸载后不再重放冲突或提示错误", async () => {
  let finish!: (result: unknown) => void;
  write.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    void doc.update(remote);
  });
  await act(async () => root.unmount());
  finish({ status: "conflict", error: "冲突" });
  await act(async () => {});
  expect(read).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
});

it("连续修改时失败的补丁独立撤销，下一笔不携带失败的值", async () => {
  let finish!: (value: unknown) => void;
  write.mockResolvedValueOnce({ status: "invalid", error: "无效" }).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    void doc.update({ defaults: { ...initial.defaults, provider: "failed" } });
    void doc.update((current) => ({ defaults: { ...current.defaults, contact: "off" } }));
  });
  expect(doc.values).toEqual(remote);
  expect(write).toHaveBeenLastCalledWith({ revision: "1", values: remote });
  expect(doc.saving).toBe(true);
  await act(async () => finish({ status: "saved", revision: "2", values: remote }));
  expect(doc.saving).toBe(false);
});
it("第二次版本冲突后停止，不自动重试恢复默认", async () => {
  write.mockResolvedValue({ status: "conflict", error: "冲突" });
  read.mockResolvedValue({ status: "ready", revision: "2", values: remote });
  reset.mockResolvedValue({ status: "conflict", error: "冲突" });
  await act(async () => {
    await doc.update(initial);
  });
  expect(write).toHaveBeenCalledTimes(2);
  expect(doc.values).toEqual(remote);
  await act(async () => {
    await doc.reset();
  });
  expect(reset).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
  expect(doc.canRetry).toBe(false);
});
it("重放后仍冲突时显示本地化提示，而不是服务端原文", async () => {
  write.mockResolvedValue({ status: "conflict", error: "Settings changed on another client." });
  read.mockResolvedValue({ status: "ready", revision: "2", values: remote });
  await act(async () => {
    await doc.update(initial);
  });
  expect(doc.error).toBe("设置已在其他客户端更改，请重试。");
  expect(error).toHaveBeenCalledWith("设置已在其他客户端更改，请重试。");
});
it("运行时同步抛错时，已持久化的保存仍报告成功", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  write.mockImplementation(async (input) => ({ ...input, status: "saved", revision: "2" }));
  saved.mockImplementation(() => {
    throw new Error("apply boom");
  });
  let ok: boolean | undefined;
  await act(async () => {
    ok = await doc.update({ defaults: { provider: "new", contact: "ask" } });
  });
  expect(ok).toBe(true);
  expect(doc.revision).toBe("2");
  expect(doc.error).toBeNull();
  expect(doc.canRetry).toBe(false);
  expect(error).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
