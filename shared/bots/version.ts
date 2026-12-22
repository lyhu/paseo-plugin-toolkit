export { TOOLKIT_VERSION as PLUGIN_VERSION } from "../version";

export const PLUGIN_ID = "toolkit";

export function isBotPlugin(id: unknown) {
  return id === PLUGIN_ID || id === "paseo-bots";
}
