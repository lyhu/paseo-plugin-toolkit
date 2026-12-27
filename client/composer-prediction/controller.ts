import type { ComposerPrediction } from "../../shared/composer-prediction/contracts";
import type { Document, Element, Window } from "../chat-view/dom";
import { isPageHidden, scheduleVisiblePoll } from "../web/visibility";

declare const document: Document;
declare const window: Window;

/** 宿主输入框文本域。 */
const INPUT_SELECTOR = "textarea[data-composer-input]";
/** 覆盖层挂到 body 上，避免被输入卡片的 `overflow: hidden` 裁剪。 */
const OVERLAY_TEST_ID = "toolkit-composer-prediction";
/** 显示覆盖层时暂时隐藏 placeholder，避免与预测文本重叠。 */
const PLACEHOLDER_ATTR = "data-toolkit-prediction-placeholder";
const PLACEHOLDER_STYLE = `textarea[${PLACEHOLDER_ATTR}="true"]::placeholder { color: transparent !important; }`;
const OVERLAY_Z_INDEX = "900";
/** 预测显示中时刷新覆盖层位置与可显示条件的间隔（纯 DOM 检查，不访问服务端）。 */
const SHOWN_POLL_MS = 500;
/** 有预测但暂不可显示（输入框隐藏、切换面板等）时检查可显示条件的间隔（纯 DOM 检查）。 */
const HIDDEN_POLL_MS = 600;

interface PredictionElement extends Element {
  addEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
  removeEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  setAttribute(name: string, value: string): void;
  style: Record<string, string>;
  textContent: string | null;
  value?: string;
  clientWidth: number;
  clientHeight: number;
  querySelector(selector: string): PredictionElement | null;
  closest(selector: string): PredictionElement | null;
  parentElement: PredictionElement | null;
  isConnected: boolean;
  appendChild(element: PredictionElement): void;
  remove(): void;
  getBoundingClientRect(): {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
}

type ComputedStyle = Record<string, string> & {
  getPropertyValue?(name: string): string;
};

interface KeyboardEventLike {
  key?: string;
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation?(): void;
}

export interface ComposerPredictionControllerDeps {
  /**
   * 订阅某个 Agent 的预测：服务端每次生成、忽略或失效都会回调最新值（`null` 表示没有），
   * 返回取消订阅函数。预测由服务端推送，控制器不轮询服务端。
   */
  watchPrediction(
    agentId: string,
    onPrediction: (prediction: ComposerPrediction | null) => void,
  ): () => void;
  dismissPrediction(agentId: string, sourceTurnId: string): Promise<void>;
  /** 把预测写成可编辑草稿；返回是否成功。不得触发发送。 */
  writeDraft(agentId: string, text: string, input: Element): boolean;
}

export interface ComposerPredictionController {
  /**
   * 为某个 Agent 的输入框挂载预测覆盖层。`locateRoot` 返回该 Agent 的宿主
   * `message-input-root`；返回的清理函数只拆除本次挂载。
   */
  attach(agentId: string, locateRoot: () => Element | null, hint: string): () => void;
  dispose(): void;
}

interface Attachment {
  agentId: string;
  locateRoot: () => Element | null;
  hint: string;
  stopped: boolean;
  root: Element | null;
  input: PredictionElement | null;
  overlay: PredictionElement | null;
  content: PredictionElement | null;
  hintNode: PredictionElement | null;
  prediction: ComposerPrediction | null;
  composing: boolean;
  visible: boolean;
  unwatch: (() => void) | undefined;
  cancelPoll: (() => void) | undefined;
  inputHandler: () => void;
  compositionStartHandler: () => void;
  compositionEndHandler: () => void;
  keydownHandler: (event: unknown) => void;
}

/**
 * 输入框预测的 Web 覆盖层控制器。
 *
 * Paseo 插件 API 没有原生 inline ghost text 扩展点，因此这里在输入框上方叠加一层
 * `pointer-events: none` 的只读文本，并把 Tab 键限制在「覆盖层可见且输入为空」时。
 * 接受只写入草稿并聚焦，不发送；用户输入或按 Tab 都会通知服务端丢弃该预测。
 * 预测由服务端订阅推送；只有存在待显示的预测时才定时做纯 DOM 检查（跟随输入框位置与可见性）。
 */
export function createComposerPredictionController(
  deps: ComposerPredictionControllerDeps,
): ComposerPredictionController {
  const attachments = new Set<Attachment>();
  /** 已被接受或忽略的预测所属轮次；每轮只处理一次。 */
  const suppressed = new Map<string, string>();
  let placeholderStyle: PredictionElement | null = null;
  let disposed = false;

  const ensurePlaceholderStyle = () => {
    if (placeholderStyle?.isConnected) return;
    if (typeof document === "undefined") return;
    const style = document.createElement("style") as PredictionElement;
    style.textContent = PLACEHOLDER_STYLE;
    document.body.appendChild(style);
    placeholderStyle = style;
  };

  const removePlaceholderStyle = () => {
    placeholderStyle?.remove();
    placeholderStyle = null;
  };

  const isVisible = (input: PredictionElement) => {
    if (!input.isConnected) return false;
    const rect = input.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    if (
      input.closest(
        '[disabled], [readonly], [aria-disabled="true"], [aria-readonly="true"], [inert]',
      )
    )
      return false;
    for (let node: PredictionElement | null = input; node; node = node.parentElement) {
      const style = window.getComputedStyle(node) as ComputedStyle;
      const display = style.display ?? "";
      const visibility = style.visibility ?? "";
      if (display === "none" || visibility === "hidden") return false;
    }
    return true;
  };

  const composeOverlay = (attachment: Attachment, input: PredictionElement) => {
    if (!attachment.overlay) {
      const overlay = document.createElement("div") as PredictionElement;
      overlay.setAttribute("data-testid", OVERLAY_TEST_ID);
      overlay.setAttribute("aria-hidden", "true");
      overlay.style.position = "fixed";
      overlay.style.pointerEvents = "none";
      overlay.style.zIndex = OVERLAY_Z_INDEX;
      overlay.style.boxSizing = "border-box";
      overlay.style.overflow = "hidden";
      overlay.style.background = "transparent";
      overlay.style.margin = "0";
      const content = document.createElement("div") as PredictionElement;
      content.style.position = "absolute";
      content.style.overflow = "hidden";
      content.style.whiteSpace = "pre-wrap";
      content.style.overflowWrap = "anywhere";
      content.style.wordBreak = "break-word";
      content.style.pointerEvents = "none";
      content.style.userSelect = "none";
      const hintNode = document.createElement("div") as PredictionElement;
      hintNode.style.position = "absolute";
      hintNode.style.top = "4px";
      hintNode.style.right = "10px";
      hintNode.style.padding = "1px 6px";
      hintNode.style.borderRadius = "6px";
      hintNode.style.background = "rgba(127, 127, 127, 0.18)";
      hintNode.style.fontSize = "11px";
      hintNode.style.lineHeight = "1.4";
      hintNode.style.whiteSpace = "nowrap";
      hintNode.style.pointerEvents = "none";
      overlay.appendChild(content);
      overlay.appendChild(hintNode);
      document.body.appendChild(overlay);
      attachment.overlay = overlay;
      attachment.content = content;
      attachment.hintNode = hintNode;
    }
    const overlay = attachment.overlay!;
    const content = attachment.content!;
    const hintNode = attachment.hintNode!;
    const rect = input.getBoundingClientRect();
    const computed = window.getComputedStyle(input) as ComputedStyle;
    const px = (name: string) => {
      const raw = computed[name] ?? computed.getPropertyValue?.(name) ?? "";
      const value = parseFloat(raw);
      return Number.isFinite(value) ? value : 0;
    };
    const prop = (name: string) => computed[name] ?? computed.getPropertyValue?.(name) ?? "";
    overlay.style.left = `${rect.left}px`;
    overlay.style.top = `${rect.top}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    content.style.left = `${px("borderLeftWidth") + px("paddingLeft")}px`;
    content.style.top = `${px("borderTopWidth") + px("paddingTop")}px`;
    content.style.right = `${px("borderRightWidth") + px("paddingRight")}px`;
    content.style.bottom = `${px("borderBottomWidth") + px("paddingBottom")}px`;
    content.style.fontFamily = prop("fontFamily");
    content.style.fontSize = prop("fontSize");
    content.style.fontWeight = prop("fontWeight");
    content.style.fontStyle = prop("fontStyle");
    content.style.lineHeight = prop("lineHeight");
    content.style.letterSpacing = prop("letterSpacing");
    content.style.textAlign = prop("textAlign");
    content.style.textTransform = prop("textTransform");
    content.style.textIndent = prop("textIndent");
    content.style.color = prop("color");
    content.style.opacity = "0.45";
    hintNode.style.color = prop("color");
    if (attachment.prediction) content.textContent = attachment.prediction.text;
    hintNode.textContent = attachment.hint;
  };

  const hideOverlay = (attachment: Attachment) => {
    attachment.visible = false;
    attachment.input?.removeAttribute(PLACEHOLDER_ATTR);
    attachment.overlay?.remove();
    attachment.overlay = null;
    attachment.content = null;
    attachment.hintNode = null;
  };

  const sync = (attachment: Attachment) => {
    if (attachment.stopped) return;
    const root = attachment.locateRoot();
    let input: PredictionElement | null = null;
    if (root && root.isConnected) {
      input = root.querySelector(INPUT_SELECTOR) as PredictionElement | null;
    }
    if (input !== attachment.input) {
      unbindInput(attachment);
      attachment.root = root;
      attachment.input = input;
      bindInput(attachment, input);
    }
    const prediction = attachment.prediction;
    const suppressedTurn = suppressed.get(attachment.agentId);
    if (
      !input ||
      !prediction ||
      attachment.composing ||
      prediction.sourceTurnId === suppressedTurn ||
      (input.value ?? "") !== "" ||
      isPageHidden() ||
      !isVisible(input)
    ) {
      hideOverlay(attachment);
      return;
    }
    ensurePlaceholderStyle();
    input.setAttribute(PLACEHOLDER_ATTR, "true");
    composeOverlay(attachment, input);
    attachment.visible = true;
  };

  const suppressCurrent = (attachment: Attachment) => {
    const prediction = attachment.prediction;
    if (!prediction || suppressed.get(attachment.agentId) === prediction.sourceTurnId) return;
    suppressed.set(attachment.agentId, prediction.sourceTurnId);
    void deps.dismissPrediction(attachment.agentId, prediction.sourceTurnId).catch(() => {});
  };

  const onKeyDown = (attachment: Attachment) => (event: unknown) => {
    const e = event as KeyboardEventLike;
    if (
      e.key !== "Tab" ||
      e.shiftKey ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.repeat ||
      e.isComposing ||
      attachment.composing ||
      !attachment.visible ||
      !attachment.input
    )
      return;
    const prediction = attachment.prediction;
    if (!prediction || suppressed.get(attachment.agentId) === prediction.sourceTurnId) return;
    const input = attachment.input;
    if ((input.value ?? "") !== "") return;
    if (!deps.writeDraft(attachment.agentId, prediction.text, input)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    suppressed.set(attachment.agentId, prediction.sourceTurnId);
    hideOverlay(attachment);
    void deps.dismissPrediction(attachment.agentId, prediction.sourceTurnId).catch(() => {});
  };

  const onInput = (attachment: Attachment) => () => {
    if (attachment.stopped) return;
    sync(attachment);
    const input = attachment.input;
    if (!input) return;
    if ((input.value ?? "") !== "") suppressCurrent(attachment);
    sync(attachment);
  };

  const onCompositionStart = (attachment: Attachment) => () => {
    attachment.composing = true;
    hideOverlay(attachment);
  };

  const onCompositionEnd = (attachment: Attachment) => () => {
    attachment.composing = false;
    sync(attachment);
  };

  function bindInput(attachment: Attachment, input: PredictionElement | null) {
    if (!input) return;
    input.addEventListener("input", attachment.inputHandler);
    input.addEventListener("compositionstart", attachment.compositionStartHandler);
    input.addEventListener("compositionend", attachment.compositionEndHandler);
    input.addEventListener("keydown", attachment.keydownHandler, true);
  }

  function unbindInput(attachment: Attachment) {
    const input = attachment.input;
    if (!input) return;
    input.removeAttribute(PLACEHOLDER_ATTR);
    input.removeEventListener("input", attachment.inputHandler);
    input.removeEventListener("compositionstart", attachment.compositionStartHandler);
    input.removeEventListener("compositionend", attachment.compositionEndHandler);
    input.removeEventListener("keydown", attachment.keydownHandler, true);
  }

  /** 是否还有需要跟踪显示条件的预测：已接受或已忽略的轮次不再跟踪。 */
  const trackable = (attachment: Attachment) => {
    const prediction = attachment.prediction;
    return (
      !attachment.stopped &&
      prediction !== null &&
      suppressed.get(attachment.agentId) !== prediction.sourceTurnId
    );
  };

  /**
   * 有待显示的预测时定时同步覆盖层：输入框可能移动、被隐藏或换成新节点，这些变化没有事件可听。
   * 没有预测时不调度任何定时器；预测到达由订阅推送触发。
   */
  const schedule = (attachment: Attachment) => {
    attachment.cancelPoll?.();
    attachment.cancelPoll = undefined;
    if (!trackable(attachment)) return;
    const next = () => {
      attachment.cancelPoll = scheduleVisiblePoll(
        tick,
        attachment.visible ? SHOWN_POLL_MS : HIDDEN_POLL_MS,
      );
    };
    const tick = () => {
      attachment.cancelPoll = undefined;
      if (!trackable(attachment)) return;
      sync(attachment);
      if (trackable(attachment)) next();
    };
    next();
  };

  const onPrediction = (attachment: Attachment) => (prediction: ComposerPrediction | null) => {
    if (attachment.stopped) return;
    attachment.prediction = prediction;
    sync(attachment);
    schedule(attachment);
  };

  const attach = (agentId: string, locateRoot: () => Element | null, hint: string) => {
    if (disposed) return () => {};
    const attachment: Attachment = {
      agentId,
      locateRoot,
      hint,
      stopped: false,
      root: null,
      input: null,
      overlay: null,
      content: null,
      hintNode: null,
      prediction: null,
      composing: false,
      visible: false,
      unwatch: undefined,
      cancelPoll: undefined,
      inputHandler: () => {},
      compositionStartHandler: () => {},
      compositionEndHandler: () => {},
      keydownHandler: () => {},
    };
    attachment.inputHandler = onInput(attachment);
    attachment.compositionStartHandler = onCompositionStart(attachment);
    attachment.compositionEndHandler = onCompositionEnd(attachment);
    attachment.keydownHandler = onKeyDown(attachment);
    attachments.add(attachment);
    // 其他挂载已处理过的同一轮次，新挂载也保持忽略。
    sync(attachment);
    attachment.unwatch = deps.watchPrediction(agentId, onPrediction(attachment));
    return () => {
      if (attachment.stopped) return;
      attachment.stopped = true;
      attachment.unwatch?.();
      attachment.unwatch = undefined;
      attachment.cancelPoll?.();
      attachment.cancelPoll = undefined;
      unbindInput(attachment);
      hideOverlay(attachment);
      attachment.input = null;
      attachment.root = null;
      attachment.prediction = null;
      attachments.delete(attachment);
      if (!attachments.size) removePlaceholderStyle();
    };
  };

  return {
    attach,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const attachment of attachments) {
        attachment.stopped = true;
        attachment.unwatch?.();
        attachment.unwatch = undefined;
        attachment.cancelPoll?.();
        unbindInput(attachment);
        hideOverlay(attachment);
      }
      attachments.clear();
      suppressed.clear();
      removePlaceholderStyle();
    },
  };
}
