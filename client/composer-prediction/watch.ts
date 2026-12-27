import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  watchComposerPrediction,
  type ComposerPrediction,
} from "../../shared/composer-prediction/contracts";

/** 订阅被关闭后的首次重试间隔，之后按指数退避。 */
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;

/**
 * 订阅某个 Agent 的输入框预测。断线重连由宿主自动重新订阅；订阅被拒绝或被关闭（插件处理出错等）
 * 时先清空预测，避免显示过期内容，再按指数退避重新订阅，收到事件后退避归零。返回取消函数。
 */
export function subscribePrediction(
  client: Pick<PluginClientContext, "subscribe">,
  agentId: string,
  onPrediction: (prediction: ComposerPrediction | null) => void,
): () => void {
  let stopped = false;
  let attempt = 0;
  let release: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const retry = () => {
    if (stopped) return;
    onPrediction(null);
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
    attempt += 1;
    timer = setTimeout(open, delay);
  };

  function open() {
    timer = undefined;
    if (stopped) return;
    // 拒绝与关闭可能先后都报告，同一次订阅只重试一次。
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      release = undefined;
      retry();
    };
    try {
      const handle = client.subscribe(
        watchComposerPrediction,
        { agentId },
        (event) => {
          if (stopped || failed) return;
          attempt = 0;
          onPrediction(event.prediction);
        },
        { onClosed: fail },
      );
      if (failed) return;
      release = handle;
      void handle.ready.catch(fail);
    } catch {
      fail();
    }
  }

  open();
  return () => {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const current = release;
    release = undefined;
    current?.();
  };
}
