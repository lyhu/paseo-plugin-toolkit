import sample from "./navigation.fixture.json";
import { createCatalog } from "./catalog";
import { preferencesSchema } from "../../shared/workbench/state";
import { nativeProjectPreferences, nativeWorkbenchProjects } from "../workbench/native-projects";
import type { WorkbenchPreferences } from "../workbench/types";

export function navigationFixture() {
  const catalog = createCatalog();
  const hosts = sample.hosts.map((host) => ({
    ...host,
    status: host.status === "online" ? ("online" as const) : ("offline" as const),
  }));
  const forHost = (id: string) => ({
    projects: sample.projects.filter((project) => project.serverId === id),
    workspaces: sample.workspaces.filter((workspace) => workspace.serverId === id),
  });
  catalog.hosts(hosts);
  catalog.restore({ tree: { revision: 0, nodes: [] }, catalogs: { e: forHost("e") } });
  for (const host of hosts)
    if (host.status === "online") catalog.update(host.serverId, forHost(host.serverId));
  const snapshot = catalog.read();
  const prefs: WorkbenchPreferences = {
    ...nativeProjectPreferences(snapshot, preferencesSchema.parse(sample.preferences)),
    layout: "A",
  };
  return {
    catalog,
    snapshot,
    prefs,
    projects: nativeWorkbenchProjects(snapshot, sample.system),
    sample,
  };
}
