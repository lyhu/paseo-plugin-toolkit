import type { RefObject } from "react";
import { Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { CatalogSnapshot, CatalogWorkspace } from "../../workbench/catalog";
import type { WorkbenchProject } from "../../workbench/types";
import type { Branch } from "../navigation";
import { NavButton, navMetrics } from "../../ui/sidebar/style";
import { tr } from "../../platform/i18n";
import { WorkspacePin } from "../navigation-actions";
import { guideStyle, type Palette } from "./rows";

interface SectionColors {
  border: string;
  surface1: string;
  foreground: string;
  foregroundMuted: string;
}

/** 定位失败提示与置顶保存错误提示。 */
export function LocateNotices({
  locateNotice,
  pinError,
  palette,
  colors,
  onClearAndLocate,
}: {
  locateNotice: "filtered" | "missing" | null;
  pinError: boolean;
  palette: Palette;
  colors: SectionColors;
  onClearAndLocate: () => void;
}) {
  return (
    <>
      {locateNotice === "filtered" ? (
        <View
          style={{
            paddingVertical: navMetrics.space.xs,
            paddingLeft: navMetrics.space.md,
            paddingRight: navMetrics.space.xs,
            gap: navMetrics.space.sm,
            borderRadius: navMetrics.radius.box,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text
            style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}
          >
            {tr("当前位置被筛选隐藏")}
          </Text>
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("清除条件并定位")}
            onPress={onClearAndLocate}
            style={{
              minHeight: navMetrics.height.action - 4,
              justifyContent: "center",
              paddingHorizontal: navMetrics.space.sm,
            }}
          >
            <Text
              style={{ color: palette.blue, fontSize: navMetrics.font.meta, fontWeight: "500" }}
            >
              {tr("清除条件并定位")}
            </Text>
          </NavButton>
        </View>
      ) : null}

      {locateNotice === "missing" ? (
        <Text
          style={{
            color: colors.foregroundMuted,
            fontSize: navMetrics.font.meta,
            paddingHorizontal: navMetrics.space.xs,
          }}
        >
          {tr("当前目标已失效")}
        </Text>
      ) : null}

      {pinError && (
        <Text
          accessibilityRole="alert"
          style={{
            color: palette.error,
            fontSize: navMetrics.font.meta,
            paddingHorizontal: navMetrics.space.xs,
          }}
        >
          {tr("置顶设置保存失败，请刷新后重试。")}
        </Text>
      )}
    </>
  );
}

/** 搜索或筛选结果为空时的占位区域。 */
export function EmptySearchState({
  palette,
  muted,
  onClear,
}: {
  palette: Palette;
  muted: string;
  onClear: () => void;
}) {
  return (
    <View style={{ padding: 16, gap: navMetrics.space.sm, alignItems: "center" }}>
      <Icon name="SearchX" size={20} color={muted} />
      <Text style={{ color: muted, fontSize: navMetrics.font.body }}>{tr("没有匹配的结果")}</Text>
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("清筛选")}
        onPress={onClear}
        style={{
          minHeight: navMetrics.height.action,
          justifyContent: "center",
          paddingHorizontal: navMetrics.space.md,
        }}
      >
        <Text style={{ color: palette.blue, fontSize: navMetrics.font.meta, fontWeight: "500" }}>
          {tr("清筛选")}
        </Text>
      </NavButton>
    </View>
  );
}

/** 顶部「已置顶」可折叠区域，混合展示置顶项目与置顶工作区。 */
export function PinnedSection({
  pinnedRows,
  pinsCollapsed,
  pinRoot,
  palette,
  colors,
  projectBranchesByKey,
  workspaceLookup,
  projectLookup,
  onToggle,
  renderPinnedBranch,
  renderPinnedWorkspace,
}: {
  pinnedRows: readonly string[];
  pinsCollapsed: boolean;
  pinRoot: RefObject<View | null>;
  palette: Palette;
  colors: SectionColors;
  projectBranchesByKey: Map<string, Branch>;
  workspaceLookup: Map<string, CatalogWorkspace>;
  projectLookup: Map<string, WorkbenchProject>;
  onToggle: () => void;
  renderPinnedBranch: (branch: Branch) => React.ReactNode;
  renderPinnedWorkspace: (ws: CatalogWorkspace, projectName?: string) => React.ReactNode;
}) {
  return (
    <View
      testID="nav-branch-pinned"
      style={{
        gap: 2,
        paddingBottom: navMetrics.space.sm,
        marginBottom: navMetrics.space.xs,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("已置顶")}
        accessibilityState={{ expanded: !pinsCollapsed }}
        onPress={onToggle}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: navMetrics.height.action,
          gap: 6,
          paddingLeft: navMetrics.space.sm,
          paddingRight: navMetrics.space.sm,
        }}
      >
        <Icon
          name={pinsCollapsed ? "ChevronRight" : "ChevronDown"}
          color={colors.foregroundMuted}
          size={13}
        />
        <WorkspacePin color={colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            color: colors.foregroundMuted,
            fontWeight: "600",
            fontSize: navMetrics.font.meta,
          }}
        >
          {tr("已置顶")}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
          {pinnedRows.length}
        </Text>
      </NavButton>
      {!pinsCollapsed ? (
        <View ref={pinRoot} style={guideStyle(palette, navMetrics.space.sm + 6)}>
          {pinnedRows.map((key) => {
            // 置顶项目整体显示为项目节点，其下包含全部工作区（含单独置顶的工作区）。
            const pinnedProject = projectBranchesByKey.get(key);
            if (pinnedProject) {
              return (
                <View key={key} testID={"pin-row-" + key} style={{ gap: 2 }}>
                  {renderPinnedBranch(pinnedProject)}
                </View>
              );
            }
            const ws = workspaceLookup.get(key);
            if (!ws) return null;
            const project = projectLookup.get(JSON.stringify([ws.serverId, ws.projectId]));
            return (
              <View key={key} testID={"pin-row-" + key} style={{ gap: 2 }}>
                {renderPinnedWorkspace(ws, project?.name)}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** 底部「已隐藏的项目」折叠区，支持恢复项目或清除失效记录。 */
export function HiddenProjectsSection({
  hiddenCount,
  showHidden,
  hiddenProjects,
  staleHiddenKeys,
  hostMap,
  editable,
  restoringProject,
  restoreError,
  palette,
  colors,
  onToggle,
  onRestore,
}: {
  hiddenCount: number;
  showHidden: boolean;
  hiddenProjects: readonly WorkbenchProject[];
  staleHiddenKeys: readonly string[];
  hostMap: Map<string, CatalogSnapshot["hosts"][number]>;
  editable: boolean;
  restoringProject: boolean;
  restoreError: boolean;
  palette: Palette;
  colors: SectionColors;
  onToggle: () => void;
  onRestore: (id: string) => void;
}) {
  return (
    <View>
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("已隐藏的项目（{0}）", { "0": hiddenCount })}
        accessibilityState={{ expanded: showHidden }}
        onPress={onToggle}
        style={{
          minHeight: navMetrics.height.header,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          paddingHorizontal: navMetrics.space.sm,
        }}
      >
        <Icon
          name={showHidden ? "ChevronDown" : "ChevronRight"}
          size={14}
          color={colors.foregroundMuted}
        />
        <Text style={{ color: colors.foregroundMuted }}>
          {tr("已隐藏的项目（{0}）", { "0": hiddenCount })}
        </Text>
      </NavButton>
      {showHidden &&
        hiddenProjects.map((project) => {
          const hostId = project.instances[0]?.serverId ?? "";
          const label = `${project.name} · ${hostMap.get(hostId)?.label || hostId}`;
          return (
            <View
              key={project.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingLeft: navMetrics.indent,
              }}
            >
              <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground }}>
                {label}
              </Text>
              <NavButton
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={tr("恢复显示：{0}", { "0": label })}
                disabled={!editable || restoringProject}
                onPress={() => onRestore(project.id)}
                style={{
                  minHeight: navMetrics.height.action,
                  justifyContent: "center",
                  paddingHorizontal: navMetrics.space.sm,
                }}
              >
                <Text style={{ color: palette.blue }}>{tr("恢复")}</Text>
              </NavButton>
            </View>
          );
        })}
      {showHidden &&
        staleHiddenKeys.map((staleKey) => (
          <View
            key={`stale-${staleKey}`}
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingLeft: navMetrics.indent,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
              }}
            >
              {tr("失效记录：{0}", { "0": staleKey })}
            </Text>
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("清除失效记录：{0}", { "0": staleKey })}
              disabled={!editable || restoringProject}
              onPress={() => onRestore(staleKey)}
              style={{
                minHeight: navMetrics.height.action,
                justifyContent: "center",
                paddingHorizontal: navMetrics.space.sm,
              }}
            >
              <Text style={{ color: palette.blue }}>{tr("清除")}</Text>
            </NavButton>
          </View>
        ))}
      {restoreError && (
        <Text accessibilityRole="alert" style={{ color: palette.error }}>
          {tr("恢复项目失败，请稍后重试。")}
        </Text>
      )}
    </View>
  );
}
