import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { EntryColorPalette } from "../entry-color/EntryColorPalette";
import { tr } from "../platform/i18n";
import { useLocalFileManager } from "../platform/web/file-manager";
import { sidebarMenuIconSize, sidebarMenuStyles } from "../ui/sidebar/menu";
import { groupLabel, manualGroupsOf, updateGroupMembershipTabs } from "../workbench/groups";
import type { WorkbenchModel } from "../workbench/types";
import {
  projectEntryMarkKeys,
  sessionEntryMarkKey,
  workspaceEntryMarkKey,
} from "../../shared/entry-marks/contracts";
import {
  archiveSession,
  executeConfirmation,
  executeGenerateTitle,
  executeRenameOrNewGroup,
  formatActionError,
  isProjectRemoveBlocked,
  isRenameDraftValid,
  projectRemoveRemaining,
  renameValidationMessage,
  sessionUsesPluginRpcReason,
  targetLabel,
  targetPinAliases,
  targetPinKey,
  unavailableReason,
  type MenuStep,
  type NavigationMenuAnchor,
  type NavigationMenuTarget,
} from "./navigation-action-runner";

export type { NavigationMenuAnchor, NavigationMenuTarget };

export interface NavigationActionMenuProps {
  target: NavigationMenuTarget | null;
  theme: PluginSurfaceProps["theme"];
  model: Pick<
    WorkbenchModel,
    "editable" | "preferences" | "savePreferences" | "updatePinned" | "refresh"
  >;
  client: Pick<PluginClientContext, "rpc">;
  /** 插件配置 Host ID；传入后，仅配置 Host 支持会话重命名、生成标题与永久删除。 */
  configurationHost?: string;
  /** 归档会话后展示右侧「会话列表」，让列表顶部的撤销提示可见。 */
  openSessionList?(workspaceId: string): void;
  setPinned(key: string, pinned: boolean, aliases?: readonly string[]): void;
  onClose(): void;
  onGroupDeleted(groupId: string): void;
}

/** 当前菜单对象的颜色标记键：项目包含历史别名，其他目标只有单个稳定键；无标记目标为空。 */
export function navigationMarkKeys(target: NavigationMenuTarget | null): readonly string[] {
  if (!target) return [];
  switch (target.kind) {
    case "project":
      return projectEntryMarkKeys(target.pinKey, target.aliases);
    case "workspace":
      return [workspaceEntryMarkKey(target.hostId, target.workspaceId)];
    case "session":
      return [sessionEntryMarkKey(target.hostId, target.agentId)];
    default:
      return [];
  }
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
  configurationHost,
  openSessionList,
  setPinned,
  onClose,
  onGroupDeleted,
}: NavigationActionMenuProps) {
  const colors = theme.colors;
  const danger = colors.statusDanger ?? "#d9534f";
  const { width, height } = useWindowDimensions();
  const toast = useToast();
  const [menuStep, setStep] = useState<MenuStep>("menu");
  const step: MenuStep =
    target?.kind === "workspace" && target.confirmArchive ? "archive-workspace" : menuStep;
  const [membership, setMembership] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  /** 多 Host 移除部分完成后尚未移除的项目实例；重试或强制移除只针对它们。 */
  const [removeRemaining, setRemoveRemaining] = useState<string[] | null>(null);
  // 弹窗实际高度在首次布局后测量，用于在靠近屏幕底部时向上避让；测量前使用估算值。
  const [measured, setMeasured] = useState<{ step: MenuStep; height: number } | null>(null);
  const pendingRef = useRef(false);
  const aliveRef = useRef(true);
  /** 本机文件管理器（Finder / 资源管理器 / 文件管理器）；仅桌面端且路径位于本机 daemon 时可用。 */
  const fileManager = useLocalFileManager(target !== null);
  /** 当前菜单对象的颜色标记键；颜色订阅由 EntryColorPalette 自身完成，菜单无需额外订阅。 */
  const markKeys = navigationMarkKeys(target);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    setStep("menu");
    setDraft("");
    setMembership({});
    setPending(false);
    pendingRef.current = false;
    setError("");
    setRemoveRemaining(null);
    setMeasured(null);
  }, [target]);

  if (!target) return null;

  // 菜单步宽 220 可容纳底部颜色标记色板（201px + 面板内边距）；更窄窗口下由色板换行兜底。
  const basePopupWidth = (() => {
    if (step === "rename" || step === "new-group" || step === "membership") return 300;
    if (step === "menu") return 220;
    return 248;
  })();
  const popupWidth = Math.min(basePopupWidth, width - 16);
  // 带色板的菜单高度多预留约 60px；首次布局后仍由 measured 精确校正。
  const estimatedHeight = (() => {
    if (step === "membership") return 320;
    if (step === "rename" || step === "new-group") return 220;
    if (step === "menu") return markKeys.length > 0 ? 340 : 250;
    return 190;
  })();
  const popupHeight = Math.min(
    measured?.step === step ? measured.height : estimatedHeight,
    height - 16,
  );
  const left = Math.max(8, Math.min(target.anchor.x, width - popupWidth - 8));
  const top = Math.max(8, Math.min(target.anchor.y, height - popupHeight - 8));
  const label = targetLabel(target);
  const key = targetPinKey(target);
  const aliases = targetPinAliases(target);
  const pinned = aliases.some((alias) => model.preferences.pinnedWorkspaces.includes(alias));
  const groupEditing = step === "membership" || step === "new-group";
  const groupBlocked = pending || !model.editable;
  const pluginSessionReason = sessionUsesPluginRpcReason(target, configurationHost);
  const pluginSessionActionBlocked =
    step === "delete-session" || (step === "rename" && target.kind === "session");
  const reason = groupEditing
    ? model.editable
      ? ""
      : tr("配置 Host 当前不可编辑，请等待恢复连接。")
    : step === "archive-workspace" && pinned && !model.editable
      ? tr("配置 Host 当前不可编辑，请等待恢复连接。")
      : pluginSessionActionBlocked && pluginSessionReason
        ? pluginSessionReason
        : unavailableReason(target);
  const blocked = pending || Boolean(reason);
  const renameValid = isRenameDraftValid(target, step, draft);

  const refreshCatalog = () => {
    try {
      void Promise.resolve(model.refresh()).catch(() => undefined);
    } catch {
      /* 目录会在下一次同步时刷新。 */
    }
  };
  const runnerContext = {
    model,
    client,
    configurationHost,
    setPinned,
    onGroupDeleted,
    refreshCatalog,
    openSessionList,
  };

  const runGuarded = async (
    task: () => Promise<void>,
    options: { closeOnSuccess?: boolean; onError?: (cause: unknown) => string } = {},
  ) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setError("");
    try {
      await task();
      if (aliveRef.current) {
        setPending(false);
        if (options.closeOnSuccess !== false) onClose();
      }
    } catch (cause) {
      if (aliveRef.current) {
        setPending(false);
        setError(options.onError ? options.onError(cause) : formatActionError(cause));
      }
    } finally {
      pendingRef.current = false;
    }
  };

  const close = () => {
    if (pendingRef.current || pending) return;
    setStep("menu");
    setError("");
    onClose();
  };
  const openRename = () => {
    setDraft(target.kind === "session" ? (target.title ?? "") : target.name);
    setError("");
    setStep("rename");
  };
  const submitRename = async () => {
    if (blocked) return;
    if (!renameValid) {
      setError(renameValidationMessage(target, step, draft));
      return;
    }
    await runGuarded(() => executeRenameOrNewGroup(target, step, draft, runnerContext));
  };
  const submitGenerateTitle = async () => {
    if (blocked || pluginSessionReason || target.kind !== "session") return;
    await runGuarded(() => executeGenerateTitle(target, runnerContext));
  };
  /** 会话归档不再弹确认：直接归档，由右侧会话列表顶部的约 8 秒「撤销归档」兜底。 */
  const submitArchiveSession = async () => {
    if (blocked || target.kind !== "session") return;
    await runGuarded(() => archiveSession(target, runnerContext));
  };
  const copyMenuText = (text: string) =>
    runGuarded(() => copyText(text), { onError: () => tr("复制失败") });
  /** 复制 agentId 不改变会话状态，执行中的会话也可复制。 */
  const copyAgentId = async () => {
    if (pendingRef.current || target.kind !== "session") return;
    await runGuarded(
      async () => {
        await copyText(target.agentId);
        if (aliveRef.current) toast.show(tr("已复制 Agent ID"), { variant: "success" });
      },
      { onError: () => tr("复制失败") },
    );
  };
  const runCreate = async (run: () => void | Promise<void>, disabled = blocked) => {
    if (disabled) return;
    await runGuarded(async () => await run(), {
      onError: (cause) =>
        tr("操作失败：{0}", { "0": cause instanceof Error ? cause.message : String(cause) }),
    });
  };
  const submitConfirmed = async () => {
    if (blocked) return;
    await runGuarded(async () => {
      const effective =
        removeRemaining && target.kind === "project"
          ? { ...target, projectIds: removeRemaining }
          : target;
      try {
        await executeConfirmation(effective, step, pinned, runnerContext);
      } catch (cause) {
        const remaining = projectRemoveRemaining(cause);
        if (remaining) setRemoveRemaining(remaining);
        if (step === "remove-project" && isProjectRemoveBlocked(cause)) {
          setStep("force-remove-project");
        }
        throw cause;
      }
    });
  };

  const confirmation = (() => {
    if (step === "remove-project" || step === "force-remove-project") {
      const forced = step === "force-remove-project";
      return {
        title: tr(forced ? "强制移除项目？" : "移除项目？"),
        message: tr(
          forced
            ? "仍有工作区带警告。继续将跳过归档检查并移除项目及归档其全部工作区（不会删除磁盘文件），运行中的会话会被停止，且无法在插件内恢复。"
            : "将从 Paseo 真正移除该项目并归档其全部工作区，不会删除磁盘文件；之后需在 Paseo 重新添加项目。",
        ),
        confirm: tr(forced ? "强制移除" : "移除项目"),
        danger: true,
      };
    }
    if (step === "delete-group")
      return {
        title: tr("删除分组？"),
        message: tr("仅删除这个分组，不会删除项目、workspace 或会话。"),
        confirm: tr("删除分组"),
        danger: true,
      };
    if (step === "archive-workspace")
      return {
        title: tr("归档工作区？"),
        message: tr("归档后会从导航中移除，可在归档列表中恢复；不会删除磁盘文件。"),
        confirm: tr("归档工作区"),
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
    options: { danger?: boolean; disabled?: boolean } = {},
  ) => {
    const itemDisabled = options.disabled ?? blocked;
    return (
      <View key={labelText}>
        <Pressable
          accessibilityRole="menuitem"
          accessibilityLabel={tr(labelText)}
          accessibilityState={{ disabled: itemDisabled }}
          disabled={itemDisabled}
          onPress={onPress}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
            ...sidebarMenuStyles.row,
            opacity: itemDisabled ? 0.45 : 1,
            backgroundColor: pressed || hovered ? colors.surface2 : "transparent",
          })}
        >
          {icon === "Pin" ? (
            <WorkspacePin color={colors.foregroundMuted} />
          ) : (
            <Icon
              name={icon}
              size={sidebarMenuIconSize}
              color={options.danger ? danger : colors.foregroundMuted}
            />
          )}
          <Text
            style={[
              sidebarMenuStyles.label,
              { color: options.danger ? danger : colors.foreground },
            ]}
          >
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

  /**
   * 把菜单项按组渲染：空组跳过，相邻非空组之间插入分隔线。
   * 分组骨架自上而下：新建 / 打开 → 编辑 → 分组与排序 → 复制与定位 → 归档 → 删除。
   */
  const sections = (groups: ReadonlyArray<ReadonlyArray<ReactNode>>) =>
    groups
      .map((group) => group.filter(Boolean))
      .filter((group) => group.length > 0)
      .flatMap((group, index) =>
        index === 0
          ? group
          : [
              <View
                key={`separator-${index}`}
                role="separator"
                style={[sidebarMenuStyles.separator, { backgroundColor: colors.border }]}
              />,
              ...group,
            ],
      );

  const manualGroups = manualGroupsOf(model.preferences.tabs);
  const projectIds = target.projectIds ?? [];
  const updateMembership = async (changes: Record<string, boolean>) => {
    await model.savePreferences({
      tabs: updateGroupMembershipTabs(model.preferences.tabs, projectIds, changes),
    });
  };
  const groupItems =
    target.groupItems?.map((item) =>
      menuItem(item.label, item.icon, () => void runCreate(item.run, groupBlocked), {
        disabled: groupBlocked,
      }),
    ) ?? [];
  /** 工作区菜单里的分组操作作用于所属项目，文案写明「项目」。 */
  const projectScoped = target.kind === "workspace";
  const membershipItems: ReactNode[] =
    projectIds.length > 0
      ? [
          menuItem(
            projectScoped ? "设置项目所属分组…" : "设置所属分组…",
            "Layers",
            () => setStep("membership"),
            { disabled: groupBlocked },
          ),
          target.fromGroup && manualGroups.some((tab) => tab.id === target.fromGroup)
            ? menuItem(
                projectScoped ? "将项目移出当前分组" : "移出当前分组",
                "FolderMinus",
                () => {
                  const fromGroup = target.fromGroup;
                  if (!fromGroup) return;
                  void runCreate(() => updateMembership({ [fromGroup]: false }), groupBlocked);
                },
                { disabled: groupBlocked },
              )
            : null,
          ...groupItems,
        ]
      : [];
  const newGroupItem = menuItem(
    "新建分组…",
    "Plus",
    () => {
      setDraft("");
      setError("");
      setStep("new-group");
    },
    { disabled: groupBlocked },
  );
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
                    ? "重命名工作区"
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
          onChangeText={(value) => {
            setDraft(value);
            setError(renameValidationMessage(target, step, value));
          }}
          editable={!pending}
          autoFocus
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
        {step !== "new-group" && target.kind === "project" ? (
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
        <Text style={{ color: colors.foreground, fontWeight: "600" }}>
          {tr(projectScoped ? "设置项目所属分组" : "设置所属分组")}
        </Text>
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
                disabled={groupBlocked}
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
          {dialogButton(
            "保存",
            () => void runCreate(() => updateMembership(membership), groupBlocked),
            {
              primary: true,
              disabled: groupBlocked || !Object.keys(membership).length,
            },
          )}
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
          {(step === "remove-project" || step === "force-remove-project") &&
          target.kind === "project" &&
          target.removalScope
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
    const pluginActionDisabled = blocked || Boolean(pluginSessionReason);
    const copyCoordinateItem =
      "coordinate" in target &&
      menuItem("复制坐标", "Copy", () => void copyMenuText(target.coordinate), {
        disabled: pending,
      });
    const localPath = !fileManager
      ? undefined
      : target.kind === "project"
        ? target.hostPaths?.find((entry) => entry.hostId === fileManager.localServerId)?.path
        : target.kind === "workspace" && target.hostId === fileManager.localServerId
          ? target.cwd
          : undefined;
    /** 只读操作：Host 离线或配置 Host 不可编辑时仍可使用，与复制路径一致。 */
    const revealItem =
      fileManager && localPath
        ? menuItem(
            fileManager.label,
            "FolderOpen",
            () =>
              void runGuarded(() => fileManager.reveal(localPath), {
                onError: (cause) =>
                  tr("操作失败：{0}", {
                    "0": cause instanceof Error ? cause.message : String(cause),
                  }),
              }),
            { disabled: pending },
          )
        : null;
    /** 菜单标题已写明对象，置顶项省略宾语；用独立键避开经典侧栏排序的「置顶」(Move to top)。 */
    const pinItem = (pinAliases?: typeof aliases) =>
      menuItem(
        pinned ? "navigation.unpin" : "navigation.pin",
        "Pin",
        () => {
          if (pinAliases) setPinned(key, !pinned, pinAliases);
          else setPinned(key, !pinned);
          close();
        },
        { disabled: pending || !model.editable },
      );
    const renameItem = menuItem("重命名…", "Pencil", openRename);
    content = (
      <View style={sidebarMenuStyles.list}>
        <Text
          numberOfLines={1}
          style={[sidebarMenuStyles.heading, { color: colors.foregroundMuted }]}
        >
          {label}
        </Text>
        <View style={[sidebarMenuStyles.headingSeparator, { backgroundColor: colors.border }]} />
        {target.kind === "project"
          ? sections([
              [pinItem(aliases), renameItem],
              membershipItems,
              [
                target.path
                  ? menuItem("复制路径", "Copy", () => void copyMenuText(target.path!), {
                      disabled: pending,
                    })
                  : null,
                copyCoordinateItem,
                revealItem,
              ],
              [
                projectIds.length > 0 &&
                  menuItem(
                    "移除项目…",
                    "Trash2",
                    () => {
                      setError("");
                      setStep("remove-project");
                    },
                    { danger: true },
                  ),
              ],
            ])
          : target.kind === "group-tools"
            ? sections([[newGroupItem], groupItems])
            : target.kind === "group"
              ? sections([
                  [
                    newGroupItem,
                    ...(target.createItems?.map((item) =>
                      menuItem(
                        item.label,
                        item.icon,
                        () => void runCreate(item.run, groupBlocked),
                        {
                          disabled: groupBlocked,
                        },
                      ),
                    ) ?? []),
                  ],
                  [renameItem, ...groupItems],
                  [
                    menuItem(
                      "删除分组…",
                      "Trash2",
                      () => {
                        setError("");
                        setStep("delete-group");
                      },
                      { danger: true },
                    ),
                  ],
                ])
              : target.kind === "workspace"
                ? sections([
                    target.createItems?.map((item) =>
                      menuItem(item.label, item.icon, () => void runCreate(item.run)),
                    ) ?? [],
                    [pinItem(), renameItem],
                    membershipItems,
                    [
                      menuItem("复制名称", "Copy", () => void copyMenuText(target.name), {
                        disabled: pending,
                      }),
                      target.cwd
                        ? menuItem("复制路径", "Copy", () => void copyMenuText(target.cwd!), {
                            disabled: pending,
                          })
                        : null,
                      copyCoordinateItem,
                      revealItem,
                    ],
                    [
                      menuItem("归档工作区…", "Archive", () => {
                        setError("");
                        setStep("archive-workspace");
                      }),
                    ],
                  ])
                : sections([
                    [
                      menuItem("生成标题", "Sparkles", () => void submitGenerateTitle(), {
                        disabled: pluginActionDisabled,
                      }),
                      menuItem("重命名…", "Pencil", openRename, { disabled: pluginActionDisabled }),
                    ],
                    [
                      copyCoordinateItem,
                      menuItem("复制 Agent ID", "Copy", () => void copyAgentId(), {
                        disabled: pending,
                      }),
                    ],
                    [menuItem("归档会话", "Archive", () => void submitArchiveSession())],
                    [
                      menuItem(
                        "删除会话…",
                        "Trash2",
                        () => {
                          setError("");
                          setStep("delete-session");
                        },
                        { danger: true, disabled: pluginActionDisabled },
                      ),
                    ],
                  ])}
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
        {reason || pluginSessionReason ? (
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
            {reason || pluginSessionReason}
          </Text>
        ) : null}
        {step === "menu" && markKeys.length > 0 ? (
          <EntryColorPalette colors={colors} keys={markKeys} onSelected={() => close()} />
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
            ...sidebarMenuStyles.panel,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <ScrollView style={{ maxHeight: Math.max(80, height - 28) }}>{content}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}
