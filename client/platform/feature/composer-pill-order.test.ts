import { describe, expect, it } from "vitest";
import type {
  PluginButton,
  PluginClientContext,
  PluginComposerPillContribution,
} from "@getpaseo/plugin/client";
import { addOrderedComposerPill, type ComposerPillSlot } from "./composer-pill-order";

/** 模拟宿主 PluginButtonStore：按注册先后追加，重复 id 抛错。 */
function fakeHost() {
  const entries: { id: string; agentId: string; button: PluginButton }[] = [];
  let adds = 0;
  const client = {
    addComposerPill(input: PluginComposerPillContribution) {
      if (entries.some((entry) => entry.id === input.id && entry.agentId === input.agentId)) {
        throw new Error(`Duplicate plugin button: ${input.id}`);
      }
      adds++;
      const entry = { id: input.id, agentId: input.agentId, button: { ...input.button } };
      entries.push(entry);
      return {
        update(patch: Partial<PluginButton>) {
          Object.assign(entry.button, patch);
        },
        remove() {
          const index = entries.indexOf(entry);
          if (index !== -1) entries.splice(index, 1);
        },
      };
    },
  } as unknown as PluginClientContext;
  return {
    client,
    ids: (agentId = "a1") =>
      entries.filter((entry) => entry.agentId === agentId).map((entry) => entry.id),
    entry: (id: string) => entries.find((entry) => entry.id === id),
    adds: () => adds,
  };
}

function add(client: PluginClientContext, slot: ComposerPillSlot, agentId = "a1") {
  return addOrderedComposerPill(client, slot, {
    id: slot,
    workspaceId: "w1",
    agentId,
    button: { title: slot, icon: "Pin", behavior: { kind: "action", onPress() {} } },
  });
}

describe("addOrderedComposerPill", () => {
  it("keeps the fixed order regardless of registration order", () => {
    const host = fakeHost();
    add(host.client, "sticky");
    add(host.client, "prediction-request");
    add(host.client, "quick-questions");
    add(host.client, "archive-new");
    expect(host.ids()).toEqual(["quick-questions", "archive-new", "prediction-request", "sticky"]);
  });

  it("never remounts a pill when a later-ranked one arrives", () => {
    const host = fakeHost();
    add(host.client, "quick-questions");
    add(host.client, "archive-new");
    add(host.client, "sticky");
    expect(host.adds()).toBe(3);
  });

  it("remounts later pills with their latest updated state", () => {
    const host = fakeHost();
    const sticky = add(host.client, "sticky");
    sticky.update({ disabled: true, label: "updated" });
    add(host.client, "archive-new");
    expect(host.ids()).toEqual(["archive-new", "sticky"]);
    expect(host.entry("sticky")?.button).toMatchObject({ disabled: true, label: "updated" });
    sticky.update({ disabled: false });
    expect(host.entry("sticky")?.button.disabled).toBe(false);
  });

  it("orders each agent independently and reinserts removed pills in place", () => {
    const host = fakeHost();
    add(host.client, "sticky", "a2");
    const archive = add(host.client, "archive-new");
    add(host.client, "prediction-request");
    add(host.client, "quick-questions", "a2");
    archive.remove();
    archive.remove();
    expect(host.ids()).toEqual(["prediction-request"]);
    add(host.client, "archive-new");
    expect(host.ids()).toEqual(["archive-new", "prediction-request"]);
    expect(host.ids("a2")).toEqual(["quick-questions", "sticky"]);
    archive.update({ disabled: true });
    expect(host.entry("archive-new")?.button.disabled).toBeUndefined();
  });

  it("restores later pills when the host rejects a new pill", () => {
    const host = fakeHost();
    add(host.client, "sticky");
    add(host.client, "archive-new");
    expect(() => add(host.client, "archive-new")).toThrow(/Duplicate/);
    expect(host.ids()).toEqual(["archive-new", "sticky"]);
  });
});
