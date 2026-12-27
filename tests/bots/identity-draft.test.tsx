import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "../../shared/bots/bot";
import {
  draftBot,
  editIdentity,
  pendingIdentity,
  splitIdentityPatch,
} from "../../client/bots/panel/identity-draft";
import { makeBot } from "./helpers";

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("../../client/bots/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/bots/panel/controls", () => ({ Button: "Button" }));

const { IdentityDraft, useIdentityDraft } = await import("../../client/bots/panel/IdentityDraft");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe("identity draft logic", () => {
  const bot = makeBot({ name: "Inbox", title: "Mail" });

  it("overlays edits on the saved bot and drops edits that return to the saved value", () => {
    const edits = editIdentity(bot, {}, { name: "Outbox" });
    expect(draftBot(bot, edits).name).toBe("Outbox");
    expect(draftBot(bot, {})).toBe(bot);
    expect(editIdentity(bot, edits, { name: "Inbox" })).toEqual({});
  });

  it("compares avatar and voice by value", () => {
    expect(pendingIdentity(bot, { avatar: { ...bot.avatar } })).toEqual({});
    expect(pendingIdentity(bot, { voice: { ...bot.voice, readReplies: true } })).toEqual({
      voice: { ...bot.voice, readReplies: true },
    });
  });

  it("splits identity fields from other fields", () => {
    expect(splitIdentityPatch({ name: "A", cwd: "/tmp" })).toEqual({
      identity: { name: "A" },
      rest: { cwd: "/tmp" },
    });
  });
});

let root: ReactTestRenderer | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

let seen: { bot: Bot; onPatch(patch: Partial<Bot>): void; version: number };
function Probe(props: { bot: Bot; onPatch(patch: Partial<Bot>): void }) {
  seen = useIdentityDraft(props.bot, props.onPatch);
  return null;
}

async function render() {
  const bot = makeBot({ name: "Inbox" });
  const onPatch = vi.fn();
  const flush = vi.fn(async () => {});
  await act(async () => {
    root = create(
      <IdentityDraft colors={{} as never} bot={bot} onPatch={onPatch} flush={flush} bottomInset={0}>
        <Probe bot={bot} onPatch={onPatch} />
      </IdentityDraft>,
    );
  });
  return { bot, onPatch, flush };
}

const button = (label: string) =>
  root!.root.findAll((node) => node.type === ("Button" as never) && node.props.label === label)[0]!;

describe("IdentityDraft save and cancel", () => {
  it("falls back to the panel's autosave outside the draft", () => {
    const bot = makeBot();
    const onPatch = vi.fn();
    act(() => {
      root = create(<Probe bot={bot} onPatch={onPatch} />);
    });
    seen.onPatch({ name: "X" });
    expect(onPatch).toHaveBeenCalledWith({ name: "X" });
    expect(seen.bot).toBe(bot);
  });

  it("keeps edits local until Save, then patches and writes them once", async () => {
    const { onPatch, flush } = await render();
    expect(button("Save").props.disabled).toBe(true);
    expect(button("Cancel").props.disabled).toBe(true);
    await act(async () => seen.onPatch({ name: "Outbox" }));
    await act(async () => seen.onPatch({ title: "Sends mail" }));
    expect(onPatch).not.toHaveBeenCalled();
    expect(seen.bot.name).toBe("Outbox");
    expect(button("Save").props.disabled).toBe(false);
    await act(async () => button("Save").props.onPress());
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalledWith({ name: "Outbox", title: "Sends mail" });
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("discards edits on Cancel and bumps the version so inputs reset", async () => {
    const { onPatch, flush } = await render();
    await act(async () => seen.onPatch({ name: "Outbox" }));
    await act(async () => button("Cancel").props.onPress());
    expect(seen.bot.name).toBe("Inbox");
    expect(seen.version).toBe(1);
    expect(button("Save").props.disabled).toBe(true);
    expect(onPatch).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
  });
});
