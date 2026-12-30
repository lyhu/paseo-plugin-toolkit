import type { ComposerPrediction } from "../../shared/composer-prediction/contracts";
import type { Document, Element, ResizeObserverApi, Window } from "../platform/web/dom-types";
import { COMPOSER_INPUT_SELECTOR } from "../platform/host-page/composer-input";
import { isPageHidden, scheduleVisiblePoll } from "../platform/web/visibility";

declare const document: Document;
declare const window: Window;

/** 宿主输入框：textarea（旧版本）或富文本编辑器（Paseo 0.23+）。 */
const INPUT_SELECTOR = COMPOSER_INPUT_SELECTOR;
/** 富文本编辑器内容为空时宿主加在编辑器上的标记（同时用它的 `::before` 画 placeholder）。 */
const EDITOR_EMPTY_ATTR = "data-empty";
/** 覆盖层挂到 body 上，避免被输入卡片的 `overflow: hidden` 裁剪。 */
const OVERLAY_TEST_ID = "toolkit-composer-prediction";
/** 显示覆盖层时暂时隐藏 placeholder，避免与预测文本重叠。 */
const PLACEHOLDER_ATTR = "data-toolkit-prediction-placeholder";
const PLACEHOLDER_STYLE = [
  `textarea[${PLACEHOLDER_ATTR}="true"]::placeholder { color: transparent !important; }`,
  `[data-prompt-editor][${PLACEHOLDER_ATTR}="true"]::before { color: transparent !important; }`,
].join("\n");
const OVERLAY_Z_INDEX = "900";
/** 预测显示中时刷新覆盖层位置与可显示条件的间隔（纯 DOM 检查，不访问服务端）。 */
const SHOWN_POLL_MS = 500;
/** 有预测但暂不可显示（输入框隐藏、切换面板等）时检查可显示条件的间隔（纯 DOM 检查）。 */
const HIDDEN_POLL_MS = 600;
/** 「按 Tab 接受」提示距覆盖层右边缘的距离，以及与预测文本之间的最小间隔。 */
const HINT_RIGHT_PX = 10;
const HINT_GAP_PX = 6;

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

/**
 * 输入框是否为空：textarea 看 `value`；富文本编辑器没有 `value`，要求文本为空且宿主已标记为空
 * （只看文本会把只含空行的多段落草稿当成空，只看标记会在输入首字的瞬间读到旧状态）。
 */
function isEmptyInput(input: PredictionElement): boolean {
  if (typeof input.value === "string") return input.value === "";
  return (input.textContent ?? "") === "" && input.getAttribute(EDITOR_EMPTY_ATTR) !== null;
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
  dismissPrediction(
    agentId: string,
    sourceTurnId: string,
    reason: "accepted" | "dismissed" | "typed",
  ): Promise<void>;
  /** 某条预测首次显示时上报（只用于本机效果统计）；同一控制器内每条预测只上报一次。 */
  markShown?(agentId: string, sourceTurnId: string): Promise<void>;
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
  input: PredictionElement | null;
  overlay: PredictionElement | null;
  content: PredictionElement | null;
  hintNode: PredictionElement | null;
  prediction: ComposerPrediction | null;
  composing: boolean;
  visible: boolean;
  unwatch: (() => void) | undefined;
  cancelPoll: (() => void) | undefined;
  /** 显示期间跟随输入框尺寸、滚动与窗口缩放重新对齐；隐藏时停止。 */
  stopLayout: (() => void) | undefined;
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
 * 接受只写入草稿并聚焦，不发送；用户输入、按 Tab 接受或按 Esc 忽略都会通知服务端丢弃该预测，
 * 并注明原因（与首次显示一起用于本机效果统计）。
 * 预测由服务端订阅推送；只有存在待显示的预测时才定时做纯 DOM 检查（可见性、输入框替换），
 * 显示期间另外监听尺寸、滚动与窗口缩放，在下一帧重新对齐。
 */
export function createComposerPredictionController(
  deps: ComposerPredictionControllerDeps,
): ComposerPredictionController {
  const attachments = new Set<Attachment>();
  /** 已被接受或忽略的预测所属轮次；每轮只处理一次。 */
  const suppressed = new Map<string, string>();
  /** 已上报显示的预测所属轮次。 */
  const reportedShown = new Map<string, string>();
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

  /** 设置 `style` 对象没有驼峰别名的属性（如带厂商前缀的 line-clamp）。 */
  const setCss = (element: PredictionElement, name: string, value: string) => {
    (
      element.style as unknown as {
        setProperty?(name: string, value: string): void;
      }
    ).setProperty?.(name, value);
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
      // 按可容纳的行数截断并显示省略号，让用户知道还有未显示的内容（接受时写入全文）。
      content.style.display = "-webkit-box";
      setCss(content, "-webkit-box-orient", "vertical");
      content.style.whiteSpace = "pre-wrap";
      content.style.overflowWrap = "anywhere";
      content.style.wordBreak = "break-word";
      content.style.pointerEvents = "none";
      content.style.userSelect = "none";
      const hintNode = document.createElement("div") as PredictionElement;
      hintNode.style.position = "absolute";
      hintNode.style.top = "4px";
      hintNode.style.right = `${HINT_RIGHT_PX}px`;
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
    hintNode.textContent = attachment.hint;
    // 给右上角的提示留出位置，避免与第一行预测文本重叠（未布局时宽度为 0，不预留）。
    const hintWidth = hintNode.getBoundingClientRect?.().width ?? 0;
    const insetTop = px("borderTopWidth") + px("paddingTop");
    const insetBottom = px("borderBottomWidth") + px("paddingBottom");
    const insetRight = px("borderRightWidth") + px("paddingRight");
    content.style.left = `${px("borderLeftWidth") + px("paddingLeft")}px`;
    content.style.top = `${insetTop}px`;
    content.style.right = `${Math.max(insetRight, hintWidth > 0 ? HINT_RIGHT_PX + hintWidth + HINT_GAP_PX : 0)}px`;
    content.style.bottom = `${insetBottom}px`;
    const lineHeight = px("lineHeight") || px("fontSize") * 1.4;
    const lines =
      lineHeight > 0
        ? Math.max(1, Math.floor((rect.height - insetTop - insetBottom) / lineHeight))
        : 1;
    setCss(content, "-webkit-line-clamp", String(lines));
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
  };

  /** 显示期间监听输入框尺寸变化、任意滚动与窗口缩放，合并到下一帧重新对齐。 */
  const watchLayout = (attachment: Attachment) => {
    const input = attachment.input;
    if (attachment.stopLayout || !input) return;
    let frame: number | undefined;
    const realign = () => {
      if (frame !== undefined) return;
      frame = window.requestAnimationFrame(() => {
        frame = undefined;
        sync(attachment);
      });
    };
    window.addEventListener("resize", realign, true);
    window.addEventListener("scroll", realign, true);
    const Observer = (
      globalThis as unknown as {
        ResizeObserver?: new (callback: () => void) => ResizeObserverApi;
      }
    ).ResizeObserver;
    const observer = Observer ? new Observer(realign) : undefined;
    observer?.observe(input);
    attachment.stopLayout = () => {
      attachment.stopLayout = undefined;
      window.removeEventListener("resize", realign, true);
      window.removeEventListener("scroll", realign, true);
      observer?.disconnect();
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  };

  const hideOverlay = (attachment: Attachment) => {
    attachment.stopLayout?.();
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
      !isEmptyInput(input) ||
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
    watchLayout(attachment);
    if (reportedShown.get(attachment.agentId) !== prediction.sourceTurnId) {
      reportedShown.set(attachment.agentId, prediction.sourceTurnId);
      void deps.markShown?.(attachment.agentId, prediction.sourceTurnId).catch(() => {});
    }
  };

  const suppressCurrent = (attachment: Attachment, reason: "dismissed" | "typed") => {
    const prediction = attachment.prediction;
    if (!prediction || suppressed.get(attachment.agentId) === prediction.sourceTurnId) return;
    suppressed.set(attachment.agentId, prediction.sourceTurnId);
    void deps
      .dismissPrediction(attachment.agentId, prediction.sourceTurnId, reason)
      .catch(() => {});
  };

  const consume = (e: KeyboardEventLike) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
  };

  /**
   * 覆盖层可见且输入为空时：`Tab` 接受为草稿（写入成功才拦截按键），`Esc` 忽略本轮预测。
   * 带修饰键、长按重复或输入法组合中的按键一律放行给宿主。
   */
  const onKeyDown = (attachment: Attachment) => (event: unknown) => {
    const e = event as KeyboardEventLike;
    if (
      (e.key !== "Tab" && e.key !== "Escape") ||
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
    if (!isEmptyInput(input)) return;
    if (e.key === "Escape") {
      consume(e);
      suppressCurrent(attachment, "dismissed");
      hideOverlay(attachment);
      return;
    }
    if (!deps.writeDraft(attachment.agentId, prediction.text, input)) return;
    consume(e);
    suppressed.set(attachment.agentId, prediction.sourceTurnId);
    hideOverlay(attachment);
    void deps
      .dismissPrediction(attachment.agentId, prediction.sourceTurnId, "accepted")
      .catch(() => {});
  };

  const onInput = (attachment: Attachment) => () => {
    if (attachment.stopped) return;
    sync(attachment);
    const input = attachment.input;
    if (!input) return;
    if (!isEmptyInput(input)) suppressCurrent(attachment, "typed");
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
    attachment.stopLayout?.();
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
      input: null,
      overlay: null,
      content: null,
      hintNode: null,
      prediction: null,
      composing: false,
      visible: false,
      unwatch: undefined,
      cancelPoll: undefined,
      stopLayout: undefined,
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
      reportedShown.clear();
      removePlaceholderStyle();
    },
  };
}
