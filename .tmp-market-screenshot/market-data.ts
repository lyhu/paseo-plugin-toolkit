import base from "../client/project-tree/navigation.fixture.json";
import { createCatalog } from "../client/project-tree/catalog";
import { preferencesSchema } from "../shared/workbench/state";
import {
  nativeProjectPreferences,
  nativeWorkbenchProjects,
} from "../client/workbench/native-projects";

const hostNames: Record<string, string> = {
  a: "Local",
  b: "Mini PC",
  c: "Workstation",
  d: "Dev 02",
  e: "Lab",
};
const tabNames: Record<string, string> = {
  all: "All projects",
  fav: "Favorites",
  dev: "Product development",
  ops: "Maintenance",
  "host-d": "Dev machine",
};
const agentTitles: Record<string, string> = {
  "a:1": "Review migration request",
  "a:2": "Write API documentation",
  "a:3": "Build frontend",
  "a:4": "Sidebar regression",
  "b:1": "Verify release package",
  "c:1": "Update release notes",
  "d:1": "Check routing",
  "d:2": "Background helper",
  "d:3": "Closed session",
  "e:1": "Offline snapshot",
};

export const sample = {
  ...base,
  hosts: base.hosts.map((host) => ({ ...host, label: hostNames[host.serverId] ?? host.label })),
  preferences: {
    ...base.preferences,
    tabs: base.preferences.tabs.map((tab) => ({ ...tab, name: tabNames[tab.id] ?? tab.name })),
  },
  agents: base.agents.map((agent) => ({
    ...agent,
    title: agentTitles[`${agent.hostId}:${agent.id}`] ?? agent.title,
  })),
};

export function marketFixture() {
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
  for (const host of hosts) {
    if (host.status === "online") catalog.update(host.serverId, forHost(host.serverId));
  }
  const snapshot = catalog.read();
  const preferences = preferencesSchema.parse(sample.preferences);
  const prefs = { ...nativeProjectPreferences(snapshot, preferences) };
  return {
    catalog,
    snapshot,
    prefs,
    projects: nativeWorkbenchProjects(snapshot, sample.system),
  };
}
