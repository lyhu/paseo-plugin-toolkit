import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatViewSettings } from "../../shared/chat-view/settings";
import { createFeatureController } from "./features";
import { cleanupStickyMessages } from "./sticky/StickyBar";

vi.mock("./enhance/item", () => ({ createEnhanceComposerItem: () => () => null }));
vi.mock("../compact/activity", () => ({
  ColorfulReasoning: () => null,
  ColorfulToolCall: () => null,
}));
vi.mock("./sticky/StickyBar", () => ({ cleanupStickyMessages: vi.fn() }));
vi.mock("./sticky/pill", () => ({
  StickyIcon: () => null,
  toggleSticky: vi.fn(),
  createStickyPill: (client: { addComposerPill(contribution: unknown): unknown }, agent: unknown) =>
    client.addComposerPill({ agent }),
}));
vi.mock("./readonly/dom", () => ({ setupReadonlyStyles: () => vi.fn() }));
const defaults = chatViewSettings.schema.parse({});
const enabled = { ...defaults };
const disabled = {
  ...defaults,
  stickyEnabled: false,
  readonlyMessagesEnabled: false,
  enhanceEnabled: false,
  compactEnabled: false,
};
let controller: ReturnType<typeof createFeatureController> | undefined;
const ready = (values = defaults) => ({ status: "ready", revision: "1", values });
function setup(rpc = vi.fn(async () => ready())) {
  const remove = vi.fn();
  const pillRemove = vi.fn();
  const client = {
    rpc,
    addTimelineTransformer: vi.fn(() => remove),
    addTimelineRenderer: vi.fn(() => remove),
    addSlashCommand: vi.fn(() => vi.fn()),
    addComposerPill: vi.fn(() => ({ remove: pillRemove, update: vi.fn() })),
    addComposerItem: vi.fn(() => remove),
  };
  controller = createFeatureController(client as never, vi.fn());
  return { client, controller, remove, pillRemove };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  controller?.cleanup();
  controller = undefined;
  vi.useRealTimers();
});

it("defaults all conversation features on", () => {
  expect(defaults).toMatchObject({
    stickyEnabled: true,
    readonlyMessagesEnabled: true,
    enhanceEnabled: true,
    compactEnabled: true,
  });
  expect(defaults).not.toHaveProperty("mermaidEnabled");
});
it("honors persisted disabled switches before registering any contributions", async () => {
  const { client } = setup(vi.fn(async () => ready(disabled)));
  await Promise.resolve();
  expect(cleanupStickyMessages).toHaveBeenCalled();
  expect(client.addTimelineTransformer).not.toHaveBeenCalled();
});
it("does not duplicate unchanged registrations", async () => {
  const { client, controller: controls } = setup();
  await Promise.resolve();
  const transformers = client.addTimelineTransformer.mock.calls.length;
  const composerItems = client.addComposerItem.mock.calls.length;
  controls.apply(enabled);
  controls.apply(enabled);
  expect(client.addTimelineTransformer).toHaveBeenCalledTimes(transformers);
  expect(client.addComposerItem).toHaveBeenCalledTimes(composerItems);
  expect(cleanupStickyMessages).not.toHaveBeenCalled();
  controls.apply(disabled);
  expect(cleanupStickyMessages).toHaveBeenCalled();
});
it("does not let an old initial read overwrite a newer change from the settings page", async () => {
  let resolve!: (value: ReturnType<typeof ready>) => void;
  const { controller: controls, client } = setup(
    vi.fn(
      () =>
        new Promise<ReturnType<typeof ready>>((done) => {
          resolve = done;
        }),
    ),
  );
  controls.apply(disabled);
  resolve(ready(enabled));
  await Promise.resolve();
  expect(client.addTimelineTransformer).not.toHaveBeenCalled();
});
it("refreshes changes from another client and stops refreshing after cleanup", async () => {
  const rpc = vi
    .fn(async () => ready())
    .mockResolvedValueOnce(ready(enabled))
    .mockResolvedValueOnce(ready(disabled));
  setup(rpc);
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(2000);
  expect(cleanupStickyMessages).toHaveBeenCalled();
  controller?.cleanup();
  controller = undefined;
  await vi.advanceTimersByTimeAsync(4000);
  expect(rpc).toHaveBeenCalledTimes(2);
});
it("fans agent updates out to the domains that carry composer pills", async () => {
  const { client, controller: controls, pillRemove } = setup();
  await Promise.resolve();
  const agent = { id: "live", workspaceId: "workspace", archivedAt: null };
  controls.registerAgent(agent as never);
  // Only sticky is on by default; enhance owns its own switch and adds nothing while it is off.
  expect(client.addComposerPill).toHaveBeenCalledOnce();
  controls.registerAgent(agent as never);
  expect(client.addComposerPill).toHaveBeenCalledOnce();
  controls.registerAgent({ ...agent, id: "archived", archivedAt: "2026-10-06" } as never);
  expect(client.addComposerPill).toHaveBeenCalledOnce();
  controls.unregisterAgent("live");
  expect(pillRemove).toHaveBeenCalledOnce();
  controls.cleanup();
  expect(controls.registerAgent(agent as never)).toBeUndefined();
  expect(client.addComposerPill).toHaveBeenCalledOnce();
});

it("紧凑活动仅注册一次，切换模式和关闭时释放旧注册", () => {
  const { client, controller, remove } = setup();
  const folded = { ...defaults, compactEnabled: true };
  controller.apply(folded);
  controller.apply(folded);
  expect(client.addTimelineTransformer).toHaveBeenCalledTimes(4);
  expect(client.addTimelineRenderer).toHaveBeenCalledTimes(2);
  controller.apply({ ...folded, compactDisplayMode: "detailed" });
  expect(remove).toHaveBeenCalledTimes(6);
  controller.apply(defaults);
  controller.apply(defaults);
  expect(remove).toHaveBeenCalledTimes(12);
});
