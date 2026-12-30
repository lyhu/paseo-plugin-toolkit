import { expect, it } from "vitest";
import { backgroundPaseo, hostPaseo } from "./host-client";

const api = (name: string) => ({ name }) as never;

it("Paseo 0.23+ 提供长期客户端时，后台工作优先使用它而不是调用方作用域客户端", () => {
  const longLived = api("server");
  const scoped = api("scoped");
  const server = { paseo: longLived } as never;
  expect(hostPaseo(server)).toBe(longLived);
  expect(backgroundPaseo(server, scoped)).toBe(longLived);
});

it("旧宿主没有长期客户端时回退到处理函数上下文的客户端", () => {
  const scoped = api("scoped");
  const server = {} as never;
  expect(hostPaseo(server)).toBeNull();
  expect(backgroundPaseo(server, scoped)).toBe(scoped);
});
