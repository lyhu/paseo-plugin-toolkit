import {
  useAgent,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import {
  dismissComposerPrediction,
  markComposerPredictionShown,
} from "../../shared/composer-prediction/contracts";
import { domNode } from "../platform/web";
import type { Element } from "../platform/web/dom-types";
import { tr, useLocale } from "../platform/i18n";
import { findComposerRoot } from "../running-border/dom";
import { createComposerPredictionController } from "./controller";
import { writePredictionDraft } from "./draft";
import { createDraftPredictionButton } from "./draft-button";
import { registerPredictionRequestPills } from "./request-pills";
import { subscribePrediction } from "./watch";

const ANCHOR_STYLE = { position: "absolute", width: 0, height: 0 } as const;

/**
 * 借「输入框药丸项」拿到 agentId 和所在面板，在空闲时把预测覆盖层挂到该面板的输入框。
 * 运行中、后台 Agent 或仍有后台任务时不显示，与 Codex 一轮结束后的时机一致。
 */
function createPredictionAnchor(controller: ReturnType<typeof createComposerPredictionController>) {
  return function ComposerPredictionAnchor({ agentId }: PluginComposerPillItemProps) {
    const locale = useLocale();
    const idle =
      useAgent(
        agentId,
        (agent) => agent.status === "idle" && !agent.background && agent.backgroundWork.count === 0,
      ) ?? false;
    const anchor = useRef<View>(null);
    const hint = tr("按 Tab 接受");
    useEffect(() => {
      if (!idle || Platform.OS !== "web") return;
      return controller.attach(
        agentId,
        () => findComposerRoot(domNode(anchor.current) as Element | null),
        hint,
      );
    }, [agentId, controller, hint, idle, locale]);
    return idle ? <View ref={anchor} pointerEvents="none" style={ANCHOR_STYLE} /> : null;
  };
}

/**
 * 输入框预测：在空闲 Agent 的输入框内显示下一步用户消息预测（仅 Web / 桌面端）；
 * 同时在输入框上方提供「意图预判」按钮，可随时主动触发一次预测。
 */
export function registerComposerPrediction(
  client: PluginClientContext,
): () => void | Promise<void> {
  if (
    Platform.OS !== "web" ||
    typeof client.addComposerPillItem !== "function" ||
    typeof client.subscribe !== "function"
  )
    return () => {};
  const controller = createComposerPredictionController({
    watchPrediction: (agentId, onPrediction) => subscribePrediction(client, agentId, onPrediction),
    dismissPrediction: async (agentId, sourceTurnId, reason) => {
      await client.rpc(dismissComposerPrediction, { agentId, sourceTurnId, reason });
    },
    markShown: async (agentId, sourceTurnId) => {
      await client.rpc(markComposerPredictionShown, { agentId, sourceTurnId });
    },
    writeDraft: (agentId, text, input) => writePredictionDraft(client, agentId, text, input),
  });
  const removePill = client.addComposerPillItem({
    id: "composer-prediction",
    title: tr("输入框预测"),
    Component: createPredictionAnchor(controller),
  });
  const removeRequestPills =
    typeof client.addComposerPill === "function" ? registerPredictionRequestPills(client) : null;
  // 新建 Agent 的草稿输入框没有会话，「意图预判」改为参考工作区历史提问。
  const removeDraftButton = createDraftPredictionButton(client);
  return async () => {
    removeDraftButton();
    removeRequestPills?.();
    removePill();
    controller.dispose();
  };
}
