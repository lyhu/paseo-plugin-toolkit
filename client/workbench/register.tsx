import type { PluginClientContext } from "@getpaseo/plugin/client";
import { workbenchThemes } from "./themes";

export function registerWorkbenchThemes(client: PluginClientContext) {
  const cleanups = workbenchThemes.map((theme) => client.addTheme(theme));
  return async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  };
}
