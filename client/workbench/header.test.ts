import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
import { mountWideWorkbenchModal } from "./modal";

const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));
let dispose: (() => void) | undefined;
let dom: JSDOM;
it("widens only the containing desktop dialog and restores its width", () => {
  dom = new JSDOM(
    '<div role="dialog" style="max-width:520px"><div id="body"></div></div><div role="dialog" id="other" style="max-width:520px"></div>',
  );
  const dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]')!;
  dispose = mountWideWorkbenchModal(dom.window.document.getElementById("body"));
  expect(dialog.style.maxWidth).toBe("960px");
  expect(dom.window.document.getElementById("other")!.style.maxWidth).toBe("520px");
  dispose();
  expect(dialog.style.maxWidth).toBe("520px");
  expect(() => mountWideWorkbenchModal(dom.window.document.body)()).not.toThrow();
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  dom?.window.close();
  platform.OS = "web";
  vi.unstubAllGlobals();
});
