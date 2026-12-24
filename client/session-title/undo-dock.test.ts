// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installSessionUndoDock } from "./undo-dock";

const HOST = "data-toolkit-session-undo-host";
const ACTIVE = "data-toolkit-session-undo-active";
let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});

function rect(element: Element, top: number, left: number, width: number, height: number) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      top,
      left,
      width,
      height,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON() {},
    }),
  });
}

function fixture() {
  document.body.innerHTML = `
    <div id="toast-outer" style="position:absolute;top:80px;left:16px;right:16px">
      <div data-testid="agent-archived-toast">
        <div data-testid="app-toast-message">
          <span>已归档智能体</span>
          <button type="button">撤销</button>
        </div>
      </div>
    </div>
    <div data-testid="toolkit-session-list-undo-dock" style="height:0;width:420px"></div>
  `;
  const outer = document.getElementById("toast-outer")!;
  const toast = document.querySelector('[data-testid="agent-archived-toast"]') as HTMLElement;
  const dock = document.querySelector(
    '[data-testid="toolkit-session-list-undo-dock"]',
  ) as HTMLElement;
  rect(outer, 80, 16, 900, 44);
  rect(toast, 80, 300, 300, 44);
  rect(dock, 240, 480, 420, 0);
  return { outer, toast, dock };
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

it("把唯一的归档提示定位到会话列表停靠位，并保留原节点与按钮", () => {
  const { outer, toast, dock } = fixture();
  const undo = toast.querySelector("button")!;
  stop = installSessionUndoDock(document);

  expect(outer.hasAttribute(HOST)).toBe(true);
  expect(dock.hasAttribute(ACTIVE)).toBe(true);
  expect(outer.style.getPropertyValue("--toolkit-session-undo-top")).toBe("240px");
  expect(outer.style.getPropertyValue("--toolkit-session-undo-left")).toBe("480px");
  expect(outer.style.getPropertyValue("--toolkit-session-undo-width")).toBe("420px");
  expect(dock.style.getPropertyValue("--toolkit-session-undo-height")).toBe("44px");
  expect(toast.querySelector("button")).toBe(undo);
  expect(undo.textContent).toBe("撤销");
});

it("尺寸变化或宿主重写容器样式后重新对齐", async () => {
  const { outer, dock } = fixture();
  stop = installSessionUndoDock(document);

  rect(dock, 190, 500, 380, 0);
  window.dispatchEvent(new Event("resize"));
  await settle();
  expect(outer.style.getPropertyValue("--toolkit-session-undo-top")).toBe("190px");
  expect(outer.style.getPropertyValue("--toolkit-session-undo-left")).toBe("500px");
  expect(outer.style.getPropertyValue("--toolkit-session-undo-width")).toBe("380px");

  outer.style.cssText = "position:absolute;top:80px;left:16px;right:16px";
  await settle();
  expect(outer.style.getPropertyValue("--toolkit-session-undo-top")).toBe("190px");
  expect(outer.style.getPropertyValue("--toolkit-session-undo-width")).toBe("380px");
});

it("存在多个可见停靠位时不争抢提示，移除多余停靠位后再接管", async () => {
  const { outer, dock } = fixture();
  const extra = document.createElement("div");
  extra.setAttribute("data-testid", "toolkit-session-list-undo-dock");
  rect(extra, 240, 900, 360, 0);
  document.body.appendChild(extra);

  stop = installSessionUndoDock(document);
  expect(outer.hasAttribute(HOST)).toBe(false);
  expect(dock.hasAttribute(ACTIVE)).toBe(false);

  extra.remove();
  await settle();
  expect(outer.hasAttribute(HOST)).toBe(true);
  expect(dock.hasAttribute(ACTIVE)).toBe(true);
});

it("提示移除后释放停靠位并通知列表刷新", async () => {
  const { outer, dock } = fixture();
  const released = vi.fn();
  stop = installSessionUndoDock(document, released);

  outer.remove();
  await settle();
  expect(released).toHaveBeenCalledOnce();
  expect(dock.hasAttribute(ACTIVE)).toBe(false);
  expect(dock.style.getPropertyValue("--toolkit-session-undo-height")).toBe("");
  expect(document.querySelector("[data-toolkit-session-undo-style]")).toBeNull();
  expect(outer.hasAttribute(HOST)).toBe(false);
});

it("归档提示被其他 Toast 替换时立即恢复默认位置", async () => {
  const { outer, toast, dock } = fixture();
  stop = installSessionUndoDock(document);
  expect(outer.hasAttribute(HOST)).toBe(true);

  toast.setAttribute("data-testid", "another-toast");
  await settle();
  expect(outer.hasAttribute(HOST)).toBe(false);
  expect(outer.style.getPropertyValue("--toolkit-session-undo-top")).toBe("");
  expect(dock.hasAttribute(ACTIVE)).toBe(false);

  toast.setAttribute("data-testid", "agent-archived-toast");
  await settle();
  expect(outer.hasAttribute(HOST)).toBe(true);
  expect(dock.hasAttribute(ACTIVE)).toBe(true);
});

it("卸载会恢复宿主提示，卸载前不触发列表刷新", () => {
  const { outer, dock } = fixture();
  const released = vi.fn();
  stop = installSessionUndoDock(document, released);
  stop();
  stop = undefined;

  expect(released).not.toHaveBeenCalled();
  expect(outer.hasAttribute(HOST)).toBe(false);
  expect(outer.style.getPropertyValue("--toolkit-session-undo-top")).toBe("");
  expect(dock.hasAttribute(ACTIVE)).toBe(false);
});

it("不处理其他 Toast，也不会创建不存在的停靠位", () => {
  document.body.innerHTML = `
    <div id="other-outer" style="position:absolute;top:80px;left:16px;right:16px">
      <div data-testid="another-toast">其他提示</div>
    </div>
  `;
  const outer = document.getElementById("other-outer")!;
  rect(outer, 80, 16, 900, 44);
  stop = installSessionUndoDock(document);
  expect(outer.hasAttribute(HOST)).toBe(false);
  expect(document.querySelector("[data-toolkit-session-undo-style]")).toBeNull();
});
