import { expect, it, vi } from "vitest";
import { RemoteHosts } from "./hosts";
import type { PaseoApi } from "../../platform/paseo/types";

function fixture() {
  const created: Array<{ dispose: ReturnType<typeof vi.fn> }> = [];
  const paseo = {
    hosts: {
      list: async () => ({
        self: { serverId: "self", label: "Self" },
        hosts: [{ serverId: "remote", label: "Remote", enabled: true, status: "online" }],
      }),
      client: vi.fn(async () => {
        const client = { dispose: vi.fn() };
        created.push(client);
        return client;
      }),
    },
  } as unknown as PaseoApi;
  const hosts = new RemoteHosts({ requirePaseo: () => paseo, onAttach: () => () => {} });
  return { hosts, paseo, created };
}

it("releases a remote client dropped after a transport failure", async () => {
  const { hosts, created } = fixture();
  await expect(
    hosts.use("remote", async () => {
      throw new Error("transport not connected");
    }),
  ).rejects.toThrow();
  await Promise.resolve();
  expect(created).toHaveLength(1);
  expect(created[0]!.dispose).toHaveBeenCalledOnce();
  // The next call reconnects with a fresh client instead of reusing the stale one.
  await hosts.use("remote", async () => "ok");
  expect(created).toHaveLength(2);
  expect(created[1]!.dispose).not.toHaveBeenCalled();
  hosts.dispose();
  await Promise.resolve();
  expect(created[1]!.dispose).toHaveBeenCalledOnce();
});

it("does not drop a fresh client that another call already reconnected", async () => {
  const { hosts, created } = fixture();
  const stale = await hosts.api("remote");
  hosts.drop("remote");
  await Promise.resolve();
  const fresh = await hosts.api("remote");
  expect(fresh).not.toBe(stale);
  hosts.drop("remote", stale);
  await Promise.resolve();
  expect(created[1]!.dispose).not.toHaveBeenCalled();
  expect(await hosts.api("remote")).toBe(fresh);
});

it("never disposes this host's own API", async () => {
  const { hosts, paseo } = fixture();
  await expect(
    hosts.use("self", async () => {
      throw new Error("transport not connected");
    }),
  ).rejects.toThrow();
  expect(await hosts.api("self")).toBe(paseo);
});
