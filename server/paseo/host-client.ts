import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { PaseoApi } from "../paseo-types";

// Paseo 0.23 起，RPC 处理函数与订阅上下文里的 `context.paseo` 是「调用方作用域」客户端：
// 处理函数返回（订阅释放）后立即失效，再用会抛出
// `Caller-scoped context.paseo cannot be used after its handler returned`。
// 凡是会比处理函数活得久的工作（`void` 后台任务、定时器、缓存起来的闭包、按需回调）
// 都必须改用插件自身的长期客户端 `server.paseo`；生命周期钩子拿到的就是它。
// 处理函数内同步完成（await 完再返回）的调用仍应使用 `context.paseo`，保留调用方身份。
// 已安装的 SDK 类型（0.22）还没有声明 `server.paseo`，这里统一转换。

/** 插件自身的长期 Paseo 客户端（0.23+）；旧宿主没有时返回 null。 */
export function hostPaseo(server: PluginServerContext): PaseoApi | null {
  return (server as { paseo?: PaseoApi }).paseo ?? null;
}

/** 供后台工作使用的客户端：优先长期客户端；旧宿主的 `context.paseo` 本身就是长期的，直接回退。 */
export function backgroundPaseo(server: PluginServerContext, scoped: PaseoApi): PaseoApi {
  return hostPaseo(server) ?? scoped;
}
