import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../../i18n";
import {
  DEFAULT_PROJECT_TREE_VIEW_NAME,
  projectTreeViewName,
  projectTreeSettings,
} from "../../../shared/project-tree/contracts";
import {
  readHoverCardEnabled,
  readNavigationOptions,
  readSidebarTrial,
  resetNavigationDevicePreferences,
  subscribeNavigationDevice,
  subscribeSidebarTrial,
  writeHoverCardEnabled,
  writeSidebarTrial,
} from "../../project-tree/navigation-device";
import type { NavigationOptions, SortKey } from "../../project-tree/navigation-sort";
import { InlineError, Section, platformHint } from "../components";
import { featureMeta } from "../features";
import type { z } from "zod";

type TreeValues = z.infer<typeof projectTreeSettings.schema>;

interface WorkbenchTabProps {
  theme: PluginSurfaceProps["theme"];
  hostId: string;
  enabled: boolean;
  viewName: string;
  saving: boolean;
  saveError?: string | null;
  onUpdate: (next: Partial<TreeValues>) => void;
  /** 二次确认；返回 true 才执行重置。 */
  confirm?: (input: { title: string; message: string; confirmLabel: string }) => Promise<boolean>;
}

const MODE_LABEL: Record<NavigationOptions["mode"], string> = {
  project: "项目视图",
  host: "Host 视图",
  name: "名称视图",
  group: "分组视图",
};

const SORT_LABEL: Record<SortKey, string> = {
  "recent-desc": "最近优先",
  "recent-asc": "最早优先",
  "name-asc": "名称 A→Z",
  "name-desc": "名称 Z→A",
};

/** 本设备侧栏导航偏好的一行摘要。 */
export function navigationSummary(options: NavigationOptions): string {
  return [
    tr(MODE_LABEL[options.mode]),
    tr("工作区 {0}", { "0": tr(SORT_LABEL[options.workspaceSort]) }),
    tr("会话 {0}", { "0": tr(SORT_LABEL[options.sessionSort]) }),
    tr(options.includeArchived ? "搜索含归档" : "搜索不含归档"),
  ].join(" · ");
}

function useDeviceValue<T>(
  hostId: string,
  subscribe: (hostId: string, listener: () => void) => () => void,
  read: (hostId: string) => T,
): T {
  const subscribeHost = useCallback(
    (listener: () => void) => subscribe(hostId, listener),
    [hostId, subscribe],
  );
  const snapshot = useCallback(() => read(hostId), [hostId, read]);
  return useSyncExternalStore(subscribeHost, snapshot, snapshot);
}

function readSummary(hostId: string): string {
  return navigationSummary(readNavigationOptions(hostId));
}

/** 工作台：Host 级启用与视图名称，以及本设备的侧栏偏好。 */
export function WorkbenchTab({
  theme,
  hostId,
  enabled,
  viewName,
  saving,
  saveError,
  onUpdate,
  confirm,
}: WorkbenchTabProps) {
  const [draft, setDraft] = useState(viewName);
  useEffect(() => {
    setDraft(viewName);
  }, [viewName]);
  const trialEnabled = useDeviceValue(hostId, subscribeSidebarTrial, readSidebarTrial);
  const hoverCardEnabled = useDeviceValue(hostId, subscribeNavigationDevice, readHoverCardEnabled);
  const summary = useDeviceValue(hostId, subscribeNavigationDevice, readSummary);
  const sidebar = featureMeta("sidebar");
  const hoverCard = featureMeta("hoverCard");

  const commit = () => {
    const next = projectTreeViewName(draft);
    setDraft(next);
    if (next !== viewName) onUpdate({ viewName: next });
  };

  const reset = async () => {
    const confirmed = confirm
      ? await confirm({
          title: tr("恢复本设备侧栏默认偏好？"),
          message: tr("浏览方式、排序、搜索含归档选项与全部折叠状态将恢复默认，不影响分组与置顶。"),
          confirmLabel: tr("恢复默认"),
        })
      : true;
    if (confirmed) resetNavigationDevicePreferences(hostId);
  };

  return (
    <View style={{ gap: 20 }}>
      <Section id="workbench" title={tr("工作台")} scope="host" theme={theme}>
        <SettingsCard>
          <SettingsSwitch
            testID="switch-workbench"
            label={tr("启用工作台")}
            hint={tr("提供跨 Host 侧栏导航、项目分组以及知行空间的技能与记忆。")}
            value={enabled}
            disabled={saving}
            onValueChange={(val) => onUpdate({ enabled: val })}
          />
          <SettingsRow
            label={tr("视图名称")}
            hint={tr("侧栏与工作台页面显示的标题（留空恢复默认）。")}
          >
            <View style={{ gap: 6, width: "100%", maxWidth: 280 }}>
              <TextInput
                value={draft}
                editable={!saving && enabled}
                maxLength={40}
                placeholder={DEFAULT_PROJECT_TREE_VIEW_NAME}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={setDraft}
                onBlur={commit}
                onSubmitEditing={commit}
                style={{
                  color: theme.colors.foreground,
                  borderColor: theme.colors.border,
                  borderWidth: 1,
                  borderRadius: 6,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  fontSize: 14,
                  backgroundColor: enabled ? "transparent" : theme.colors.surface2,
                  opacity: enabled ? 1 : 0.6,
                }}
              />
            </View>
          </SettingsRow>
        </SettingsCard>
        <InlineError message={saveError ?? null} theme={theme} />
      </Section>

      <Section
        id="device-sidebar"
        title={tr("本设备侧栏")}
        scope="device"
        info={enabled ? undefined : tr("需先启用工作台。")}
        theme={theme}
      >
        <SettingsCard>
          <SettingsSwitch
            testID="switch-sidebar"
            label={tr(sidebar.title)}
            hint={tr(
              "开启后通过公开侧栏视图提供全部项目优先的四维导航与实时 Agent 状态；请在「设置 → 侧边栏 → 侧边栏视图」选择对应工作台名称。",
            )}
            value={trialEnabled}
            disabled={!enabled}
            onValueChange={(val) => writeSidebarTrial(hostId, val)}
          />
          <SettingsSwitch
            testID="switch-hoverCard"
            label={tr(hoverCard.title)}
            hint={platformHint(hoverCard.description, hoverCard.webOnly)}
            value={hoverCardEnabled}
            disabled={!enabled || !trialEnabled}
            onValueChange={(val) => writeHoverCardEnabled(hostId, val)}
          />
          <SettingsAction
            testID="reset-navigation"
            label={tr("当前导航偏好")}
            hint={summary}
            actionLabel={tr("恢复默认")}
            disabled={!enabled}
            onPress={() => void reset()}
          />
        </SettingsCard>
      </Section>

      <Section id="workbench-notes" title={tr("使用说明")} theme={theme}>
        <View
          style={{
            padding: 14,
            borderRadius: 6,
            backgroundColor: theme.colors.surface1,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 13, color: theme.colors.foregroundMuted, lineHeight: 20 }}>
            {tr(
              "• 建议仅在长期在线的稳定配置 Host 开启工作台，由其统筹保存分组排序与展示偏好。\n• 左侧导航支持通过「工作台视图｜原生视图」按键直接切换，点击工作区保留原生 Agent 与终端标签。\n• 视图选择跟随当前设备独立保存，分组内容在配置 Host 统一同步。",
            )}
          </Text>
        </View>
      </Section>
    </View>
  );
}
