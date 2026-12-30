import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import {
  useRpc,
  type PluginOpenScreenInput,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { settingsRpc } from "@getpaseo/plugin";
import { botSettings } from "../../shared/bots/bot";
import { readModels } from "../../shared/models/contracts";
import { projectTreeSettings } from "../../shared/project-tree/contracts";
import { sessionTitleSettings } from "../../shared/session-title/contracts";
import { toolkitSettings, type ToolkitSettings } from "../../shared/settings/plugin";
import { PASEO_REQUIREMENT, TOOLKIT_VERSION } from "../../shared/core/version";
import { confirmDialog } from "../ui/native";
import { currentLocale, tr, useLocale } from "../platform/i18n";
import {
  loadNavigationDevice,
  readHoverCardEnabled,
  readActivitySyncEnabled,
  readSidebarTrial,
  subscribeNavigationDevice,
  subscribeSidebarTrial,
  writeActivitySyncEnabled,
  writeHoverCardEnabled,
  writeSidebarTrial,
} from "../project-tree/navigation-device";
import { ThemeProvider } from "../ui/primitives";
import { InlineError, AnchorContext, type AnchorRegistry } from "./components";
import {
  bindSwitches,
  FEATURES,
  featureSection,
  featureStatus,
  tabSummary,
  type FeatureMeta,
  type FeatureSnapshot,
  type SettingsDocId,
} from "./features";
import { SETTINGS_TABS, SettingsNav } from "./nav";
import { botStats as summarizeBots, BotsDetails, type BotDetailsState } from "./tabs/bots-details";
import { BotsTab } from "./tabs/bots-tab";
import { ConversationTab } from "./tabs/conversation-tab";
import { GeneralTab, type MaintainedDoc } from "./tabs/general-tab";
import { ModelsTab } from "./tabs/models-tab";
import { OverviewTab } from "./tabs/overview-tab";
import { SessionsTab } from "./tabs/sessions-tab";
import { WorkbenchTab } from "./tabs/workbench-tab";
import type { SettingsTabId } from "./types";
import { useSettingsDoc } from "./use-settings-doc";

type Theme = PluginSurfaceProps["theme"];

interface SettingsFallbackProps {
  status: string;
  error?: string | null;
  theme: Theme;
  onReset: () => void;
  onReload: () => void;
}

function SettingsFallback({ status, error, theme, onReload, onReset }: SettingsFallbackProps) {
  const isLoading = status === "loading" || status === "idle";
  return (
    <View
      style={{
        padding: 16,
        borderRadius: 6,
        backgroundColor: theme.colors.surface1,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
        gap: 10,
      }}
    >
      <Text style={{ fontSize: 13, color: theme.colors.foregroundMuted }}>
        {tr(isLoading ? "正在加载设置…" : "设置加载失败或配置无效，请重新加载。")}
      </Text>
      {!isLoading && error ? (
        <Text style={{ fontSize: 12, color: theme.colors.statusDanger }}>{error}</Text>
      ) : null}
      {isLoading ? (
        <View style={{ gap: 8 }}>
          {[1, 2, 3].map((row) => (
            <View
              key={row}
              style={{
                width: row === 2 ? "68%" : "90%",
                height: 12,
                borderRadius: 4,
                backgroundColor: theme.colors.surface2,
              }}
            />
          ))}
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={onReset}>
          <Text style={{ color: theme.colors.statusDanger }}>{tr("恢复默认…")}</Text>
        </Pressable>
      )}
      {!isLoading ? (
        <Pressable
          accessibilityRole="button"
          onPress={onReload}
          style={{
            alignSelf: "flex-start",
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "500", color: theme.colors.foreground }}>
            {tr("重新加载")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 共享模型 Host 默认值是否已配置；与模型设置页共用同一查询缓存。 */
function useModelConfigured(hostId: string): FeatureSnapshot["modelConfigured"] {
  const read = useRpc(readModels);
  const query = useQuery({
    queryKey: ["toolkit", "models", hostId, "host"],
    queryFn: () => read({ workspaceId: undefined }),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  if (query.isError) return "error";
  if (!query.data) return null;
  const model = query.data.defaultModel;
  return Boolean(model.baseUrl.trim() && model.model.trim());
}

/** 本设备侧栏偏好：新版侧栏、悬停摘要卡片与活动页签联动。 */
function useDevicePreferences(hostId: string): FeatureSnapshot["device"] {
  useEffect(() => {
    void loadNavigationDevice(hostId);
  }, [hostId]);
  const subscribe = useCallback(
    (listener: () => void) => {
      const offTrial = subscribeSidebarTrial(hostId, listener);
      const offDevice = subscribeNavigationDevice(hostId, listener);
      return () => {
        offTrial();
        offDevice();
      };
    },
    [hostId],
  );
  const read = useCallback(
    () =>
      `${readSidebarTrial(hostId) ? 1 : 0}${readHoverCardEnabled(hostId) ? 1 : 0}${
        readActivitySyncEnabled(hostId) ? 1 : 0
      }`,
    [hostId],
  );
  const key = useSyncExternalStore(subscribe, read, read);
  return useMemo(
    () => ({ sidebar: key[0] === "1", hoverCard: key[1] === "1", activitySync: key[2] === "1" }),
    [key],
  );
}

function StatusBar({
  theme,
  host,
  state,
}: {
  theme: Theme;
  host: PluginSurfaceProps["host"];
  state: "synced" | "loading" | "saving" | "error" | "failed";
}) {
  const color = {
    synced: theme.colors.statusSuccess ?? "#10b981",
    loading: theme.colors.foregroundMuted,
    saving: theme.colors.foregroundMuted,
    failed: theme.colors.statusDanger,
    error: theme.colors.statusDanger ?? "#ef4444",
  }[state];
  const label = {
    synced: "设置已同步",
    loading: "正在加载设置…",
    saving: "正在保存…",
    failed: "设置操作失败",
    error: "部分设置无法读取",
  }[state];
  return (
    <View
      testID="settings-status-bar"
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
        {tr("Toolkit v{0} · 需 Paseo {1} · 主机 {2}", {
          "0": TOOLKIT_VERSION,
          "1": PASEO_REQUIREMENT,
          "2": host.label || host.id,
        })}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
        <Text style={{ fontSize: 12, color }}>{tr(label)}</Text>
      </View>
    </View>
  );
}

interface ToolkitSettingsScreenProps extends PluginSurfaceProps {
  initialTab?: SettingsTabId;
  onProjectTreeChange?: (values: ReturnType<typeof projectTreeSettings.schema.parse>) => void;
  onSettingsChange?: (values: ToolkitSettings) => void;
  onOpenScreen?: (input: PluginOpenScreenInput) => void;
}

const HIGHLIGHT_MS = 1500;

export function ToolkitSettingsScreen(props: ToolkitSettingsScreenProps) {
  const locale = useLocale();
  const toast = useToast();
  const { theme, host } = props;
  const [activeTab, setActiveTab] = useState<SettingsTabId>(props.initialTab ?? "overview");
  const [botDetails, setBotDetails] = useState<BotDetailsState | null>(null);
  const botStats = botDetails?.stats ?? null;
  const readBots = useRpc(settingsRpc(botSettings.id).read);

  const toolkit = useSettingsDoc(toolkitSettings, props.onSettingsChange);
  const projectTree = useSettingsDoc(projectTreeSettings, props.onProjectTreeChange);
  const sessionTitle = useSettingsDoc(sessionTitleSettings);
  const modelConfigured = useModelConfigured(host.id);
  const device = useDevicePreferences(host.id);

  const failed = (status: string) => status === "error" || status === "invalid";
  const snapshot = useMemo<FeatureSnapshot>(
    () => ({
      toolkit: toolkit.values,
      projectTree: projectTree.values,
      sessionTitle: sessionTitle.values,
      device,
      modelConfigured,
      platform: props.layout?.platform ?? "web",
      failed: {
        toolkit: failed(toolkit.status),
        projectTree: failed(projectTree.status),
        sessionTitle: failed(sessionTitle.status),
      },
    }),
    [
      toolkit.values,
      toolkit.status,
      projectTree.values,
      projectTree.status,
      sessionTitle.values,
      sessionTitle.status,
      device,
      modelConfigured,
      props.layout?.platform,
    ],
  );
  const summaries = useMemo(
    () =>
      Object.fromEntries(SETTINGS_TABS.map((tab) => [tab.id, tabSummary(tab.id, snapshot)])) as {
        [K in SettingsTabId]: ReturnType<typeof tabSummary>;
      },
    [snapshot],
  );

  // ------------------------------------------------------------ 跳转、滚动定位与高亮
  const scrollRef = useRef<ScrollView>(null);
  const tabOffset = useRef(0);
  const pendingFocus = useRef<string | null>(null);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  useEffect(
    () => () => {
      clearTimeout(scrollTimer.current);
      clearTimeout(highlightTimer.current);
    },
    [],
  );

  const anchors = useMemo<AnchorRegistry>(
    () => ({
      highlighted,
      register(id, y) {
        if (pendingFocus.current !== id) return;
        pendingFocus.current = null;
        // 父容器 onLayout 可能晚于子节点触发，下一帧再读取分页偏移。
        scrollTimer.current = setTimeout(() => {
          scrollRef.current?.scrollTo({
            y: Math.max(0, tabOffset.current + y - 8),
            animated: true,
          });
          setHighlighted(id);
          clearTimeout(highlightTimer.current);
          highlightTimer.current = setTimeout(() => setHighlighted(null), HIGHLIGHT_MS);
        }, 0);
      },
    }),
    [highlighted],
  );

  const navigate = (tab: SettingsTabId, section?: string) => {
    clearTimeout(scrollTimer.current);
    pendingFocus.current = section ?? null;
    setActiveTab(tab);
    if (!section) scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  // ------------------------------------------------------------ 写入
  const confirm = (input: { title: string; message: string; confirmLabel: string }) =>
    confirmDialog({ ...input, cancelLabel: tr("取消") });

  const setBots = async (next: boolean) => {
    if (!next) {
      let stats = botStats;
      if (!stats || stats === "error") {
        try {
          const result = await readBots({});
          if (result.status === "ready")
            stats = summarizeBots(botSettings.schema.parse(result.values));
        } catch {
          /* 未能读取统计时仍允许用户确认关闭。 */
        }
      }
      const confirmed = await confirm({
        title: tr("关闭机器人？"),
        message:
          stats && stats !== "error" && stats.routines
            ? tr(
                "将停止 {0} 个启用中的例程调度与后台服务，并隐藏机器人入口；聊天记录与记忆文件保留在 Host。",
                { "0": stats.routines },
              )
            : tr("将停止例程调度等后台服务，并隐藏机器人入口；聊天记录与记忆文件保留在 Host。"),
        confirmLabel: tr("关闭机器人"),
      });
      if (!confirmed) return;
    }
    void toolkit.update({ botsEnabled: next });
  };

  const toggleFeature = (meta: FeatureMeta, next: boolean) => {
    const source = meta.source;
    if (meta.id === "bots") {
      void setBots(next);
      return;
    }
    switch (source.doc) {
      case "toolkit":
        void toolkit.update({ [source.key]: next });
        return;
      case "projectTree":
        void projectTree.update({ enabled: next });
        return;
      case "sessionTitle":
        void sessionTitle.update({ enabled: next });
        return;
      case "device":
        if (source.key === "sidebar") writeSidebarTrial(host.id, next);
        else if (source.key === "activitySync") writeActivitySyncEnabled(host.id, next);
        else writeHoverCardEnabled(host.id, next);
    }
  };

  const busy = {
    toolkit: toolkit.saving,
    projectTree: projectTree.saving,
    sessionTitle: sessionTitle.saving,
  };
  const switchProps = bindSwitches(snapshot, busy, toggleFeature);
  const openModels = () => navigate("models", "model-config");

  // ------------------------------------------------------------ 维护与诊断
  const resetDoc = async (id: SettingsDocId, label: string) => {
    const confirmed = await confirm({
      title: tr("恢复「{0}」为默认值？", { "0": label }),
      message:
        id === "toolkit"
          ? tr(
              "将重置 Toolkit 功能开关、显示偏好与语言，并关闭机器人及其后台服务。工作台、会话命名和设备偏好保持不变。",
            )
          : tr("该设置文档中的全部选项将恢复默认。此操作不可撤销。"),
      confirmLabel: tr("恢复默认"),
    });
    if (!confirmed) return;
    const doc = { toolkit, projectTree, sessionTitle }[id];
    if (await doc.reset()) {
      toast.show(tr("已恢复默认"), { variant: "success" });
    }
  };

  const docs: MaintainedDoc[] = [
    { id: "toolkit" as const, label: tr("Toolkit 功能开关"), doc: toolkit },
    { id: "projectTree" as const, label: tr("工作台设置"), doc: projectTree },
    { id: "sessionTitle" as const, label: tr("会话命名设置"), doc: sessionTitle },
  ].map(({ id, label, doc }) => ({
    id,
    label,
    status: doc.status,
    revision: doc.revision,
    loadError: doc.loadError,
    busy: doc.saving || doc.status === "loading",
    error: doc.error,
    onRetry: doc.canRetry ? doc.retry : undefined,
    onReload: async () => {
      if (
        await confirm({
          title: tr("重新加载「{0}」？", { "0": label }),
          message: tr("将从 Host 重新读取此设置文档。"),
          confirmLabel: tr("重新加载"),
        })
      )
        await doc.reload();
    },
    onReset: () => void resetDoc(id, label),
  }));

  const copyDiagnostics = async () => {
    const lines = [
      `Paseo Toolkit v${TOOLKIT_VERSION} (Paseo ${PASEO_REQUIREMENT})`,
      `Host: ${host.label || "-"} (${host.id})`,
      `Platform: ${snapshot.platform}${props.layout?.compact ? " · compact" : ""}`,
      `Locale: ${currentLocale()} (preference: ${toolkit.values?.language ?? "-"})`,
      `Settings: ${docs.map((doc) => `${doc.id}=${doc.status}@${doc.revision ?? "-"}`).join(", ")}`,
      `Model configured: ${typeof modelConfigured !== "boolean" ? "unknown" : modelConfigured ? "yes" : "no"}`,
      `Features: ${FEATURES.map((meta) => `${meta.id}=${featureStatus(meta, snapshot)}`).join(", ")}`,
    ];
    try {
      await copyText(lines.join("\n"));
      toast.show(tr("诊断信息已复制"), { variant: "success" });
    } catch {
      toast.error(tr("复制失败，请重试。"));
    }
  };

  // ------------------------------------------------------------ 页面
  const anyFailed =
    Object.values(snapshot.failed).some(Boolean) ||
    modelConfigured === "error" ||
    botStats === "error";
  const anyLoading = [toolkit, projectTree, sessionTitle].some((doc) => doc.status === "loading");
  const anySaving =
    botDetails?.saving || [toolkit, projectTree, sessionTitle].some((doc) => doc.saving);
  const barState =
    botDetails?.failed || docs.some((doc) => doc.error)
      ? "failed"
      : anyFailed
        ? "error"
        : anyLoading
          ? "loading"
          : anySaving
            ? "saving"
            : "synced";
  const activeMeta = SETTINGS_TABS.find((t) => t.id === activeTab) ?? SETTINGS_TABS[0]!;
  const isCompact = props.layout?.compact ?? false;
  const fallback = (id: SettingsDocId) => {
    const doc = docs.find((entry) => entry.id === id)!;
    return (
      <SettingsFallback
        status={doc.busy ? "loading" : doc.status}
        error={doc.error ?? doc.loadError}
        theme={theme}
        onReload={doc.onReload}
        onReset={doc.onReset}
      />
    );
  };
  let content: React.ReactNode = null;
  switch (activeTab) {
    case "overview":
      content = (
        <View style={{ gap: 10 }}>
          {docs.map((doc) =>
            doc.error ? (
              <InlineError
                key={doc.id}
                theme={theme}
                message={doc.label + " · " + doc.error}
                onRetry={doc.onRetry}
              />
            ) : null,
          )}
          <OverviewTab
            theme={theme}
            snapshot={snapshot}
            busy={busy}
            onToggle={toggleFeature}
            onOpen={(meta) => {
              if (featureStatus(meta, snapshot) === "error") {
                if (meta.source.doc !== "device" && snapshot.failed[meta.source.doc]) {
                  docs.find((doc) => doc.id === meta.source.doc)?.onReload();
                  return;
                }
                if (meta.model) {
                  openModels();
                  return;
                }
              }
              navigate(meta.tab, featureSection(meta));
            }}
          />
        </View>
      );
      break;
    case "conversation":
      content = toolkit.values ? (
        <ConversationTab
          switchProps={switchProps}
          theme={theme}
          hostId={host.id}
          settings={toolkit.values}
          saving={toolkit.saving}
          onRetry={toolkit.canRetry ? toolkit.retry : undefined}
          error={toolkit.error}
          modelConfigured={modelConfigured}
          onUpdate={(next) => void toolkit.update(next)}
          onOpenModels={openModels}
        />
      ) : (
        fallback("toolkit")
      );
      break;
    case "sessions":
      content =
        sessionTitle.values && toolkit.values ? (
          <SessionsTab
            onRetryTitle={sessionTitle.canRetry ? sessionTitle.retry : undefined}
            onRetryToolkit={toolkit.canRetry ? toolkit.retry : undefined}
            theme={theme}
            sessionTitle={sessionTitle.values}
            sessionTitleSaving={sessionTitle.saving}
            sessionTitleError={sessionTitle.error}
            switchProps={switchProps}
            toolkitError={toolkit.error}
            modelConfigured={modelConfigured}
            onUpdateSessionTitle={(next) => void sessionTitle.update(next)}
            onOpenModels={openModels}
          />
        ) : (
          fallback(sessionTitle.values ? "toolkit" : "sessionTitle")
        );
      break;
    case "workbench":
      content = projectTree.values ? (
        <WorkbenchTab
          switchProps={switchProps}
          onRetry={projectTree.canRetry ? projectTree.retry : undefined}
          theme={theme}
          hostId={host.id}
          viewName={projectTree.values.viewName}
          saving={projectTree.saving}
          saveError={projectTree.error}
          onUpdate={(next) => void projectTree.update(next)}
          confirm={confirm}
        />
      ) : (
        fallback("projectTree")
      );
      break;
    case "bots":
      content = toolkit.values ? (
        <BotsTab
          hostId={host.id}
          onOpenPending={
            props.onOpenScreen
              ? () => props.onOpenScreen?.({ screenId: "bots", params: { view: "pending" } })
              : undefined
          }
          theme={theme}
          enabled={switchProps("bots").value}
          saving={toolkit.saving}
          onRetry={toolkit.canRetry ? toolkit.retry : undefined}
          error={toolkit.error}
          stats={botStats}
          onToggle={switchProps("bots").onValueChange}
          onOpenBots={
            props.onOpenScreen ? () => props.onOpenScreen?.({ screenId: "bots" }) : undefined
          }
          defaults={<BotsDetails theme={theme} host={host} onState={setBotDetails} />}
        />
      ) : (
        fallback("toolkit")
      );
      break;
    case "models":
      content = <ModelsTab theme={theme} host={host} snapshot={snapshot} />;
      break;
    case "general":
      content = (
        <GeneralTab
          theme={theme}
          language={toolkit.values?.language ?? null}
          languageSaving={toolkit.saving}
          onSaveLanguage={(language) => void toolkit.update({ language })}
          docs={docs}
          onCopyDiagnostics={() => void copyDiagnostics()}
        />
      );
      break;
  }

  return (
    <ThemeProvider theme={theme}>
      <View key={locale} style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <View style={{ paddingHorizontal: isCompact ? 12 : 16, paddingTop: 12, paddingBottom: 6 }}>
          <StatusBar theme={theme} host={host} state={barState} />
        </View>

        <View style={{ flex: 1, flexDirection: isCompact ? "column" : "row" }}>
          <SettingsNav
            activeTab={activeTab}
            onSelectTab={(tab) => navigate(tab)}
            compact={isCompact}
            theme={theme}
            summaries={summaries}
          />

          <ScrollView
            ref={scrollRef}
            style={{ flex: 1 }}
            contentContainerStyle={{ padding: isCompact ? 14 : 24, maxWidth: 880, gap: 20 }}
          >
            <View style={{ gap: 4, paddingBottom: 8 }}>
              <Text style={{ fontSize: 20, fontWeight: "600", color: theme.colors.foreground }}>
                {tr(activeMeta.labelKey)}
              </Text>
              <Text style={{ fontSize: 13, color: theme.colors.foregroundMuted }}>
                {tr(activeMeta.descriptionKey)}
              </Text>
            </View>
            <AnchorContext.Provider value={anchors}>
              <View
                key={activeTab}
                testID={`settings-panel-${activeTab}`}
                onLayout={(event) => {
                  tabOffset.current = event.nativeEvent.layout.y;
                }}
              >
                {content}
              </View>
            </AnchorContext.Provider>
          </ScrollView>
        </View>
      </View>
    </ThemeProvider>
  );
}
