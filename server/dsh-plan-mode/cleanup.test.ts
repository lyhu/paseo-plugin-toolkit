import { expect, it, vi } from "vitest";
import { DSH_PLAN_MODE_DEFAULT_APPLIED } from "../../shared/dsh-plan-mode/constants";
import { registerDshPlanModeMetadataCleanup, withoutDshPlanModeDefaultMarker } from "./cleanup";

it("没有标记时原样放行，有标记时只删掉该键", () => {
  expect(withoutDshPlanModeDefaultMarker(undefined)).toBeUndefined();
  expect(withoutDshPlanModeDefaultMarker({ keep: 1 })).toBeUndefined();
  expect(
    withoutDshPlanModeDefaultMarker({ keep: 1, [DSH_PLAN_MODE_DEFAULT_APPLIED]: true }),
  ).toEqual({ keep: 1 });
});

it("agent.create.before 仅在带标记时返回清理过 metadata 的请求", async () => {
  let handler:
    | ((payload: { request: { config: object; metadata?: Record<string, unknown> } }) => unknown)
    | undefined;
  const remove = vi.fn();
  const addHook = vi.fn((_name: string, next: typeof handler) => {
    handler = next;
    return remove;
  });
  const dispose = registerDshPlanModeMetadataCleanup({ addHook } as never);

  expect(addHook).toHaveBeenCalledWith("agent.create.before", expect.any(Function));

  const config = { provider: "dsh-pi" };
  const withMarker = (await handler!({
    request: { config, metadata: { keep: 1, [DSH_PLAN_MODE_DEFAULT_APPLIED]: true } },
  })) as { config: object; metadata: Record<string, unknown> };
  expect(withMarker.config).toBe(config);
  expect(withMarker.metadata).toEqual({ keep: 1 });

  expect(await handler!({ request: { config, metadata: { keep: 1 } } })).toBeUndefined();
  expect(await handler!({ request: { config } })).toBeUndefined();

  dispose();
  expect(remove).toHaveBeenCalledOnce();
});
