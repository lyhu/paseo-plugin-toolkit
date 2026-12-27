import { Platform } from "react-native";
import type { Element, Window, WindowConstructors } from "../chat-view/dom";
import { tr } from "../i18n";
import { visibleNode, type WebDocument } from "./dom-types";

declare const document: WebDocument;
declare const window: WindowConstructors & Pick<Window, "getComputedStyle">;
declare const MouseEvent: new (
  type: string,
  options: {
    bubbles: boolean;
    cancelable: boolean;
    clientX: number;
    clientY: number;
    button: number;
  },
) => unknown;

const COMPOSER_INPUT_SELECTOR = "textarea[data-composer-input]";
/**
 * Paseo 会随 Agent 状态改变发送按钮文案：空闲时发送，运行中时引导/中断/排队。
 * 当 `agent.status` 仍显示 idle 但存在后台任务时，若只匹配空闲文案会导致「归档新建」失败。
 */
const SEND_BUTTON_LABELS = [
  "发送消息",
  "发送并引导",
  "发送并中断",
  "消息排队",
  "中断 Agent",
  "Send message",
  "Send and steer",
  "Send and interrupt",
  "Queue message",
  "Interrupt agent",
] as const;
const SEND_BUTTON_SELECTOR = SEND_BUTTON_LABELS.map(
  (label) => `[role="button"][aria-label="${label}"]`,
).join(", ");
const TITLE_MARKER_SELECTOR = '[data-testid^="session-title-composer-"]';
/** 标题标记与输入框之间最多向上查找的层级上限，避免异常 DOM 结构下无限攀升。 */
const PANE_SEARCH_DEPTH = 64;
/** 输入框到其卡片容器（承载附件托盘与发送按钮）的最大向上查找层级。 */
const CARD_SEARCH_DEPTH = 8;
/**
 * 写入 `/clear` 后等待宿主渲染出可用发送按钮的最长时间与轮询间隔。
 * 输入框为空时宿主显示语音按钮而非发送按钮，需等 React 提交 hasText 状态后发送按钮才会出现。
 */
const SEND_BUTTON_WAIT_MS = 1000;
const SEND_BUTTON_POLL_MS = 25;

export interface ComposerAccess {
  read(): string;
  /** 若宿主在读写间隙重建了输入框则返回 false。 */
  write(text: string): boolean;
}

export interface ComposerCandidate {
  value?: string;
  clientWidth: number;
  clientHeight: number;
}

/** 支持读取、填充并提交 `/clear` 的输入框访问桥。 */
export type TitleComposer = ComposerAccess & {
  submitClear(signal: AbortSignal): Promise<boolean>;
};

/** 多个可见候选时不根据已有草稿猜测归属。 */
export function pickComposerInput<T extends ComposerCandidate>(
  candidates: ArrayLike<T>,
): T | undefined {
  let match: T | undefined;
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]!;
    if (candidate.clientWidth <= 0 || candidate.clientHeight <= 0) continue;
    if (match) return undefined;
    match = candidate;
  }
  return match;
}

function editable(input: Element) {
  return !input.closest(
    '[disabled], [readonly], [aria-disabled="true"], [aria-readonly="true"], [inert]',
  );
}

function writeComposerValue(input: Element, text: string): boolean {
  if (!editable(input)) return false;
  const descriptor =
    window.HTMLTextAreaElement &&
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
  // React 内部追踪节点上次的值，必须通过原生 setter 赋值并派发 input 事件才能触发状态更新。
  if (!descriptor?.set || !window.Event) return false;
  (descriptor.set as (value: string) => void).call(input, text);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  input.focus();
  input.setSelectionRange(text.length, text.length);
  return true;
}

/** 封装调用方已定位到的输入框节点。 */
export function createComposerAccess(input: Element | undefined): ComposerAccess | undefined {
  if (!input) return undefined;
  return {
    read: () => input.value ?? "",
    write: (text: string) => writeComposerValue(input, text),
  };
}

/**
 * 查找标题标记所属的独立面板：即仅包含当前这一个可见标题标记的最宽祖先节点。
 */
function markerPane(marker: Element): Element {
  let pane = marker;
  let scope = marker.parentElement;
  for (let depth = 0; scope && depth < PANE_SEARCH_DEPTH; depth += 1) {
    const markers = Array.from(scope.querySelectorAll(TITLE_MARKER_SELECTOR)).filter(visibleNode);
    if (markers.length !== 1) break;
    pane = scope;
    scope = scope.parentElement;
  }
  return pane;
}

/** 仅当面板内存在唯一可见输入框时返回，避免多输入框布局下误操作相邻面板。 */
function paneComposer(marker: Element): { input: Element; owner: Element } | undefined {
  const pane = markerPane(marker);
  const input = pickComposerInput(pane.querySelectorAll(COMPOSER_INPUT_SELECTOR));
  return input ? { input, owner: pane } : undefined;
}

/**
 * 向上查找同时承载附件托盘与发送按钮的输入框卡片容器。
 * 宿主在输入框为空且空闲时以语音按钮替代发送按钮，因此必须在每次使用时重新查找，
 * 且一旦祖先节点包含其他可见输入框就停止，避免误用相邻面板的发送按钮。
 */
function composerCard(input: Element): Element | undefined {
  let scope = input.parentElement;
  for (let depth = 0; scope && depth < CARD_SEARCH_DEPTH; depth += 1, scope = scope.parentElement) {
    const foreign = Array.from(scope.querySelectorAll(COMPOSER_INPUT_SELECTOR)).some(
      (node) => node !== input && visibleNode(node),
    );
    if (foreign) return undefined;
    if (scope.querySelector(SEND_BUTTON_SELECTOR)) {
      const buttons = Array.from(scope.querySelectorAll(SEND_BUTTON_SELECTOR));
      if (
        buttons.some((button) => {
          for (let p = button.parentElement; p && p !== scope; p = p.parentElement) {
            if (p.querySelector(COMPOSER_INPUT_SELECTOR)) return true;
          }
          return false;
        })
      )
        return undefined;
      return scope;
    }
  }
  return undefined;
}

function hiddenByStyle(node: Element) {
  for (let p: Element | null = node; p; p = p.parentElement) {
    const style = window.getComputedStyle?.(p) ?? p.style;
    if (style.display === "none" || style.visibility === "hidden") return true;
  }
  return false;
}
function enabledSendButton(card: Element | undefined): Element | undefined {
  if (!card) return undefined;
  const sends = Array.from(card.querySelectorAll(SEND_BUTTON_SELECTOR)).filter(
    (node) => !node.closest('[hidden], [inert], [aria-hidden="true"]') && !hiddenByStyle(node),
  );
  if (sends.length !== 1) return undefined;
  const send = sends[0]!;
  if (send.getAttribute("aria-disabled") === "true" || send.getAttribute("disabled") !== null)
    return undefined;
  return send;
}

function titleComposerAccess(
  input: Element,
  owner: Element,
  options: { markerId?: string; requireFocus?: boolean },
): TitleComposer | undefined {
  const access = createComposerAccess(input);
  if (!access) return undefined;
  const current = () => {
    if (!visibleNode(input) || !editable(input)) return false;
    if (options.requireFocus && document.activeElement !== input) return false;
    if (options.markerId === undefined) return true;
    // 宿主在 action 型 pill 的 onPress 未结束期间会用加载动画替换按钮图标，标题标记随之
    // 从 DOM 中消失，因此标记缺席不算切换；只有面板里出现其他会话的标记才视为已切换。
    const switched = Array.from(owner.querySelectorAll(TITLE_MARKER_SELECTOR)).some(
      (node) => visibleNode(node) && node.getAttribute("data-testid") !== options.markerId,
    );
    return (
      !switched && pickComposerInput(owner.querySelectorAll(COMPOSER_INPUT_SELECTOR)) === input
    );
  };
  // 存在附件时宿主必定渲染发送按钮，找不到卡片即说明当前没有附件。
  const hasAttachments = () =>
    !!composerCard(input)?.querySelector('[data-testid="composer-attachment-tray"]');
  return {
    read: access.read,
    write(text) {
      if (!current() || hasAttachments()) return false;
      return access.write(text);
    },
    async submitClear(signal) {
      if (signal.aborted) return false;
      if (!current()) throw new Error(tr("当前输入框已隐藏或会话已切换，请回到原会话后重试。"));
      if (hasAttachments()) throw new Error(tr("当前输入框包含附件，请移除后重试归档新建。"));
      const previous = access.read();
      if (!access.write("/clear"))
        throw new Error(tr("无法写入 /clear，请确认当前输入框可编辑后重试。"));
      // 等待宿主提交输入更新并渲染出可用的发送按钮，再通过原生发送按钮触发。
      let clicked = false;
      try {
        let send: Element | undefined;
        for (let waited = 0; ; waited += SEND_BUTTON_POLL_MS) {
          await new Promise((resolve) =>
            setTimeout(resolve, waited === 0 ? 0 : SEND_BUTTON_POLL_MS),
          );
          if (signal.aborted || !current() || hasAttachments() || access.read() !== "/clear")
            return false;
          send = enabledSendButton(composerCard(input));
          if (send) break;
          if (waited >= SEND_BUTTON_WAIT_MS) return false;
        }
        send.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: 0,
            clientY: 0,
          }),
        );
        clicked = true;
        return true;
      } finally {
        if (!clicked && current() && access.read() === "/clear") access.write(previous);
      }
    },
  };
}

/** 在等待命名完成前捕获当前按钮所属面板的输入框，绝不越界回退到相邻面板。 */
export function getTitleComposer(agentId: string): TitleComposer | undefined {
  if (Platform.OS !== "web" || typeof document === "undefined") return undefined;
  const markerId = `session-title-composer-${agentId}`;
  const marker = Array.from(document.body.querySelectorAll(TITLE_MARKER_SELECTOR)).find(
    (node) => node.getAttribute("data-testid") === markerId && visibleNode(node),
  );
  if (!marker) return undefined;
  const pane = paneComposer(marker);
  if (!pane) return undefined;
  return titleComposerAccess(pane.input, pane.owner, { markerId });
}

/** 获取宿主当前聚焦的输入框，适用于按钮渲染在面板外部的布局。 */
export function getFocusedComposer(): TitleComposer | undefined {
  if (Platform.OS !== "web" || typeof document === "undefined") return undefined;
  const focused = document.activeElement;
  const input = focused?.closest(COMPOSER_INPUT_SELECTOR) ?? undefined;
  if (!input || !visibleNode(input)) return undefined;
  return titleComposerAccess(input, input.parentElement ?? input, { requireFocus: true });
}
