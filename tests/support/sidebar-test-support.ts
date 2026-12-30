import { JSDOM } from "jsdom";
import { vi } from "vitest";
import { mountProjectSidebar } from "../../client/project-tree/web-sidebar";

export function createSidebarTestSetup() {
  let dispose: (() => void) | undefined;
  const setup = () => {
    const dom = new JSDOM(
      `<aside><header>Navigation</header><section style="display:flex"><div data-testid="sidebar-project-workspace-list-scroll">Original projects</div></section><footer data-testid="sidebar-footer">Settings</footer></aside>`,
      { url: "https://paseo.local/" },
    );
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("KeyboardEvent", dom.window.KeyboardEvent);
    const original = dom.window.document.querySelector("section")!;
    const render = (container: { textContent: string | null }) => {
      container.textContent = "Toolkit tree";
    };
    const mount = mountProjectSidebar(render);
    dispose = mount.dispose;
    return { ...mount, document: dom.window.document, original };
  };
  return {
    setup,
    setDispose(next: (() => void) | undefined) {
      dispose = next;
    },
    cleanup() {
      dispose?.();
      dispose = undefined;
      vi.unstubAllGlobals();
    },
  };
}
