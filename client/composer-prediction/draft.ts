import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { Element } from "../platform/web/dom-types";
import { createComposerAccess } from "../platform/host-page/composer-bridge";

/**
 * 把预测写成可编辑草稿，返回是否写入成功；只写入不发送。
 * 优先用宿主输入框 API（`setPrompt` 后把光标放到末尾）；没有可用输入框或调用抛错时，
 * 回退为直接写入当前可见输入框：textarea 用原生 setter + input 事件，Paseo 0.23 起的富文本编辑器
 * 用编辑器事务（见 `createComposerAccess`）；都不可用时返回 false，让 Tab 照常交给宿主。
 */
export function writePredictionDraft(
  client: Pick<PluginClientContext, "composers">,
  agentId: string,
  text: string,
  input: Element,
): boolean {
  const composer = client.composers({ agentId })[0];
  if (composer) {
    try {
      composer.setPrompt(text);
      void composer.focus({ selection: { start: text.length, end: text.length } }).catch(() => {});
      return true;
    } catch {
      // 输入框 API 暂不可用时回退到直接写入当前可见文本域。
    }
  }
  return createComposerAccess(input)?.write(text) ?? false;
}
