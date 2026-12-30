import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  claimDraftPredictionWorkspace,
  requestDraftPrediction,
  type PredictionRequestStatus,
} from "../../shared/composer-prediction/contracts";
import type { Element } from "../platform/web/dom-types";
import { tr } from "../platform/i18n";
import { getDraftComposerAccess } from "../platform/host-page/draft-composer";
import {
  createDraftPillButton,
  createDraftPillController,
  isDraftPillWeb,
} from "../platform/host-page/draft-pill-controller";
import { feedbackText, FEEDBACK_MS } from "./feedback";

const TEST_ID = "toolkit-draft-prediction-pill";
/** 「快捷提问」在草稿行中注入的按钮；存在时排在它后面，保持「导入会话 · 快捷提问 · 意图预判」顺序。 */
const QUICK_QUESTIONS_PILL = '[data-testid="toolkit-quick-questions-pill"]';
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

/**
 * 新建 Agent 草稿输入框上方的「意图预判」按钮。宿主没有给草稿行提供插件接口
 * （`addComposerPill` 需要 agentId），这里与「快捷提问」相同，在「导入会话」旁注入样式一致的按钮。
 *
 * 草稿还没有会话，点击后由服务端根据该工作区最近的用户历史提问预测第一条消息，
 * 生成后直接写入草稿（不发送）；草稿已有内容时需再次点击才替换。
 */
export function createDraftPredictionButton(client: PluginClientContext): () => void {
  if (!isDraftPillWeb()) return () => {};
  let stopped = false;
  let label: Element | null = null;
  let inFlight = false;
  let request = 0;
  let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
  /** 草稿非空时暂存的预测：草稿未变时再次点击即替换，不重新调用模型。 */
  let pendingReplace: { workspaceId: string; text: string; draft: string } | undefined;

  const host = createDraftPillController({
    initialEnabled: false,
    claim: (target) => client.rpc(claimDraftPredictionWorkspace, { workspaceId: target }),
    mountAfter(parent, pill) {
      const quick = parent.querySelector(QUICK_QUESTIONS_PILL);
      return quick && quick.parentElement === parent ? quick : pill;
    },
    transition: "background-color 120ms ease, color 120ms ease, opacity 120ms ease",
    buildButton() {
      const built = createDraftPillButton({
        testId: TEST_ID,
        iconPaths: ICON_TELESCOPE,
        getColors: () => host.getColors(),
        canHover: () => !inFlight,
        onClick: () => void predict(),
      });
      label = built.label;
      present(built.element, inFlight ? tr("预判中…") : undefined);
      return built.element;
    },
    onStyled(element) {
      present(element, inFlight ? tr("预判中…") : undefined);
    },
    onWorkspaceChange() {
      resetRequest();
    },
    onDetach() {
      label = null;
      resetRequest();
    },
  });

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
    present(host.getButton(), text);
    feedbackTimer = setTimeout(() => {
      feedbackTimer = undefined;
      present(host.getButton());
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
      present(host.getButton());
      return;
    }
    flash(tr("无法写入输入框"));
  }

  async function predict() {
    const target = host.getWorkspaceId();
    if (stopped || inFlight || !target) return;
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
    present(host.getButton(), tr("预判中…"));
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
    if (target !== host.getWorkspaceId()) {
      present(host.getButton());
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
    present(host.getButton());
  }

  host.setEnabled(true);

  return () => {
    if (stopped) return;
    stopped = true;
    host.dispose();
  };
}
