import { describe, expect, it, vi } from "vitest";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  applyHighlight,
  readHighlight,
  restoreHighlight,
} from "../../shared/editor-highlight/contracts";
const service = vi.hoisted(() => ({
  read: vi.fn(() => ({ status: "ready" })),
  apply: vi.fn(() => ({ status: "applied" })),
  restore: vi.fn(() => ({ status: "restored" })),
}));
vi.mock("./service", () => ({ createHighlightService: () => service }));
import { registerEditorHighlight } from "./register";

describe("registerEditorHighlight", () => {
  it("runs automatic apply on startup and wires RPC handlers after startup", async () => {
    const handlers = new Map<string, () => Promise<unknown>>();
    let resolveSettings!: (value: { status: "ready"; values: { automatic: boolean } }) => void;
    const server = {
      registerSettings: () => ({
        read: () =>
          new Promise((resolve) => {
            resolveSettings = resolve;
          }),
      }),
      handle: (contract: { name: string }, fn: () => Promise<unknown>) => {
        handlers.set(contract.name, fn);
      },
    } as unknown as PluginServerContext;

    const settled = registerEditorHighlight(server);
    const readPromise = handlers.get(readHighlight.name)!();
    expect(service.read).not.toHaveBeenCalled();

    resolveSettings({ status: "ready", values: { automatic: true } });
    await settled();
    expect(service.apply).toHaveBeenCalledOnce();
    expect(await readPromise).toEqual({ status: "ready" });
    expect(await handlers.get(applyHighlight.name)!()).toEqual({ status: "applied" });
    expect(await handlers.get(restoreHighlight.name)!()).toEqual({ status: "restored" });
  });

  it("logs and recovers when settings are unavailable on startup", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const handlers = new Map<string, () => Promise<unknown>>();
    const server = {
      registerSettings: () => ({
        read: async () => ({ status: "error" }),
      }),
      handle: (contract: { name: string }, fn: () => Promise<unknown>) => {
        handlers.set(contract.name, fn);
      },
    } as unknown as PluginServerContext;

    service.apply.mockClear();
    const settled = registerEditorHighlight(server);
    await settled();
    expect(error).toHaveBeenCalledOnce();
    expect(service.apply).not.toHaveBeenCalled();
    expect(await handlers.get(readHighlight.name)!()).toEqual({ status: "ready" });
    error.mockRestore();
  });
});
