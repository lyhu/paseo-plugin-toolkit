import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { workbenchThemes } from "./themes";
import { KnowledgeSpaceEntry } from "./knowledge-space";
export function registerWorkbench(client: PluginClientContext) {
  function Screen(props: PluginScreenProps) {
    const openNavigation = props.params.page !== "ai";
    useEffect(() => {
      if (openNavigation) client.openScreen({ screenId: "project-tree" });
    }, [openNavigation]);
    return openNavigation ? null : (
      <KnowledgeSpaceEntry key={props.host.id} {...props} client={client} />
    );
  }
  const cleanups = [
    client.addScreen({ id: "workbench", title: "Workbench", Component: Screen }),
    ...workbenchThemes.map((theme) => client.addTheme(theme)),
  ];
  return async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  };
}
