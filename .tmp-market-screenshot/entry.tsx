import React from "react";
import { createRoot } from "react-dom/client";
import { View } from "react-native";
import { NavigationView } from "../client/project-tree/navigation-view";
import { clearNavigationMemoryContext } from "../client/project-tree/navigation-device";
import { setLocalePreference } from "../client/i18n";
import { marketFixture, sample } from "./market-data";

setLocalePreference("en-US");
clearNavigationMemoryContext();
document.documentElement.lang = "en";

const { snapshot, projects, prefs } = marketFixture();
const activeWorkspace = null;
const activeAgent = null;
const navigation = {
  openProject() {},
  openWorkspace() {},
  openAgent() {},
  openTerminal() {},
};
const client = {
  openScreen() {},
  rpc: async () => ({ renamed: true, archived: true, deleted: true }),
};
const model = {
  hosts: snapshot.hosts.map((host) => ({ id: host.serverId, name: host.label, status: host.status })),
  projects,
  nativeProjects: projects,
  workspaces: [],
  sessions: [],
  preferences: { ...prefs, pinnedWorkspaces: [JSON.stringify(["a", "w3"])] },
  memories: [],
  skills: [],
  plans: [],
  loading: false,
  editable: true,
  ai: { initialized: false, serverId: "a" },
  refresh() {},
  savePreferences: async () => ({}),
  search: async () => ({}),
  setAIReference() {},
  saveMemory: async () => ({}),
  removeMemory: async () => ({}),
  toggleSkill: async () => ({}),
  saveSkill: async () => ({}),
  executePlan: async () => ({}),
  cancelPlan: async () => ({}),
};
const theme = {
  appearance: "light",
  colors: {
    surface0: "#f7f8f6",
    surface1: "#ffffff",
    surface2: "#e9ede8",
    foreground: "#20251f",
    foregroundMuted: "#687066",
    border: "#d9ded6",
    accent: "#147d6f",
    accentForeground: "#ffffff",
    statusSuccess: "#21835b",
  },
};

function Preview() {
  return (
    <View accessibilityRole="region" accessibilityLabel="Paseo Toolkit English sidebar" style={{ flexGrow: 0, flexShrink: 0, width: 480, maxWidth: "100%", height: "100%", backgroundColor: theme.colors.surface0, borderLeftWidth: 1, borderRightWidth: 1, borderColor: theme.colors.border }}>
      <NavigationView
        configurationHost="a"
        model={model as any}
        snapshot={snapshot}
        client={client as any}
        theme={theme as any}
        navigation={navigation as any}
        active={{ workspace: activeWorkspace as any, agent: activeAgent as any }}
        layout={{ compact: false, platform: "web" }}
        dismiss={() => {}}
      />
    </View>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
requestAnimationFrame(() => requestAnimationFrame(() => {
  document.body.setAttribute("data-ready", "true");
}));
console.log(`Rendered ${sample.agents.length} English demo sessions`);
