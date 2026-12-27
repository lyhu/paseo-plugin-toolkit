import {
  useAgent,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { dismissComposerPrediction } from "../../shared/composer-prediction/contracts";
import { domNode } from "../bots/web";
import type { Element } from "../chat-view/dom";
import { tr, useLocale } from "../i18n";
import { findComposerRoot } from "../running-border/dom";
import { createComposerAccess } from "../web/composer-bridge";
import { createComposerPredictionController } from "./controller";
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

/** 输入框预测：在空闲 Agent 的输入框内显示下一步用户消息预测（仅 Web / 桌面端）。 */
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
    dismissPrediction: async (agentId, sourceTurnId) => {
      await client.rpc(dismissComposerPrediction, { agentId, sourceTurnId });
    },
    writeDraft: (agentId, text, input) => {
      const composer = client.composers({ agentId })[0];
      if (composer) {
        try {
          composer.setPrompt(text);
          void composer
            .focus({ selection: { start: text.length, end: text.length } })
            .catch(() => {});
          return true;
        } catch {
          // 输入框 API 暂不可用时回退到直接写入当前可见文本域。
        }
      }
      return createComposerAccess(input)?.write(text) ?? false;
    },
  });
  const removePill = client.addComposerPillItem({
    id: "composer-prediction",
    title: tr("输入框预测"),
    Component: createPredictionAnchor(controller),
  });
  return async () => {
    removePill();
    controller.dispose();
  };
}
