import { sample } from "./market-data";

const agentsFor = (hostId: string) => sample.agents.filter((agent) => agent.hostId === hostId);

export const useProjects = () => sample.projects.map((project) => ({
  hostId: project.serverId,
  id: project.projectId,
  name: project.name,
}));
export const useWorkspaces = () => sample.workspaces.map((workspace) => ({
  hostId: workspace.serverId,
  id: workspace.id,
  name: workspace.name,
}));
export const useAgents = () => sample.agents.map((agent) => ({
  hostId: agent.hostId,
  id: agent.id,
  title: agent.title,
}));
export const useTerminals = () => [];
export const useActionHandler = () => {};

export function getPaseoClient(hostId: string) {
  return {
    workspaces: {
      ref: () => ({ terminals: { create: async () => ({ id: "demo-terminal" }) } }),
    },
    agents: {
      ref: (id: string) => ({
        timeline: { append: async () => ({}) },
        rename: async () => ({}),
        archive: async () => ({}),
        id,
      }),
      list: async () => ({
        subscription: {
          release() {},
          subscribe(observer: any) {
            observer.snapshot({
              entries: agentsFor(hostId).map((agent) => ({ agent })),
              pageInfo: { nextCursor: null },
            });
          },
        },
      }),
    },
  };
}
