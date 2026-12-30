import { Platform } from "react-native";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  claimDraftPredictionWorkspace,
  requestDraftPrediction,
  type PredictionRequestStatus,
} from "../../shared/composer-prediction/contracts";
import type { Document, Element, MutationObserverApi, Window } from "../platform/web/dom-types";
import { tr } from "../platform/i18n";
import {
  findDraftComposerInput,
  getDraftComposerAccess,
} from "../platform/host-page/draft-composer";
import {
  createIcon,
  labelElement,
  mix,
  stopEvent,
  visibleImportPill,
  workspaceIdFor,
} from "../platform/host-page/import-pill";
import { feedbackText, FEEDBACK_MS } from "./feedback";

declare const document: Document;
declare const window: Window;
interface MutationRecordLike {
  addedNodes?: ArrayLike<{ nodeType?: number }>;
  removedNodes?: ArrayLike<{ nodeType?: number }>;
  target?: unknown;
}
declare const MutationObserver:
  | (new (callback: (records: MutationRecordLike[]) => void) => MutationObserverApi)
  | undefined;

const TEST_ID = "toolkit-draft-prediction-pill";
/** 「快捷提问」在草稿行中注入的按钮；存在时排在它后面，保持「导入会话 · 快捷提问 · 意图预判」顺序。 */
const QUICK_QUESTIONS_PILL = '[data-testid="toolkit-quick-questions-pill"]';
const SYNC_DEBOUNCE_MS = 100;
const FALLBACK_POLL_INTERVAL_MS = 1000;
const CLAIM_RETRY_MS = 3000;
const MAX_OWNERSHIP_CACHE = 64;
/** Lucide `telescope`，与 Agent 输入框上的「意图预判」图标一致。 */
const ICON_TELESCOPE = [
  "m10.065 12.493-6.18 1.318a.934.934 0 0 1-1.108-.702l-.537-2.15a1.07 1.07 0 0 1 .691-1.265l13.504-4.44",
  "m13.56 11.747 4.332-.924",
  "m16 21-3.105-6.21",
  "M16.485 5.94a2 2 0 0 1 1.455-2.425l1.09-.272a1 1 0 0 1 1.212.727l1.515 6.06a1 1 0 0 1-.727 1.213l-1.09.272a2 2 0 0 1-2.425-1.455z",
  "m6.158 8.633 1.114 4.456",
  "m8 21 3.105-6.21",
  "M14 13a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
];

function isWeb(): boolean {
  return Platform.OS === "web" && typeof document !== "undefined";
}

/**
 * 新建 Agent 草稿输入框上方的「意图预判」按钮。宿主没有给草稿行提供插件接口
 * （`addComposerPill` 需要 agentId），这里与「快捷提问」相同，在「导入会话」旁注入样式一致的按钮。
 *
 * 草稿还没有会话，点击后由服务端根据该工作区最近的用户历史提问预测第一条消息，
 * 生成后直接写入草稿（不发送）；草稿已有内容时需再次点击才替换。
 */
export function createDraftPredictionButton(client: PluginClientContext): () => void {
  if (!isWeb()) return () => {};
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserverApi | null = null;
  let detachSyncListeners: (() => void) | null = null;
  let button: Element | null = null;
  let label: Element | null = null;
  let anchor: Element | null = null;
  let styledPill: Element | null = null;
  let workspaceId = "";
  let ownership: "unknown" | "owned" | "foreign" = "unknown";
  const ownershipByWorkspace = new Map<string, boolean>();
  let claimToken = 0;
  let claimRetry: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  let request = 0;
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
  /** 草稿非空时暂存的预测：草稿未变时再次点击即替换，不重新调用模型。 */
  let pendingReplace: { workspaceId: string; text: string; draft: string } | undefined;
  let baseBackground = "transparent";
  let baseColor = "inherit";
  let hoverBackground = "transparent";
  let hoverColor = "inherit";

  function sync() {
    if (stopped) return;
    const pill = visibleImportPill();
    const nextWorkspaceId = pill ? workspaceIdFor(pill) : "";
    if (!pill || !nextWorkspaceId) {
      detach();
      return;
    }
    if (nextWorkspaceId !== workspaceId) {
      resetRequest();
      workspaceId = nextWorkspaceId;
      const claimed = ownershipByWorkspace.get(nextWorkspaceId);
      ownership = claimed === undefined ? "unknown" : claimed ? "owned" : "foreign";
      if (claimed === undefined) claimOwnership();
    }
    anchor = pill;
    if (ownership === "owned") mountButton(pill);
    else removeButton();
  }

  /** 多个 Host 都会加载插件，只有拥有该工作区的 Host 才挂载按钮。 */
  function claimOwnership() {
    const target = workspaceId;
    if (!target || stopped) return;
    clearClaimRetry();
    const token = ++claimToken;
    void client
      .rpc(claimDraftPredictionWorkspace, { workspaceId: target })
      .then((result) => {
        if (stopped || workspaceId !== target || token !== claimToken) return;
        ownershipByWorkspace.set(target, result.claimed);
        if (ownershipByWorkspace.size > MAX_OWNERSHIP_CACHE) {
          const oldest = ownershipByWorkspace.keys().next().value;
          if (oldest !== undefined) ownershipByWorkspace.delete(oldest);
        }
        ownership = result.claimed ? "owned" : "foreign";
        if (result.claimed) sync();
        else removeButton();
      })
      .catch(() => {
        if (stopped || workspaceId !== target || token !== claimToken) return;
        ownership = "unknown";
        claimRetry = setTimeout(() => {
          claimRetry = undefined;
          claimOwnership();
        }, CLAIM_RETRY_MS);
      });
  }

  function clearClaimRetry() {
    if (claimRetry !== undefined) clearTimeout(claimRetry);
    claimRetry = undefined;
  }

  function mountButton(pill: Element) {
    const parent = pill.parentElement;
    if (!parent) return;
    if (!button) button = buildButton();
    // 只在按钮脱离时插入；每次都校正位置会让多个插件实例反复互换。
    if (button.parentElement !== parent) {
      const quick = parent.querySelector(QUICK_QUESTIONS_PILL);
      const after = quick && quick.parentElement === parent ? quick : pill;
      parent.insertBefore(button, after.nextElementSibling);
    }
    if (styledPill !== pill) {
      styleButton(button, pill);
      styledPill = pill;
    }
  }

  function buildButton(): Element {
    const element = document.createElement("button");
    element.setAttribute("type", "button");
    element.setAttribute("data-testid", TEST_ID);
    const icon = createIcon(ICON_TELESCOPE, 14);
    icon.style.pointerEvents = "none";
    label = document.createElement("span");
    label.style.pointerEvents = "none";
    element.appendChild(icon);
    element.appendChild(label);
    element.addEventListener("click", (event) => {
      stopEvent(event);
      void predict();
    });
    element.addEventListener("mouseenter", () => {
      if (!element.isConnected || inFlight) return;
      element.style.backgroundColor = hoverBackground;
      element.style.color = hoverColor;
    });
    element.addEventListener("mouseleave", () => {
      if (!element.isConnected) return;
      element.style.backgroundColor = baseBackground;
      element.style.color = baseColor;
    });
    present(element, inFlight ? tr("预判中…") : undefined);
    return element;
  }

  /** 更新按钮文案与忙碌状态；不传文案时恢复为「意图预判」。 */
  function present(element: Element | null, text?: string) {
    if (!element) return;
    const value = text ?? tr("意图预判");
    element.setAttribute("aria-label", value);
    element.setAttribute("title", value);
    element.setAttribute("aria-busy", inFlight ? "true" : "false");
    element.style.cursor = inFlight ? "progress" : "pointer";
    element.style.opacity = inFlight ? "0.7" : "1";
    if (label) label.textContent = value;
  }

  function flash(text: string) {
    clearFeedback();
    present(button, text);
    feedbackTimer = setTimeout(() => {
      feedbackTimer = undefined;
      present(button);
    }, FEEDBACK_MS);
  }

  function clearFeedback() {
    if (feedbackTimer !== undefined) clearTimeout(feedbackTimer);
    feedbackTimer = undefined;
  }

  function write(target: string, text: string) {
    pendingReplace = undefined;
    if (getDraftComposerAccess(target)?.write(text)) {
      clearFeedback();
      present(button);
      return;
    }
    flash(tr("无法写入输入框"));
  }

  async function predict() {
    if (stopped || inFlight || !workspaceId) return;
    const target = workspaceId;
    const draft = getDraftComposerAccess(target)?.read() ?? "";
    if (pendingReplace?.workspaceId === target) {
      const pending = pendingReplace;
      if (!draft.trim() || draft === pending.draft) {
        write(target, pending.text);
        return;
      }
      pendingReplace = undefined;
    }
    clearFeedback();
    inFlight = true;
    const token = ++request;
    present(button, tr("预判中…"));
    let status: PredictionRequestStatus | "error";
    let text: string | undefined;
    try {
      const result = await client.rpc(requestDraftPrediction, { workspaceId: target });
      status = result.status;
      text = result.text;
    } catch {
      status = "error";
    }
    if (stopped || token !== request) return;
    inFlight = false;
    if (target !== workspaceId) {
      present(button);
      return;
    }
    if (status !== "generated" || !text) {
      flash(feedbackText(status === "generated" ? "abstained" : status) ?? tr("预判失败"));
      return;
    }
    const current = getDraftComposerAccess(target)?.read() ?? "";
    if (current.trim() && current !== text) {
      pendingReplace = { workspaceId: target, text, draft: current };
      flash(tr("已有草稿，再次点击替换"));
      return;
    }
    write(target, text);
  }

  /** 切换工作区或卸载时放弃进行中的请求与暂存结果。 */
  function resetRequest() {
    request += 1;
    inFlight = false;
    pendingReplace = undefined;
    clearFeedback();
    present(button);
  }

  function styleButton(element: Element, pill: Element) {
    const pillStyle = window.getComputedStyle(pill);
    const pillLabel = labelElement(pill);
    const labelStyle = pillLabel ? window.getComputedStyle(pillLabel) : pillStyle;
    const input = findDraftComposerInput(workspaceId);
    const inputStyle = input ? window.getComputedStyle(input) : labelStyle;
    baseBackground = pillStyle.backgroundColor || "transparent";
    baseColor = labelStyle.color || pillStyle.color || "inherit";
    hoverColor = inputStyle.color || baseColor;
    hoverBackground =
      baseBackground === "transparent"
        ? baseBackground
        : mix(baseBackground, hoverColor || baseColor, 7);
    Object.assign(element.style, {
      appearance: "none",
      webkitAppearance: "none",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      columnGap: pillStyle.gap || "8px",
      minHeight: pillStyle.minHeight || "32px",
      paddingTop: pillStyle.paddingTop || "4px",
      paddingRight: pillStyle.paddingRight || "12px",
      paddingBottom: pillStyle.paddingBottom || "4px",
      paddingLeft: pillStyle.paddingLeft || "12px",
      borderRadius: pillStyle.borderTopLeftRadius || "16px",
      borderWidth: pillStyle.borderTopWidth || "1px",
      borderStyle: pillStyle.borderTopStyle || "solid",
      borderColor: pillStyle.borderTopColor || "transparent",
      backgroundColor: baseBackground,
      color: baseColor,
      fontFamily: labelStyle.fontFamily || pillStyle.fontFamily || "inherit",
      fontSize: labelStyle.fontSize || pillStyle.fontSize || "13px",
      fontWeight: labelStyle.fontWeight || "400",
      lineHeight: labelStyle.lineHeight || "normal",
      whiteSpace: "nowrap",
      boxSizing: "border-box",
      transition: "background-color 120ms ease, color 120ms ease, opacity 120ms ease",
    });
    present(element, inFlight ? tr("预判中…") : undefined);
  }

  function detach() {
    removeButton();
    claimToken += 1;
    clearClaimRetry();
    ownership = "unknown";
    workspaceId = "";
    resetRequest();
  }

  function removeButton() {
    button?.remove();
    button = null;
    label = null;
    anchor = null;
    styledPill = null;
  }

  function scheduleSync() {
    if (stopped || syncTimer !== undefined) return;
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      sync();
    }, SYNC_DEBOUNCE_MS);
  }

  function hasRelevantNodes(nodes: ArrayLike<{ nodeType?: number }> | undefined): boolean {
    if (!nodes) return false;
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (!node || node.nodeType !== 1) continue;
      if (node === button || button?.contains(node)) continue;
      return true;
    }
    return false;
  }

  /** 已挂载时只关心节点移除（按钮或锚点可能被宿主重建），未挂载时新增节点也要检查。 */
  function isRelevantMutation(records: MutationRecordLike[]): boolean {
    if (!Array.isArray(records) || records.length === 0) return true;
    const mounted = Boolean(button?.isConnected && anchor?.isConnected);
    for (const record of records) {
      const target = record.target;
      if (button && (target === button || button.contains(target))) continue;
      if (hasRelevantNodes(record.removedNodes)) return true;
      if (!mounted && hasRelevantNodes(record.addedNodes)) return true;
    }
    return false;
  }

  function start() {
    if (stopped || observer || timer) return;
    if (document.hidden) return;
    if (typeof MutationObserver === "function" && document.body) {
      observer = new MutationObserver((records) => {
        if (isRelevantMutation(records)) scheduleSync();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      if (window.addEventListener && window.removeEventListener) {
        window.addEventListener("resize", scheduleSync);
        window.addEventListener("popstate", scheduleSync);
        detachSyncListeners = () => {
          window.removeEventListener("resize", scheduleSync);
          window.removeEventListener("popstate", scheduleSync);
        };
      }
    } else {
      timer = setInterval(sync, FALLBACK_POLL_INTERVAL_MS);
    }
    sync();
  }

  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    if (syncTimer !== undefined) clearTimeout(syncTimer);
    syncTimer = undefined;
    observer?.disconnect();
    observer = null;
    detachSyncListeners?.();
    detachSyncListeners = null;
  }

  const onVisibilityChange = () => {
    if (stopped) return;
    if (document.hidden) stop();
    else start();
  };
  document.addEventListener?.("visibilitychange", onVisibilityChange);
  start();

  return () => {
    if (stopped) return;
    stop();
    detach();
    stopped = true;
    ownershipByWorkspace.clear();
    document.removeEventListener?.("visibilitychange", onVisibilityChange);
  };
}
