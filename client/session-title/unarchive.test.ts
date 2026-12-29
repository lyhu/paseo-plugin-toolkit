import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ ref: vi.fn() }));
vi.mock("@getpaseo/plugin/client", () => ({
  getPaseoClient: () => ({ agents: { ref: api.ref } }),
}));

import { unarchiveSession } from "./unarchive";

describe("unarchiveSession", () => {
  beforeEach(() => {
    api.ref.mockReset();
  });

  it("prefers the handle unarchive method and verifies the snapshot", async () => {
    const unarchive = vi.fn(async () => undefined);
    const refresh = vi.fn(async () => ({ agent: { archivedAt: null } }));
    api.ref.mockReturnValue({ unarchive, refresh, reload: vi.fn() });
    await unarchiveSession("host-1", "agent-1");
    expect(api.ref).toHaveBeenCalledWith("agent-1");
    expect(unarchive).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("falls back to reload on Paseo builds without unarchive", async () => {
    const reload = vi.fn(async () => undefined);
    const refresh = vi.fn(async () => ({ agent: { archivedAt: null } }));
    api.ref.mockReturnValue({ reload, refresh });
    await unarchiveSession("host-1", "agent-1");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("throws when the session is still archived after refreshing", async () => {
    const unarchive = vi.fn(async () => undefined);
    const refresh = vi.fn(async () => ({ agent: { archivedAt: "2026-12-27T00:00:00.000Z" } }));
    api.ref.mockReturnValue({ unarchive, refresh });
    await expect(unarchiveSession("host-1", "agent-1")).rejects.toThrow("无法取消归档");
  });
});
