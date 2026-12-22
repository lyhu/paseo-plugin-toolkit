import type { Document, Element, MutationObserverApi } from "../../chat-view/dom";

declare const document: Document;
declare const MutationObserver: new (callback: () => void) => MutationObserverApi;

const COMPOSER = '[data-testid="message-input-root"]';
const FULLSCREEN = '[data-testid="composer-fullscreen"]';
const SVG = "http://www.w3.org/2000/svg";

/** AgentChat 没有输入框上方插槽，只在当前嵌入会话的 DOM 中挂载入口。 */
export function mountStickyPill(root: unknown, toggle: () => void) {
  const scope = root as Element;
  const button = document.createElement("button");
  button.setAttribute("type", "button");
  button.setAttribute("data-testid", "bot-sticky-pill");
  Object.assign(button.style, {
    alignSelf: "flex-start",
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    minHeight: "32px",
    padding: "4px 12px",
    marginBottom: "4px",
    border: "1px solid",
    borderRadius: "999px",
    font: "inherit",
    cursor: "pointer",
  });
  const icon = document.createElementNS(SVG, "svg");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "14");
  icon.setAttribute("height", "14");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "currentColor");
  icon.setAttribute("stroke-width", "2");
  icon.setAttribute("stroke-linecap", "round");
  icon.setAttribute("stroke-linejoin", "round");
  const pin = document.createElementNS(SVG, "path");
  icon.appendChild(pin);
  const text = document.createElement("span");
  button.appendChild(icon);
  button.appendChild(text);
  button.addEventListener("click", toggle);

  const sync = () => {
    const composer = scope.querySelector(COMPOSER);
    if (!composer?.parentElement || composer.querySelector(FULLSCREEN)) {
      button.remove();
    } else if (button.nextElementSibling !== composer) {
      composer.parentElement.insertBefore(button, composer);
    }
  };
  const observer = new MutationObserver(sync);
  observer.observe(scope, { childList: true, subtree: true });
  sync();

  return {
    update(state: {
      label: string;
      enabled: boolean;
      border: string;
      background: string;
      color: string;
      fontSize: number;
    }) {
      text.textContent = state.label;
      button.setAttribute("aria-pressed", String(state.enabled));
      button.style.borderColor = state.border;
      button.style.backgroundColor = state.background;
      button.style.color = state.color;
      button.style.fontSize = `${state.fontSize}px`;
      pin.setAttribute(
        "d",
        state.enabled
          ? "M12 17v5m-5-5h10v-2l-2-3V7l2-2V3H7v2l2 2v5l-2 3z"
          : "M12 17v5M7 17h10v-2l-2-3M9 9v3l-2 3v2M7 3h10v2l-2 2v3M2 2l20 20",
      );
    },
    dispose() {
      observer.disconnect();
      button.removeEventListener("click", toggle);
      button.remove();
    },
  };
}
