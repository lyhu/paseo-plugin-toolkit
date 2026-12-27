import {
  getPaseoClient,
  useHosts,
  type PluginClientContext,
  type PluginScreenProps,
  type PluginSidebarItemProps,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { settingsRpc } from "@getpaseo/plugin";
import { useEffect, useSyncExternalStore } from "react";
import { catalogCacheSchema, createCatalog, readHostCatalog } from "./catalog";
import { loadDevicePreferences, readDevicePreference, writeDevicePreference } from "./device";
import { subscribeLocale, tr, useLocale } from "../i18n";
import {
  changeProjectTree,
  DEFAULT_PROJECT_TREE_VIEW_NAME,
  readProjectTree,
  projectTreeSettings,
  projectTreeViewName,
} from "../../shared/project-tree/contracts";
import { createWorkbenchSync } from "./sync";
import { registerWorkbench } from "../workbench/register";
import { useWorkbenchModel } from "../workbench/data";
import { useKnowledgeSpaceHeader } from "../workbench/knowledge-space";
import { ActivitySidebar } from "./activity-sidebar";
import { NavigationView } from "./navigation-view";
import { FOCUS_SEARCH_ACTION } from "./navigation-controls";
import {
  loadNavigationDevice,
  clearNavigationMemoryContext,
  readSidebarTrial,
  subscribeSidebarTrial,
} from "./navigation-device";
import { scheduleVisiblePoll } from "../web/visibility";
import { LegacyProjectTreeScreen, LegacySidebar } from "./legacy-sidebar";

export function registerProjectTree(client: PluginClientContext) {
  const catalog = createCatalog();
  let sourceId: string | null = null;
  let sourceEpoch = 0;
  const preferenceKey = (key: string) => `${sourceId}.${key}`;
  let cachedTree = catalog.read().tree;
  let cachedCatalogs = catalog.read().catalogs;
  let cacheScheduled = false;
  const removeCache = catalog.subscribe(() => {
    const snapshot = catalog.read();
    if (
      !sourceId ||
      !snapshot.initialized ||
      (snapshot.tree === cachedTree && snapshot.catalogs === cachedCatalogs) ||
      cacheScheduled
    )
      return;
    const scheduledEpoch = sourceEpoch;
    const scheduledSource = sourceId;
    cacheScheduled = true;
    queueMicrotask(() => {
      cacheScheduled = false;
      // 若期间切换了 sourceId 或插件已停止，直接丢弃旧 Host 未落盘微任务。
      if (stopped || scheduledEpoch !== sourceEpoch || sourceId !== scheduledSource) return;
      const { tree, catalogs, initialized } = catalog.read();
      if (!initialized || (tree === cachedTree && catalogs === cachedCatalogs)) return;
      writeDevicePreference(`${scheduledSource}.cache`, JSON.stringify({ tree, catalogs }));
      cachedTree = tree;
      cachedCatalogs = catalogs;
    });
  });
  let mode: "custom" | "native" = "custom";
  const listeners = new Set<() => void>();
  const collapsed = new Set<string>();
  let viewName = DEFAULT_PROJECT_TREE_VIEW_NAME;
  let configuration: Promise<void> | null = null;
  function configureSource(id: string) {
    if (configuration && sourceId === id) return configuration;
    sourceId = id;
    const epoch = ++sourceEpoch;
    cacheScheduled = false;
    catalog.resetSource();
    cachedTree = catalog.read().tree;
    cachedCatalogs = catalog.read().catalogs;
    sync.reset();
    collapsed.clear();
    configuration = (async () => {
      await loadDevicePreferences(["cache", "navigationView", "collapsed"].map(preferenceKey));
      if (stopped || sourceEpoch !== epoch || sourceId !== id) return;
      mode =
        readDevicePreference(preferenceKey("navigationView")) === "native" ? "native" : "custom";
      let cached: ReturnType<typeof catalogCacheSchema.parse> | undefined;
      try {
        cached = catalogCacheSchema.parse(
          JSON.parse(readDevicePreference(preferenceKey("cache")) ?? "null"),
        );
      } catch {
        /* A fresh device has no catalog yet. */
      }
      try {
        const saved: unknown = JSON.parse(readDevicePreference(preferenceKey("collapsed")) ?? "[]");
        if (Array.isArray(saved))
          for (const key of saved) if (typeof key === "string") collapsed.add(key);
      } catch {
        /* Ignore stale device preferences. */
      }
      catalog.restore(cached);
      cachedTree = catalog.read().tree;
      cachedCatalogs = catalog.read().catalogs;
      for (const listener of listeners) listener();
    })();
    return configuration;
  }
  function selectNavigation(view: "workbench" | "native") {
    mode = view === "native" ? "native" : "custom";
    if (sourceId) writeDevicePreference(preferenceKey("navigationView"), view);
    for (const listener of listeners) listener();
  }
  const subscribeMode = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const cleanups = new Set<() => void>();
  const addCleanup = (cleanup: () => void) => {
    const stop = () => {
      cleanup();
      cleanups.delete(stop);
    };
    cleanups.add(stop);
    return stop;
  };
  const sync = createWorkbenchSync(catalog, {
    readTree: () => client.rpc(readProjectTree, {}),
    changeTree: (revision, command) => client.rpc(changeProjectTree, { revision, command }),
    readHost: (serverId, demand) => readHostCatalog(getPaseoClient(serverId), serverId, demand),
    sessionDemand: () => new Map(),
  });
  const refreshCatalog = () => sync.refresh();
  function useCatalog(configurationHost: string, demand: boolean | "all" = false) {
    const hosts = useHosts();
    const signature = JSON.stringify(hosts);
    useEffect(() => {
      sync.hosts(hosts);
      let alive = true;
      let release: (() => void) | undefined;
      void configureSource(configurationHost)
        .then(() => {
          if (!alive || stopped) return;
          release = sync.acquire(demand);
        })
        .catch((error: unknown) => {
          if (alive)
            catalog.connection(false, error instanceof Error ? error.message : String(error));
        });
      return addCleanup(() => {
        alive = false;
        release?.();
      });
      // Host summaries are immutable values; avoid restarting demand for a new array identity.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signature, configurationHost, demand]);
    return useSyncExternalStore(catalog.subscribe, catalog.read, catalog.read);
  }
  function Sidebar(props: PluginSidebarItemProps) {
    const snapshot = useCatalog(props.host.id, props.layout.platform === "web");
    const selectedMode = useSyncExternalStore(
      subscribeMode,
      () => mode,
      () => mode,
    );
    return (
      <LegacySidebar
        props={props}
        client={client}
        snapshot={snapshot}
        selectedMode={selectedMode}
        collapsed={collapsed}
        viewName={viewName}
        refreshCatalog={refreshCatalog}
        selectNavigation={selectNavigation}
        persistCollapsed={() => {
          if (sourceId)
            writeDevicePreference(preferenceKey("collapsed"), JSON.stringify([...collapsed]));
        }}
        addCleanup={addCleanup}
      />
    );
  }
  function Screen(props: PluginScreenProps) {
    const snapshot = useCatalog(props.host.id);
    const selectedMode = useSyncExternalStore(
      subscribeMode,
      () => mode,
      () => mode,
    );
    return (
      <LegacyProjectTreeScreen
        props={props}
        client={client}
        catalog={catalog}
        snapshot={snapshot}
        selectedMode={selectedMode}
        refreshCatalog={refreshCatalog}
        selectNavigation={selectNavigation}
      />
    );
  }

  let configurationHost: string | null = null;
  let configurationLabel = "";
  let trialCleanup: (() => void) | null = null;
  let trialEnabled = false;

  async function resolveConfigurationHost(): Promise<string | null> {
    if (configurationHost) return configurationHost;
    if (sourceId) {
      configurationHost = sourceId;
      return configurationHost;
    }
    try {
      const result = await client.paseo?.hosts?.list?.();
      if (result?.self?.serverId) {
        configurationHost = result.self.serverId;
        configurationLabel = result.self.label || result.self.serverId;
        return configurationHost;
      }
    } catch {
      /* 未解析时保留旧入口 */
    }
    return null;
  }

  function bindTrialSubscription(hostId: string) {
    if (trialCleanup) return;
    trialEnabled = readSidebarTrial(hostId);
    trialCleanup = subscribeSidebarTrial(hostId, () => {
      const nextTrial = readSidebarTrial(hostId);
      if (nextTrial === trialEnabled) return;
      trialEnabled = nextTrial;
      if (!trialEnabled) clearNavigationMemoryContext(hostId);
      if (enabled && !stopped) void applyRegistrations();
    });
  }

  function BoundView(props: PluginSidebarViewProps) {
    useLocale();
    const hostId = configurationHost ?? sourceId ?? "";
    const snapshot = useCatalog(hostId, false);
    const model = useWorkbenchModel(
      client,
      { host: { id: hostId, label: configurationLabel || hostId } },
      snapshot,
      refreshCatalog,
      "sidebar",
    );
    useKnowledgeSpaceHeader(client, model.ai);
    if (!hostId) return null;
    return (
      <ActivitySidebar
        client={client}
        dismiss={props.dismiss}
        layout={props.layout}
        local={{ id: hostId, label: configurationLabel || hostId }}
        theme={props.theme}
        open={(input) => {
          void client.openScreen(input);
          props.dismiss();
        }}
      >
        <NavigationView
          {...props}
          configurationHost={hostId}
          model={model}
          snapshot={snapshot}
          client={client}
        />
      </ActivitySidebar>
    );
  }

  const registerCommon = () => [
    registerWorkbench(client, (props) =>
      useWorkbenchModel(client, props, useCatalog(props.host.id, "all"), refreshCatalog),
    ),
    client.addScreen({ id: "project-tree", title: viewName, Component: Screen }),
  ];

  /**
   * 「聚焦侧栏搜索」动作与默认快捷键 Shift+Cmd/Ctrl+S：由已挂载的导航视图通过 useActionHandler 处理，
   * 侧栏未挂载时不做任何事。旧版 Paseo 缺少该能力时静默跳过。
   */
  const registerFocusSearch = () => {
    const focusCleanups: Array<() => void | Promise<void>> = [];
    if (typeof client.addAction !== "function" || typeof client.addKeybinding !== "function")
      return focusCleanups;
    try {
      focusCleanups.push(
        client.addAction({ id: FOCUS_SEARCH_ACTION, title: tr("聚焦侧栏搜索"), context: "global" }),
      );
      focusCleanups.push(
        client.addKeybinding({ action: FOCUS_SEARCH_ACTION, combo: "Mod+Shift+S" }),
      );
    } catch {
      /* 快捷键不可用时不影响侧栏 */
    }
    return focusCleanups;
  };

  const registerSidebar = () => {
    const canUseSdkView =
      trialEnabled && Boolean(configurationHost) && typeof client.addSidebarView === "function";
    if (canUseSdkView) {
      try {
        return [
          client.addSidebarView({
            id: "workbench-navigation",
            title: viewName,
            Component: BoundView,
          }),
          ...registerFocusSearch(),
        ];
      } catch {
        /* 失败时回退旧入口 */
      }
    }
    return [
      client.addSidebarHeaderItem({
        id: "project-tree",
        title: viewName,
        Component: Sidebar,
      }),
    ];
  };

  let registrations: Array<() => void | Promise<void>> = [];
  let registrationChain = Promise.resolve();
  let registrationEpoch = 0;
  let enabled = false;
  let registeredViewName = viewName;
  let registeredTrial = false;
  let stopped = false;
  let cancelSettingsPoll: (() => void) | undefined;

  function applyRegistrations() {
    const epoch = ++registrationEpoch;
    const run = async () => {
      const previous = registrations;
      registrations = [];
      for (const remove of previous) await remove();
      if (stopped || !enabled || epoch !== registrationEpoch) {
        if (!enabled || stopped) registeredTrial = false;
        return;
      }
      registrations = [...registerCommon(), ...registerSidebar()];
      registeredViewName = viewName;
      registeredTrial = trialEnabled;
    };
    const next = registrationChain.then(run, run);
    registrationChain = next;
    return next;
  }

  let generation = 0;
  async function applySettings(values: ReturnType<typeof projectTreeSettings.schema.parse> | null) {
    if (stopped) return;
    const version = ++generation;
    const next = values?.enabled ?? false;
    const nextViewName = projectTreeViewName(values?.viewName);
    if (values && nextViewName !== viewName) {
      viewName = nextViewName;
      for (const listener of listeners) listener();
    }
    if (next) {
      const hostId = await resolveConfigurationHost();
      if (hostId) await loadNavigationDevice(hostId);
      if (stopped || version !== generation) return;
      if (hostId) bindTrialSubscription(hostId);
    }
    if (
      next !== enabled ||
      (enabled && (viewName !== registeredViewName || trialEnabled !== registeredTrial))
    ) {
      enabled = next;
      sync.setEnabled(next);
      await applyRegistrations();
    }
  }
  async function refreshSettings() {
    const started = generation;
    try {
      const settings = await client.rpc(settingsRpc(projectTreeSettings.id).read, {});
      if (stopped || started !== generation) return;
      await applySettings(
        settings.status === "ready" ? projectTreeSettings.schema.parse(settings.values) : null,
      );
    } catch {
      /* 配置 Host 重连期间保留上次视图。 */
    } finally {
      if (!stopped)
        cancelSettingsPoll = scheduleVisiblePoll(() => {
          void refreshSettings();
        }, 60_000);
    }
  }
  void refreshSettings();
  const localeCleanup = subscribeLocale(() => {
    if (enabled && !stopped) void applyRegistrations();
  });
  async function dispose() {
    stopped = true;
    sync.dispose();
    cancelSettingsPoll?.();
    cancelSettingsPoll = undefined;
    trialCleanup?.();
    trialCleanup = null;
    if (configurationHost) clearNavigationMemoryContext(configurationHost);
    localeCleanup();
    removeCache();
    for (const cleanup of Array.from(cleanups)) cleanup();
    registrationEpoch += 1;
    await registrationChain;
    const previous = registrations;
    registrations = [];
    for (const remove of previous) await remove();
  }
  return { applySettings, dispose };
}
