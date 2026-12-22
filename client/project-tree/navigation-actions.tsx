import { useEffect, useState, type ReactNode } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import {
  getPaseoClient,
  type PluginClientContext,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import {
  archiveTitle,
  deleteSession,
  renameTitle,
  startTitle,
} from "../../shared/session-title/contracts";
import { validManualTitle } from "../../shared/session-title/title";
import { tr } from "../i18n";
import { sessionActionError } from "../session-title/sessions";
import { groupLabel } from "../workbench/groups";
import type { WorkbenchModel } from "../workbench/types";
import { workspaceKey, type LiveState } from "./agent-state";

export interface NavigationMenuAnchor {
  x: number;
  y: number;
}

interface GroupMenuItem {
  label: string;
  icon: string;
  run(): void | Promise<void>;
}

export type NavigationMenuTarget = {
  groupItems?: GroupMenuItem[];
  projectIds?: string[];
  fromGroup?: string;
} & (
  | {
      kind: "project";
      pinKey: string;
      /** 项目的全部历史分支键，用于匹配和清理置顶、隐藏与名称记录。 */
      aliases?: string[];
      name: string;
      /** Paseo 原生项目名；自定义名称清空或与它相同时移除覆盖记录。 */
      originalName?: string;
      removalScope?: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
    }
  | {
      kind: "group-tools";
      name: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
    }
  | {
      kind: "group";
      groupId: string;
      name: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
    }
  | {
      kind: "workspace";
      confirmArchive?: boolean;
      hostId: string;
      workspaceId: string;
      name: string;
      cwd?: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
      /** 菜单顶部的新建项（新建 Agent 会话、新建终端等），由侧栏按平台与能力生成。 */
      createItems?: ReadonlyArray<{ label: string; icon: string; run(): void | Promise<void> }>;
    }
  | {
      kind: "session";
      hostId: string;
      workspaceId: string;
      agentId: string;
      title?: string;
      state: LiveState;
      enabled: boolean;
      busy: boolean;
      anchor: NavigationMenuAnchor;
    }
);

type Step =
  | "menu"
  | "rename"
  | "new-group"
  | "membership"
  | "remove-project"
  | "delete-group"
  | "archive-workspace"
  | "archive-session"
  | "delete-session";

export interface NavigationActionMenuProps {
  target: NavigationMenuTarget | null;
  theme: PluginSurfaceProps["theme"];
  model: Pick<WorkbenchModel, "editable" | "preferences" | "savePreferences" | "refresh">;
  client: Pick<PluginClientContext, "rpc">;
  setPinned(key: string, pinned: boolean, aliases?: readonly string[]): void;
  onClose(): void;
  onGroupDeleted(groupId: string): void;
}

function actionError(cause: unknown) {
  return sessionActionError(cause instanceof Error ? cause.message : String(cause));
}

function targetLabel(target: NavigationMenuTarget) {
  if (target.kind === "session") return target.title || tr("未命名会话");
  return target.name;
}

function unavailableReason(target: NavigationMenuTarget) {
  if (!target.enabled) {
    return target.kind === "group" || target.kind === "project" || target.kind === "group-tools"
      ? tr("配置 Host 当前不可编辑，请等待恢复连接。")
      : tr("当前 Host 离线，暂不可操作");
  }
  if (target.kind === "session" && target.busy) return tr("请等待会话执行完成后再操作");
  return "";
}

export function WorkspacePin({ color }: { color: string }) {
  return (
    <View style={{ transform: [{ rotate: "45deg" }] }}>
      <Icon name="Pin" size={15} color={color} />
    </View>
  );
}

export function NavigationActionMenu({
  target,
  theme,
  model,
  client,
  setPinned,
  onClose,
  onGroupDeleted,
}: NavigationActionMenuProps) {
  const colors = theme.colors;
  const danger = colors.statusDanger ?? "#d9534f";
  const { width, height } = useWindowDimensions();
  const toast = useToast();
  const [menuStep, setStep] = useState<Step>("menu");
  const step =
    target?.kind === "workspace" && target.confirmArchive ? "archive-workspace" : menuStep;
  const [membership, setMembership] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  // 弹窗实际高度在首次布局后测量，用于在靠近屏幕底部时向上避让；测量前使用估算值。
  const [measured, setMeasured] = useState<{ step: Step; height: number } | null>(null);

  useEffect(() => {
    setStep("menu");
    setDraft("");
    setMembership({});
    setPending(false);
    setError("");
    setMeasured(null);
  }, [target]);

  if (!target) return null;

  const popupWidth = Math.min(
    step === "rename" || step === "new-group" || step === "membership"
      ? 300
      : step === "menu"
        ? 220
        : 248,
    width - 16,
  );
  const estimatedHeight =
    step === "membership"
      ? 320
      : step === "rename" || step === "new-group"
        ? 220
        : step === "menu"
          ? 250
          : 190;
  const popupHeight = Math.min(
    measured?.step === step ? measured.height : estimatedHeight,
    height - 16,
  );
  const left = Math.max(8, Math.min(target.anchor.x, width - popupWidth - 8));
  const top = Math.max(8, Math.min(target.anchor.y, height - popupHeight - 8));
  const label = targetLabel(target);
  const key =
    target.kind === "project"
      ? target.pinKey
      : target.kind === "workspace"
        ? workspaceKey(target.hostId, target.workspaceId)
        : "";
  const aliases = target.kind === "project" ? (target.aliases ?? [key]) : [key];
  const pinned = aliases.some((alias) => model.preferences.pinnedWorkspaces.includes(alias));
  const groupEditing = step === "membership" || step === "new-group";
  const groupBlocked = pending || !model.editable;
  const reason = groupEditing
    ? model.editable
      ? ""
      : tr("配置 Host 当前不可编辑，请等待恢复连接。")
    : step === "archive-workspace" && pinned && !model.editable
      ? tr("配置 Host 当前不可编辑，请等待恢复连接。")
      : unavailableReason(target);
  const blocked = pending || Boolean(reason);
  // 项目名称允许留空，表示恢复 Paseo 原生项目名。
  const renameValid =
    target.kind === "project"
      ? draft.trim().length <= 200
      : draft.trim().length > 0 &&
        (target.kind === "session"
          ? validManualTitle(draft)
          : draft.trim().length <= (target.kind === "group" || step === "new-group" ? 120 : 200));

  const close = () => {
    if (pending) return;
    setStep("menu");
    setError("");
    onClose();
  };
  const refreshCatalog = () => {
    try {
      void Promise.resolve(model.refresh()).catch(() => undefined);
    } catch {
      /* 目录会在下一次同步时刷新。 */
    }
  };
  const openRename = () => {
    setDraft(target.kind === "session" ? (target.title ?? "") : target.name);
    setError("");
    setStep("rename");
  };
  const submitRename = async () => {
    if (blocked || !renameValid) return;
    setPending(true);
    setError("");
    try {
      const name = draft.trim();
      if (step === "new-group") {
        const tabs = model.preferences.tabs;
        if (tabs.length >= 101) throw new Error(tr("已达到分组数量上限。"));
        await model.savePreferences({
          tabs: [
            ...tabs,
            {
              id: `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`,
              name,
              kind: "manual",
              projectIds,
            },
          ],
        });
      } else if (target.kind === "project") {
        const projectNames = Object.fromEntries(
          Object.entries(model.preferences.projectNames ?? {}).filter(
            ([entry]) => !aliases.includes(entry),
          ),
        );
        if (name && name !== target.originalName) projectNames[target.pinKey] = name;
        await model.savePreferences({ projectNames });
      } else if (target.kind === "group") {
        if (!model.preferences.tabs.some((tab) => tab.id === target.groupId))
          throw new Error(tr("分组已变化，请关闭后重试。"));
        await model.savePreferences({
          tabs: model.preferences.tabs.map((tab) =>
            tab.id === target.groupId ? { ...tab, name } : tab,
          ),
        });
      } else if (target.kind === "workspace") {
        await getPaseoClient(target.hostId).workspaces.ref(target.workspaceId).setTitle(name);
        refreshCatalog();
      } else if (target.kind === "session") {
        await client.rpc(renameTitle, {
          agentId: target.agentId,
          workspaceId: target.workspaceId,
          previousTitle: target.title ?? null,
          title: name,
        });
        refreshCatalog();
      }
      setPending(false);
      onClose();
    } catch (cause) {
      setPending(false);
      setError(actionError(cause));
    }
  };
  const submitGenerateTitle = async () => {
    if (blocked || target.kind !== "session") return;
    setPending(true);
    setError("");
    try {
      await client.rpc(startTitle, {
        agentId: target.agentId,
        workspaceId: target.workspaceId,
        expectedTitle: target.title ?? null,
      });
      refreshCatalog();
      setPending(false);
      onClose();
    } catch (cause) {
      setPending(false);
      setError(actionError(cause));
    }
  };
  const copyPath = async () => {
    if (pending || target.kind !== "workspace" || !target.cwd) return;
    setPending(true);
    setError("");
    try {
      await copyText(target.cwd);
      setPending(false);
      onClose();
    } catch {
      setPending(false);
      setError(tr("复制失败"));
    }
  };
  /** 复制 agentId 不改变会话状态，执行中的会话也可复制。 */
  const copyAgentId = async () => {
    if (pending || target.kind !== "session") return;
    setPending(true);
    setError("");
    try {
      await copyText(target.agentId);
      setPending(false);
      toast.show(tr("已复制 agentId"), { variant: "success" });
      onClose();
    } catch {
      setPending(false);
      setError(tr("复制失败"));
    }
  };
  const runCreate = async (run: () => void | Promise<void>, disabled = blocked) => {
    if (disabled) return;
    setPending(true);
    setError("");
    try {
      await run();
      setPending(false);
      onClose();
    } catch (cause) {
      setPending(false);
      setError(
        tr("操作失败：{0}", { "0": cause instanceof Error ? cause.message : String(cause) }),
      );
    }
  };
  const submitConfirmed = async () => {
    if (blocked) return;
    setPending(true);
    setError("");
    try {
      if (step === "remove-project" && target.kind === "project") {
        await model.savePreferences({
          hiddenProjects: [
            ...new Set([...(model.preferences.hiddenProjects ?? []), ...projectIds]),
          ],
        });
      } else if (step === "delete-group" && target.kind === "group") {
        if (!model.preferences.tabs.some((tab) => tab.id === target.groupId))
          throw new Error(tr("分组已变化，请关闭后重试。"));
        await model.savePreferences({
          tabs: model.preferences.tabs.filter((tab) => tab.id !== target.groupId),
        });
        onGroupDeleted(target.groupId);
      } else if (step === "archive-workspace" && target.kind === "workspace") {
        await getPaseoClient(target.hostId).workspaces.ref(target.workspaceId).archive();
        if (pinned) setPinned(key, false);
        refreshCatalog();
      } else if (step === "archive-session" && target.kind === "session") {
        const result = await client.rpc(archiveTitle, { agentId: target.agentId });
        if (!result.archived) throw new Error(tr("会话归档未完成，请检查连接后重试。"));
        refreshCatalog();
      } else if (step === "delete-session" && target.kind === "session") {
        const result = await client.rpc(deleteSession, {
          agentId: target.agentId,
          workspaceId: target.workspaceId,
          previousTitle: target.title ?? null,
          confirmed: true,
        });
        if (!result.deleted) throw new Error(tr("永久删除未完成，请重试。"));
        refreshCatalog();
      }
      setPending(false);
      onClose();
    } catch (cause) {
      setPending(false);
      setError(actionError(cause));
    }
  };

  const confirmation = (() => {
    if (step === "remove-project")
      return {
        title: tr("移除项目？"),
        message: tr(
          "仅从当前插件视图隐藏，不会删除 Paseo 原生项目或磁盘文件；可在侧栏底部「已隐藏的项目」中恢复。",
        ),
        confirm: tr("移除项目"),
        danger: false,
      };
    if (step === "delete-group")
      return {
        title: tr("删除分组？"),
        message: tr("仅删除这个分组，不会删除项目、workspace 或会话。"),
        confirm: tr("删除分组"),
        danger: true,
      };
    if (step === "archive-workspace")
      return {
        title: tr("归档 workspace？"),
        message: tr("归档后会从导航中移除，可在归档列表中恢复；不会删除磁盘文件。"),
        confirm: tr("归档 workspace"),
        danger: false,
      };
    if (step === "archive-session")
      return {
        title: tr("归档会话？"),
        message: tr("归档后会从导航中移除，可在归档会话列表中恢复。"),
        confirm: tr("归档会话"),
        danger: false,
      };
    if (step === "delete-session")
      return {
        title: tr("永久删除会话"),
        message: tr("同时删除 Provider 原始历史，无法撤销。项目文件保留。"),
        confirm: tr("确认永久删除"),
        danger: true,
      };
    return null;
  })();

  const menuItem = (
    labelText: string,
    icon: string,
    onPress: () => void,
    options: { danger?: boolean; separatorBefore?: boolean; disabled?: boolean } = {},
  ) => {
    const itemDisabled = options.disabled ?? blocked;
    return (
      <View key={labelText}>
        {options.separatorBefore ? (
          <View
            role="separator"
            style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }}
          />
        ) : null}
        <Pressable
          accessibilityRole="menuitem"
          accessibilityLabel={tr(labelText)}
          accessibilityState={{ disabled: itemDisabled }}
          disabled={itemDisabled}
          onPress={onPress}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            minHeight: 32,
            paddingHorizontal: 8,
            borderRadius: 6,
            opacity: itemDisabled ? 0.45 : 1,
            backgroundColor: pressed || hovered ? colors.surface2 : "transparent",
          })}
        >
          {icon === "Pin" ? (
            <WorkspacePin color={colors.foregroundMuted} />
          ) : (
            <Icon name={icon} size={15} color={options.danger ? danger : colors.foregroundMuted} />
          )}
          <Text style={{ color: options.danger ? danger : colors.foreground, fontSize: 13 }}>
            {tr(labelText)}
          </Text>
        </Pressable>
      </View>
    );
  };

  const dialogButton = (
    text: string,
    onPress: () => void,
    options: { primary?: boolean; danger?: boolean; disabled?: boolean } = {},
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tr(text)}
      accessibilityState={{ disabled: Boolean(options.disabled) }}
      disabled={options.disabled}
      onPress={onPress}
      style={({ pressed }: { pressed: boolean }) => ({
        minHeight: 30,
        paddingHorizontal: 10,
        paddingVertical: 6,
        justifyContent: "center",
        borderRadius: 6,
        borderWidth: 1,
        borderColor: options.danger
          ? danger
          : options.primary
            ? (colors.accent ?? colors.foreground)
            : colors.border,
        backgroundColor: options.primary
          ? (colors.accent ?? colors.foreground)
          : pressed
            ? colors.surface2
            : "transparent",
        opacity: options.disabled ? 0.45 : 1,
      })}
    >
      <Text
        style={{
          color: options.primary ? colors.surface0 : options.danger ? danger : colors.foreground,
          fontSize: 12,
          fontWeight: options.primary ? "600" : "400",
        }}
      >
        {tr(options.disabled && pending ? "正在处理…" : text)}
      </Text>
    </Pressable>
  );

  const manualGroups = model.preferences.tabs.filter(
    (tab) => tab.id !== "all" && tab.kind === "manual",
  );
  const projectIds = target.projectIds ?? [];
  const updateMembership = async (changes: Record<string, boolean>) => {
    await model.savePreferences({
      tabs: model.preferences.tabs.map((tab) => {
        const add = Object.hasOwn(changes, tab.id) ? changes[tab.id] : undefined;
        if (tab.kind !== "manual" || tab.id === "all" || add === undefined) return tab;
        return {
          ...tab,
          projectIds: add
            ? [...new Set([...(tab.projectIds ?? []), ...projectIds])]
            : (tab.projectIds ?? []).filter((id) => !projectIds.includes(id)),
          projectOrder: add
            ? tab.projectOrder
            : tab.projectOrder?.filter((id) => !projectIds.includes(id)),
        };
      }),
    });
  };
  const groupItems = target.groupItems?.map((item) =>
    menuItem(item.label, item.icon, () => void runCreate(item.run, groupBlocked), {
      disabled: groupBlocked,
    }),
  );
  const membershipItems = projectIds.length > 0 && (
    <>
      {menuItem("管理所属分组", "Layers", () => setStep("membership"), { disabled: groupBlocked })}
      {target.fromGroup && manualGroups.some((tab) => tab.id === target.fromGroup)
        ? menuItem(
            "移出当前分组",
            "FolderMinus",
            () =>
              void runCreate(() => updateMembership({ [target.fromGroup!]: false }), groupBlocked),
            { disabled: groupBlocked },
          )
        : null}
      {groupItems}
    </>
  );
  const newGroupItem = menuItem("新建分组", "Plus", () => {
    setDraft("");
    setStep("new-group");
  });
  let content: ReactNode;
  if (step === "rename" || step === "new-group") {
    content = (
      <View style={{ gap: 9 }}>
        <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
          {tr(
            step === "new-group"
              ? "新建分组"
              : target.kind === "project"
                ? "重命名项目"
                : target.kind === "group"
                  ? "重命名分组"
                  : target.kind === "workspace"
                    ? "重命名 workspace"
                    : "重命名会话",
          )}
        </Text>
        <TextInput
          accessibilityLabel={tr(
            step === "new-group"
              ? "分组名称"
              : target.kind === "project"
                ? "项目名称"
                : target.kind === "group"
                  ? "分组名称"
                  : target.kind === "workspace"
                    ? "工作区名称"
                    : "会话标题",
          )}
          value={draft}
          onChangeText={setDraft}
          editable={!pending}
          autoFocus
          maxLength={
            target.kind === "group" || step === "new-group"
              ? 120
              : target.kind === "session"
                ? 400
                : 200
          }
          onSubmitEditing={() => {
            void submitRename();
          }}
          style={{
            color: colors.foreground,
            backgroundColor: colors.surface0,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 6,
            paddingHorizontal: 9,
            paddingVertical: 7,
            fontSize: 13,
          }}
        />
        {target.kind === "project" ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 16 }}>
            {tr("仅影响当前插件视图，不影响 Paseo 原生项目。留空可恢复原名。")}
          </Text>
        ) : null}
        {error ? <Text style={{ color: danger, fontSize: 12 }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
          {dialogButton("取消", close, { disabled: pending })}
          {dialogButton("保存", () => void submitRename(), {
            primary: true,
            disabled: blocked || !renameValid,
          })}
        </View>
      </View>
    );
  } else if (step === "membership") {
    content = (
      <View style={{ gap: 9 }}>
        <Text style={{ color: colors.foreground, fontWeight: "600" }}>{tr("加入分组")}</Text>
        <ScrollView style={{ maxHeight: Math.max(60, Math.min(280, height - 145)) }}>
          {manualGroups.map((tab) => {
            const checked =
              (Object.hasOwn(membership, tab.id) ? membership[tab.id] : undefined) ??
              projectIds.every((id) => tab.projectIds?.includes(id));
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="checkbox"
                accessibilityLabel={groupLabel(tab)}
                accessibilityState={{ checked }}
                disabled={blocked}
                onPress={() => setMembership({ ...membership, [tab.id]: !checked })}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 8 }}
              >
                <Icon
                  name={checked ? "SquareCheck" : "Square"}
                  size={16}
                  color={checked ? colors.accent : colors.foregroundMuted}
                />
                <Text style={{ color: colors.foreground }}>{groupLabel(tab)}</Text>
              </Pressable>
            );
          })}
          {!manualGroups.length && newGroupItem}
        </ScrollView>
        {error ? <Text style={{ color: danger, fontSize: 12 }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
          {dialogButton("取消", close, { disabled: pending })}
          {dialogButton("保存", () => void runCreate(() => updateMembership(membership)), {
            primary: true,
            disabled: blocked || !Object.keys(membership).length,
          })}
        </View>
      </View>
    );
  } else if (confirmation) {
    content = (
      <View style={{ gap: 9 }}>
        <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
          {confirmation.title}
        </Text>
        <Text numberOfLines={2} style={{ color: colors.foreground, fontSize: 12 }}>
          {step === "remove-project" && target.kind === "project" && target.removalScope
            ? `${label} · ${target.removalScope}`
            : label}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          {reason || confirmation.message}
        </Text>
        {error ? <Text style={{ color: danger, fontSize: 12 }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
          {dialogButton("取消", close, { disabled: pending })}
          {dialogButton(confirmation.confirm, () => void submitConfirmed(), {
            danger: confirmation.danger,
            disabled: blocked,
          })}
        </View>
      </View>
    );
  } else {
    content = (
      <View style={{ gap: 1 }}>
        <Text
          numberOfLines={1}
          style={{
            color: colors.foregroundMuted,
            fontSize: 12,
            paddingHorizontal: 8,
            paddingTop: 4,
            paddingBottom: 5,
          }}
        >
          {label}
        </Text>
        <View style={{ height: 1, backgroundColor: colors.border, marginBottom: 4 }} />
        {target.kind === "project" ? (
          <>
            {menuItem("重命名项目", "Pencil", openRename)}
            {membershipItems}
            {projectIds.length > 0 &&
              menuItem(
                "移除项目",
                "EyeOff",
                () => {
                  setError("");
                  setStep("remove-project");
                },
                { separatorBefore: true },
              )}
          </>
        ) : target.kind === "group-tools" ? (
          newGroupItem
        ) : target.kind === "group" ? (
          <>
            {newGroupItem}
            {menuItem("重命名分组", "Pencil", openRename)}
            {groupItems}
            {menuItem(
              "删除分组",
              "Trash2",
              () => {
                setError("");
                setStep("delete-group");
              },
              { danger: true, separatorBefore: true },
            )}
          </>
        ) : target.kind === "workspace" ? (
          <>
            {target.createItems?.map((item) =>
              menuItem(item.label, item.icon, () => void runCreate(item.run)),
            )}
            {menuItem(
              pinned ? "取消置顶工作区" : "置顶工作区",
              "Pin",
              () => {
                setPinned(key, !pinned);
                close();
              },
              {
                disabled: pending || !model.editable,
                separatorBefore: Boolean(target.createItems?.length),
              },
            )}
            {membershipItems}
            {menuItem("重命名 workspace", "Pencil", openRename)}
            {target.cwd
              ? menuItem("复制路径", "Copy", () => void copyPath(), { disabled: pending })
              : null}
            {menuItem(
              "归档 workspace",
              "Archive",
              () => {
                setError("");
                setStep("archive-workspace");
              },
              { separatorBefore: true },
            )}
          </>
        ) : (
          <>
            {menuItem("重命名会话", "Pencil", openRename)}
            {menuItem("生成标题", "Sparkles", () => void submitGenerateTitle())}
            {menuItem("复制 agentId", "Copy", () => void copyAgentId(), {
              disabled: pending,
            })}
            {menuItem(
              "归档会话",
              "Archive",
              () => {
                setError("");
                setStep("archive-session");
              },
              { separatorBefore: true },
            )}
            {menuItem(
              "删除会话",
              "Trash2",
              () => {
                setError("");
                setStep("delete-session");
              },
              { danger: true, separatorBefore: true },
            )}
          </>
        )}
        {target.kind === "group-tools" && groupItems}
        {error ? (
          <Text
            style={{
              color: danger,
              fontSize: 12,
              lineHeight: 16,
              paddingHorizontal: 8,
              paddingTop: 5,
              paddingBottom: 2,
            }}
          >
            {error}
          </Text>
        ) : null}
        {reason ? (
          <Text
            style={{
              color: colors.foregroundMuted,
              fontSize: 12,
              lineHeight: 16,
              paddingHorizontal: 8,
              paddingTop: 5,
              paddingBottom: 2,
            }}
          >
            {reason}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      <View style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("关闭导航操作菜单")}
          onPress={close}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          accessibilityRole={
            step === "rename" || groupEditing ? undefined : step === "menu" ? "menu" : "alert"
          }
          role={step === "rename" || groupEditing ? "dialog" : undefined}
          onLayout={(event) => {
            const next = Math.ceil(event.nativeEvent.layout.height);
            if (next > 0 && (measured?.step !== step || measured.height !== next))
              setMeasured({ step, height: next });
          }}
          accessibilityLabel={`${tr(
            target.kind === "project"
              ? "项目操作"
              : target.kind === "group" || target.kind === "group-tools"
                ? "分组操作"
                : target.kind === "workspace"
                  ? "工作区操作"
                  : "会话操作",
          )}：${label}`}
          style={{
            position: "absolute",
            left,
            top,
            width: popupWidth,
            maxHeight: height - 16,
            overflow: "scroll",
            padding: 6,
            gap: 2,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            elevation: 8,
            boxShadow: "0 6px 24px rgba(0,0,0,0.22)",
          }}
        >
          {content}
        </View>
      </View>
    </Modal>
  );
}
