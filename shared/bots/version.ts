export { TOOLKIT_VERSION as PLUGIN_VERSION } from "../core/version";

export const PLUGIN_ID = "toolkit";

/** 同时接受机器人并入 Toolkit 之前卡片使用的插件 ID，让旧聊天中的卡片仍能渲染。 */
export function isBotPlugin(id: unknown) {
  return id === PLUGIN_ID || id === "paseo-bots";
}
