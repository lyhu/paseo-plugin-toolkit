import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
import { mountProjectSidebar } from "./web-sidebar";
import { createSidebarTestSetup } from "../../tests/support/sidebar-test-support";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
const env = createSidebarTestSetup();
const setup = env.setup;
const setDispose = env.setDispose;
afterEach(() => env.cleanup());

it("uses the list's flex space, keeps navigation and restores its exact display on disposal", () => {
  const { original, document } = setup();
  expect(original.style.display).toBe("none");
  expect(original.previousElementSibling?.textContent).toBe("Toolkit tree");
  expect(document.querySelector("header")?.textContent).toBe("Navigation");
  expect(document.querySelector("footer")?.textContent).toBe("Settings");
  env.cleanup();
  expect(original.style.display).toBe("flex");
  expect(document.querySelector("[data-toolkit-project-tree]")).toBeNull();
});

it("switches back to native without leaving a blank flex container", () => {
  const { original, document, setEnabled } = setup();
  setEnabled(false);
  expect(original.style.display).toBe("flex");
  expect(document.querySelector("[data-toolkit-project-tree]")).toBeNull();
  setEnabled(true);
  expect(original.style.display).toBe("none");
});

it("reattaches after the host remounts the list and does not hide an unknown layout", async () => {
  const { original, document } = setup();
  const replacement = original.cloneNode(true) as typeof original;
  replacement.style.display = "flex";
  original.replaceWith(replacement);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(replacement.style.display).toBe("none");
  expect(document.querySelectorAll("[data-toolkit-project-tree]")).toHaveLength(1);
  replacement.parentElement!.remove();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.querySelectorAll("[data-toolkit-project-tree]")).toHaveLength(0);
});

it("keeps native navigation usable when the custom renderer fails", () => {
  const { original, update } = setup();
  update(() => {
    throw new Error("Unavailable tree");
  });
  expect(original.style.display).toBe("flex");
});

it("leaves an unfamiliar sidebar layout visible", () => {
  const dom = new JSDOM(
    '<aside><section style="display:flex"><div data-testid="sidebar-project-workspace-list-scroll">Original</div></section></aside>',
  );
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
  const mount = mountProjectSidebar((container) => {
    container.textContent = "Custom";
  });
  setDispose(mount.dispose);
  expect(dom.window.document.querySelector("section")!.style.display).toBe("flex");
  expect(dom.window.document.querySelector("[data-toolkit-project-tree]")).toBeNull();
});

/** Paseo 0.16 wraps the native list in a sidebar-view slot and a toast region; the footer moved up. */
function wrappedSetup() {
  const dom = new JSDOM(
    `<aside>
      <header>Navigation</header>
      <div data-testid="sidebar-view-slot"><div data-testid="sidebar-toast-region" style="display:flex">
        <section style="display:flex"><div data-testid="sidebar-project-workspace-list-scroll">Original projects</div></section>
      </div></div>
      <footer data-testid="sidebar-footer">Settings</footer>
    </aside>`,
    { url: "https://paseo.local/" },
  );
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("KeyboardEvent", dom.window.KeyboardEvent);
  const mount = mountProjectSidebar((container) => {
    container.textContent = "Toolkit tree";
  });
  setDispose(mount.dispose);
  return { dom, mount, document: dom.window.document };
}

it("mounts the tree when the host wraps the native list in view and toast layers", () => {
  const { document } = wrappedSetup();
  const tree = document.querySelector("[data-toolkit-project-tree]");
  expect(tree).not.toBeNull();
  expect(tree!.textContent).toBe("Toolkit tree");
  const original = document.querySelector('[data-testid="sidebar-project-workspace-list-scroll"]')!;
  expect(original.parentElement!.style.display).toBe("none");
});

it("mounts the tree once after the wrapped sidebar repaints", async () => {
  const { document } = wrappedSetup();
  const list = document.querySelector('[data-testid="sidebar-project-workspace-list-scroll"]')!;
  list.parentElement!.appendChild(document.createElement("div"));
  await Promise.resolve();
  expect(document.querySelectorAll("[data-toolkit-project-tree]")).toHaveLength(1);
});

it("refuses a list whose footer is too far away to identify the sidebar", () => {
  const dom = new JSDOM(
    `<aside><div><div><div><div><div><div><div>
      <section><div data-testid="sidebar-project-workspace-list-scroll">Native</div></section>
    </div></div></div></div></div></div></div><footer data-testid="sidebar-footer"></footer></aside>`,
  );
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
  vi.stubGlobal("window", dom.window);
  const mount = mountProjectSidebar((container) => {
    container.textContent = "Toolkit tree";
  });
  setDispose(mount.dispose);
  expect(dom.window.document.querySelector("[data-toolkit-project-tree]")).toBeNull();
  expect(
    dom.window.document.querySelector('[data-testid="sidebar-project-workspace-list-scroll"]')!
      .parentElement!.style.display,
  ).not.toBe("none");
});
