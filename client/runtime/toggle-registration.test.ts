import { expect, it, vi } from "vitest";
import { createToggleRegistration } from "./toggle-registration";

it("按开关挂载与卸载，重复设置相同值不重复注册", async () => {
  const cleanup = vi.fn();
  const register = vi.fn(() => cleanup);
  const toggle = createToggleRegistration(register);

  expect(register).not.toHaveBeenCalled();
  toggle.setEnabled(true);
  toggle.setEnabled(true);
  expect(register).toHaveBeenCalledOnce();

  toggle.setEnabled(false);
  expect(cleanup).toHaveBeenCalledOnce();

  toggle.setEnabled(true);
  expect(register).toHaveBeenCalledTimes(2);
  await toggle.dispose();
  expect(cleanup).toHaveBeenCalledTimes(2);
});

it("异步卸载完成前不会重新注册，并落到最终开关状态", async () => {
  const order: string[] = [];
  let release!: () => void;
  let generation = 0;
  const register = vi.fn(() => {
    const current = ++generation;
    order.push(`register-${current}`);
    return () => {
      order.push(`cleanup-start-${current}`);
      if (current !== 1) return;
      return new Promise<void>((resolve) => {
        release = () => {
          order.push(`cleanup-end-${current}`);
          resolve();
        };
      });
    };
  });
  const toggle = createToggleRegistration(register);
  toggle.setEnabled(true);
  toggle.setEnabled(false);
  toggle.setEnabled(true);
  expect(order).toEqual(["register-1", "cleanup-start-1"]);

  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(order).toEqual(["register-1", "cleanup-start-1", "cleanup-end-1", "register-2"]);
  await toggle.dispose();
});

it("refresh 只在已挂载时重建，dispose 后忽略所有调用", async () => {
  const cleanup = vi.fn();
  const register = vi.fn(() => cleanup);
  const toggle = createToggleRegistration(register);

  toggle.refresh();
  expect(register).not.toHaveBeenCalled();

  toggle.setEnabled(true);
  toggle.refresh();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(register).toHaveBeenCalledTimes(2);
  expect(cleanup).toHaveBeenCalledOnce();

  await toggle.dispose();
  expect(cleanup).toHaveBeenCalledTimes(2);
  toggle.setEnabled(false);
  toggle.setEnabled(true);
  toggle.refresh();
  expect(register).toHaveBeenCalledTimes(2);
});

it("refresh 时旧注册清理失败仍重新注册，不会停留在已开启但未注册", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const register = vi
    .fn()
    .mockReturnValueOnce(() => Promise.reject(new Error("host gone")))
    .mockReturnValue(vi.fn());
  const toggle = createToggleRegistration(register);
  toggle.setEnabled(true);
  toggle.refresh();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(register).toHaveBeenCalledTimes(2);
  await toggle.dispose();
  log.mockRestore();
});
