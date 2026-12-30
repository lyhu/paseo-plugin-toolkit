import { expect, it, vi } from "vitest";
import type { PluginComposer } from "@getpaseo/plugin/client";
import { createComposerOwnerLookup } from "./owner";

const fakeComposer = (name: string, context: PluginComposer["context"] = "agent") =>
  ({ prompt: name, context }) as unknown as PluginComposer;

it("finds the owning agent only through object identity returned by the selector", () => {
  const first = fakeComposer("first");
  const second = fakeComposer("second");
  const source = {
    composers: vi.fn(({ agentId }: { agentId: string }) =>
      agentId === "one" ? [first] : agentId === "two" ? [second] : [],
    ),
  };
  const lookup = createComposerOwnerLookup(source);
  lookup.register({ id: "one", workspaceId: "ws-one" });
  lookup.register({ id: "two", workspaceId: "ws-two" });
  expect(lookup.ownerOf(first)).toEqual({ agentId: "one", workspaceId: "ws-one" });
  expect(lookup.ownerOf(second)).toEqual({ agentId: "two", workspaceId: "ws-two" });
  expect(lookup.ownerOf(fakeComposer("lookalike"))).toBeUndefined();
  expect(lookup.ownerOf(fakeComposer(""))).toBeUndefined();
});

it("reuses cached answers across multiple composers until agents change", () => {
  const first = fakeComposer("p1");
  const second = fakeComposer("p2");
  const source = {
    composers: vi.fn(({ agentId }: { agentId: string }) =>
      agentId === "a" ? [first] : agentId === "b" ? [second] : [],
    ),
  };
  const lookup = createComposerOwnerLookup(source);
  lookup.register({ id: "a", workspaceId: "ws-a" });
  lookup.register({ id: "b", workspaceId: "ws-b" });
  expect(lookup.ownerOf(first)).toEqual({ agentId: "a", workspaceId: "ws-a" });
  expect(lookup.ownerOf(second)).toEqual({ agentId: "b", workspaceId: "ws-b" });
  const callsAfterWarmup = source.composers.mock.calls.length;
  expect(lookup.ownerOf(first)).toEqual({ agentId: "a", workspaceId: "ws-a" });
  expect(lookup.ownerOf(second)).toEqual({ agentId: "b", workspaceId: "ws-b" });
  expect(source.composers).toHaveBeenCalledTimes(callsAfterWarmup);
});

it("reacts only when an agent's identity or workspace changes", () => {
  const composer = fakeComposer("p");
  const lookup = createComposerOwnerLookup({ composers: () => [composer] });
  const listener = vi.fn();
  lookup.subscribe(listener);
  lookup.register({ id: "a", workspaceId: "one" });
  lookup.register({ id: "a", workspaceId: "one" });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(lookup.ownerOf(composer)?.workspaceId).toBe("one");
  lookup.register({ id: "a", workspaceId: "two" });
  expect(listener).toHaveBeenCalledTimes(2);
  expect(lookup.ownerOf(composer)?.workspaceId).toBe("two");
  lookup.unregister("missing");
  expect(listener).toHaveBeenCalledTimes(2);
  lookup.unregister("a");
  expect(lookup.ownerOf(composer)).toBeUndefined();
  expect(listener).toHaveBeenCalledTimes(3);
});

it("has no owner for draft and new-workspace composers", () => {
  const draft = fakeComposer("draft", "draft");
  const lookup = createComposerOwnerLookup({ composers: () => [] });
  expect(lookup.ownerOf(draft)).toBeUndefined();
});
