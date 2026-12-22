import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { workbenchThemes } from "./themes";
import type { WorkbenchModelHook } from "./types";
import { tr } from "../i18n";
import { KnowledgeSpaceEntry, KnowledgeContextPanel } from "./knowledge-space";
export function registerWorkbench(client: PluginClientContext, useModel: WorkbenchModelHook) {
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
    client.addWorkspacePanel({
      id: "knowledge-context",
      title: tr("知行上下文"),
      icon: "Brain",
      locations: ["explorer"],
      Component: (props) => (
        <KnowledgeContextPanel {...props} model={useModel({ ...props, params: {} })} />
      ),
    }),
    client.addScreen({ id: "workbench", title: "Workbench", Component: Screen }),
    ...workbenchThemes.map((theme) => client.addTheme(theme)),
  ];
  return async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  };
}
