import type { PaseoApi } from "../../platform/paseo/types";

// Paseo 只在 RPC handler 与 lifecycle hook 里把 API 交给插件；Toolkit 通过插件入口
// `index.server.ts` 共享同一份原生宿主 API，并在 `attach` 时广播给监听者。这里只记录当前连接与失败原因。
// Paseo 0.23+ 另有插件自身的长期客户端（`server.paseo`），启动时用 `pin` 固定，不再被处理函数顶替。

export type PaseoListener = (paseo: PaseoApi) => void;

export class PaseoConnection {
  private api: PaseoApi | null = null;
  private readonly listeners = new Set<PaseoListener>();
  private borrowed = false;
  private pinned = false;
  bootstrapError: string | null = null;

  /**
   * 固定使用插件自身的长期客户端（Paseo 0.23+ 的 `server.paseo`）。之后各处理函数的
   * `attach(context.paseo)` 一律忽略：那是调用方作用域客户端，处理函数返回后即失效，
   * 而这里的连接会被活动扫描、会话索引、交接通知等后台任务长期持有。
   */
  pin(paseo: PaseoApi): void {
    this.attach(paseo);
    this.pinned = true;
  }

  attach(paseo: PaseoApi, fallback = false): void {
    if (this.pinned) return;
    if (fallback && this.borrowed) return;
    this.borrowed ||= !fallback;
    this.bootstrapError = null;
    if (this.api === paseo) return;
    this.api = paseo;
    for (const listener of this.listeners) listener(paseo);
  }

  onAttach(listener: PaseoListener): () => void {
    this.listeners.add(listener);
    if (this.api) listener(this.api);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 是否已经拿到插件会话提供的 API（而不是 server 自建的 fallback 连接）。 */
  get hasPluginApi(): boolean {
    return this.borrowed;
  }

  get paseo(): PaseoApi | null {
    return this.api;
  }

  /** 当前 Paseo API；未连接时抛出 agent 能展示的错误（bootstrap 失败原因优先）。 */
  requirePaseo(): PaseoApi {
    if (!this.api)
      throw new Error(this.bootstrapError ?? "Paseo is still connecting. Try again shortly.");
    return this.api;
  }
}
