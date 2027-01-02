import { isAgentBusy } from "../../shared/core/paseo-helpers";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/react-native";
import type { PaseoAgent } from "../platform/paseo/types";
import {
  ActivityIndicator,
  Modal as NativeModal,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import {
  isWorkingPhase as busyPhase,
  countSessionTurns,
  startTitle,
  renameTitle,
  deleteSession,
  type TitleJob,
} from "../../shared/session-title/contracts";
import { validManualTitle } from "../../shared/session-title/title";
import { tr } from "../platform/i18n";
import { Button, Field, Label, Surface } from "../ui/primitives";
import { sessionActionError } from "./sessions";
import { useRowActivity } from "../ui/sidebar/row-activity";
import { FailureDialog } from "./failure-dialog";
import { entryMarkColorMeta, sessionEntryMarkKey } from "../../shared/entry-marks/contracts";
import { useEntryMarkColor } from "../entry-color/store";
import { EntryColorPalette } from "../entry-color/EntryColorPalette";
import { EntryColorBorder } from "../entry-color/EntryColorBorder";

export type NamingStatus = {
  agentId: string;
  at: string | null;
  phase: TitleJob["phase"] | null;
  feedback?: TitleJob["feedback"];
  source?: TitleJob["source"];
  jobId?: string;
  /** 失败任务的脱敏文案。 */
  error?: string | null;
  /** 失败日志记录 ID。 */
  failureId?: string;
};
const messages = {
  changed: "会话已变化，已停止改名。",
  config: "请先配置 Toolkit 共用 AI 模型。",
  timeout: "生成标题超时，请重试。",
  empty: "会话没有可总结的文本。",
  invalid: "生成的标题不合适，请重试。",
  write: "标题写入失败，请重试。",
  unchanged: "当前标题已合适。",
  summary: "已更新摘要，原标题已保留。",
} as const;

/** 会话行所在的列表环境。 */
export interface SessionRowContext {
  theme: PluginWorkspacePanelProps["theme"];
  /** 会话所在 Host，用于轮次缓存键。 */
  hostId: string;
  /** 会话所在工作区；缺失时无法统计轮次、重新命名或删除。 */
  workspaceId: string | null;
  /** 客户端能否打开会话。 */
  canOpen: boolean;
  /** 插件 RPC 是否作用于会话所在 Host，默认是；否则禁用生成标题、重新命名、删除与轮次统计。 */
  rpc?: boolean;
  /** 重新命名、删除或生成标题完成后刷新列表数据。 */
  onChanged(): void;
  /** 替换「进行中 / 已归档」的状态文字（例如机器人会话账本里的只读会话）。 */
  statusLabel?: string;
}
/**
 * 「会话列表」中的一行：序号、标题、时间 · 轮次 · 状态，悬停显示置顶 / 打开 / 更多，
 * 更多菜单提供生成标题、复制标题、重新命名与永久删除。工作区会话列表与机器人归档会话列表共用。
 */
export function SessionRow({
  agent,
  index,
  context,
  time,
  status,
  started,
  current,
  visible,
  open,
  hoverable,
  pinned,
  pinDisabled,
  setPinned,
}: {
  agent: PaseoAgent;
  index: number;
  context: SessionRowContext;
  time: string;
  status?: NamingStatus;
  started(job: TitleJob): void;
  /** 对应工作区当前选中的会话标签。 */
  current: boolean;
  visible: boolean;
  open(): void;
  /** 设备可悬停时行内操作只在悬停 / 聚焦时显示，否则常驻。 */
  hoverable: boolean;
  pinned: boolean;
  pinDisabled: boolean;
  setPinned(pinned: boolean): void;
}) {
  const colors = context.theme.colors;
  const workspaceId = context.workspaceId;
  // 与项目树、机器人侧栏共用同一份颜色标记：键包含 Host 以区分多 Host 中的同名会话。
  const markKeys = [sessionEntryMarkKey(context.hostId, agent.id)];
  const markColor = useEntryMarkColor(markKeys);
  const hasMarkBorder = Boolean(entryMarkColorMeta(markColor));
  // 插件 RPC 只作用于当前 Host；会话在其他 Host 或缺少工作区时，只保留置顶、打开与复制标题。
  const rpc = context.rpc !== false;
  const editable = rpc && Boolean(workspaceId);
  const [menu, setMenu] = useState(false);
  const trigger = useRef<View>(null);
  const window = useWindowDimensions();
  const [anchor, setAnchor] = useState({ x: 0, y: 0, width: 0, height: 0 });
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  // 菜单或对话框打开时保持高亮与行内操作，明确操作作用于哪一行。
  const row = useRowActivity(menu || dialog !== null);
  const hovered = row.hovered;
  const actions = !hoverable || row.active;
  const [draft, setDraft] = useState("");
  const rename = useRpc(renameTitle);
  const remove = useRpc(deleteSession);
  const changed = context.onChanged;
  const action = useMutation({
    mutationFn: async (kind: "rename" | "delete" | "copy") => {
      if (kind === "copy") return copyText(agent.title ?? "");
      if (!editable || !workspaceId) throw new Error(tr("操作失败，请重试。"));
      const scope = {
        agentId: agent.id,
        workspaceId,
        previousTitle: agent.title,
      };
      if (kind === "rename") return rename({ ...scope, title: draft.trim() });
      return remove({ ...scope, confirmed: true });
    },
    onSuccess: (_result, kind) => {
      setMenu(false);
      setDialog(null);
      if (kind === "delete" && pinned) setPinned(false);
      if (kind !== "copy") changed();
    },
  });
  const count = useRpc(countSessionTurns);
  const start = useRpc(startTitle);
  const lastPress = useRef<number | null>(null);
  const turns = useQuery({
    queryKey: [
      "toolkit",
      "session-turns",
      context.hostId,
      workspaceId,
      agent.id,
      // 轮次只随用户消息变化；不要用 updatedAt，否则运行中的会话会反复重算。
      agent.lastUserMessageAt ?? agent.createdAt,
    ],
    queryFn: () => count({ agentId: agent.id, workspaceId: workspaceId ?? "" }),
    enabled: visible && editable,
    staleTime: Infinity,
    retry: false,
  });
  const naming = useMutation({
    mutationFn: () => start({ agentId: agent.id, workspaceId, expectedTitle: agent.title }),
    onSuccess: started,
  });
  const phase = (() => {
    if (status?.jobId && naming.data?.id && status.jobId === naming.data.id) {
      return status.phase;
    }
    if (!naming.data) return status?.phase;
    if (!status?.at) return naming.data.phase;
    if (naming.data.at && Date.parse(status.at) < Date.parse(naming.data.at)) {
      return naming.data.phase;
    }
    return status.phase;
  })();
  const priorPhase = useRef(phase);
  useEffect(() => {
    if (busyPhase(priorPhase.current) && phase === "done") changed();
    priorPhase.current = phase;
  }, [phase]);
  const busy = naming.isPending || busyPhase(phase);
  const unavailable = isAgentBusy(agent);
  const failed = !busy && (naming.isError || phase === "error");
  // 命名请求本身失败时只有本地错误；后台任务失败时按 jobId 向服务端读取详情。
  const localFailure = naming.isError ? sessionActionError(naming.error.message) : null;
  const failureJobId = !naming.isError && phase === "error" ? (status?.jobId ?? null) : null;
  const failureText = (() => {
    if (localFailure) return tr("命名失败：{0}", { "0": tr(localFailure) });
    if (status?.feedback) return tr(messages[status.feedback]);
    if (status?.error) return tr("命名失败：{0}", { "0": tr(status.error) });
    return tr("命名失败，请重试。");
  })();
  const canExplain = rpc && (Boolean(localFailure) || Boolean(failureJobId));
  const stage = phase === "summarizing" || phase === "applying" ? "生成标题" : "总结对话";
  const title = agent.title?.trim() || tr("未命名会话");
  const press = () => {
    const now = Date.now();
    if (lastPress.current !== null && now - lastPress.current < 400) {
      lastPress.current = null;
      open();
    } else lastPress.current = now;
  };
  const closeMenu = () => {
    if (action.isPending) return;
    setMenu(false);
    setDialog(null);
  };
  // 菜单宽 220：除操作项外还要容纳底部颜色标记色板（约 201px + 面板内边距），
  // 更窄时会把圆点挤出面板；删除确认框沿用同一宽度。
  const popupWidth = dialog === "rename" ? 576 : 220;
  return (
    <View
      {...row.props}
      testID={current ? "toolkit-session-row-current" : undefined}
      style={{
        marginBottom: 2,
        position: "relative",
        borderWidth: 1,
        borderRadius: 8,
        overflow: "hidden",
        // 已标记颜色时将外层边框设为透明（保留 1px 占位防行高跳动），只显现内层 1px 彩色边框，避免出现 2px 双边框。
        borderColor: hasMarkBorder
          ? "transparent"
          : current || hovered
            ? colors.accent
            : colors.border,
        backgroundColor: current ? colors.surface2 : hovered ? colors.surface1 : colors.surface0,
      }}
    >
      {current ? (
        <View
          testID="toolkit-session-row-current-bar"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 3,
            backgroundColor: colors.accent,
          }}
        />
      ) : null}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          paddingHorizontal: 6,
          paddingVertical: 3,
        }}
      >
        <Text
          style={{
            width: 28,
            textAlign: "center",
            color: current ? colors.accent : colors.foregroundMuted,
            fontSize: 12,
            fontWeight: current ? "600" : "400",
          }}
        >
          {index + 1}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={tr("双击打开会话")}
          accessibilityState={{ selected: current }}
          onPress={press}
          style={{ flex: 1, minWidth: 0, paddingHorizontal: 6, paddingVertical: 2, gap: 2 }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: colors.foreground,
              fontSize: 14,
              lineHeight: 18,
              fontWeight: current ? "600" : "400",
            }}
          >
            {title}
          </Text>
          <Text
            numberOfLines={1}
            style={{ color: colors.foregroundMuted, fontSize: 11, lineHeight: 14 }}
          >
            {time} · {tr("{0} 轮", { "0": turns.data?.count ?? "—" })} ·{" "}
            {/* 进行中的会话用强调色（蓝色）加粗标出，已归档保持弱化文字。 */}
            <Text
              testID={
                context.statusLabel || agent.archivedAt ? undefined : "toolkit-session-row-active"
              }
              style={
                context.statusLabel || agent.archivedAt
                  ? undefined
                  : { color: colors.accent, fontWeight: "600" as const }
              }
            >
              {context.statusLabel ?? tr(agent.archivedAt ? "已归档" : "进行中")}
            </Text>
          </Text>
          {busy ? (
            <View
              accessibilityLiveRegion="polite"
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
            >
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                {tr("正在生成标题...")}
              </Text>
            </View>
          ) : null}
        </Pressable>
        {/* 行内操作与左侧项目列表一致：悬停时依次显示置顶、打开、…；已置顶的会话常驻强调色图钉。 */}
        {pinned || actions ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr(pinned ? "取消置顶会话：{0}" : "置顶会话：{0}", {
                "0": title,
              })}
              accessibilityState={{ selected: pinned, disabled: pinDisabled }}
              disabled={pinDisabled}
              onPress={() => setPinned(!pinned)}
              style={(state) => rowActionStyle(colors, state, pinDisabled)}
            >
              <View style={{ transform: [{ rotate: "45deg" }] }}>
                <Icon
                  name="Pin"
                  size={15}
                  color={pinned ? colors.accent : colors.foregroundMuted}
                />
              </View>
            </Pressable>
            {actions ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr("打开会话：{0}", { "0": title })}
                disabled={!context.canOpen}
                onPress={open}
                style={(state) => rowActionStyle(colors, state, !context.canOpen)}
              >
                <Icon name="ArrowUpRight" size={15} color={colors.foregroundMuted} />
              </Pressable>
            ) : null}
            {actions ? (
              <Pressable
                ref={trigger}
                accessibilityRole="button"
                accessibilityLabel={tr("更多：{0}", { "0": title })}
                aria-haspopup="menu"
                accessibilityState={{ expanded: menu }}
                disabled={action.isPending}
                onPress={() => {
                  action.reset();
                  trigger.current?.measureInWindow((x, y, width, height) =>
                    setAnchor({ x, y, width, height }),
                  );
                  setMenu(!menu);
                }}
                style={(state) => rowActionStyle(colors, state, action.isPending, menu)}
              >
                <Icon
                  name="Ellipsis"
                  size={15}
                  color={hovered || menu ? colors.accent : colors.foregroundMuted}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      <NativeModal
        visible={menu || dialog !== null}
        transparent
        animationType="none"
        onRequestClose={closeMenu}
      >
        <View style={{ flex: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("关闭更多菜单")}
            onPress={closeMenu}
            style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
          />
          <View
            role={dialog === "rename" ? "dialog" : undefined}
            accessibilityRole={dialog === "delete" ? "alert" : "menu"}
            accessibilityLabel={tr("会话操作：{0}", { "0": title })}
            style={{
              position: "absolute",
              width: Math.min(popupWidth, window.width - 16),
              left: Math.max(
                8,
                Math.min(anchor.x + anchor.width - popupWidth, window.width - popupWidth - 8),
              ),
              // 高度预算计入四项操作、分隔线与底部色板（约 250px），避免靠近底部时被裁切。
              top: Math.max(8, Math.min(anchor.y + anchor.height + 4, window.height - 280)),
              padding: 6,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              elevation: 8,
              boxShadow: "0 6px 24px rgba(0,0,0,0.18)",
            }}
          >
            {dialog === "rename" ? (
              <Surface theme={context.theme} compact>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <Icon name="Pencil" size={15} color={colors.foregroundMuted} />
                  <Label strong>{tr("重新命名")}</Label>
                </View>
                <Field
                  value={draft}
                  onChangeText={setDraft}
                  placeholder={tr("会话标题")}
                  disabled={action.isPending}
                />
                {action.isError ? (
                  <Label error>{tr(sessionActionError(action.error.message))}</Label>
                ) : null}
                <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                  <Button disabled={action.isPending} onPress={closeMenu}>
                    {tr("取消")}
                  </Button>
                  <Button
                    primary
                    disabled={action.isPending || !validManualTitle(draft)}
                    onPress={() => action.mutate("rename")}
                  >
                    {tr(action.isPending ? "正在处理…" : "保存")}
                  </Button>
                </View>
              </Surface>
            ) : dialog === "delete" ? (
              <View style={{ padding: 6, gap: 10 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                  <Icon name="Trash2" size={15} color={colors.statusDanger} />
                  <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                    {tr("永久删除会话")}
                  </Text>
                </View>
                <Text
                  numberOfLines={2}
                  style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}
                >
                  {title}
                </Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                  {tr("同时删除 Provider 原始历史，无法撤销。项目文件保留。")}
                </Text>
                {action.isError ? (
                  <Text style={{ color: colors.statusDanger, fontSize: 12 }}>
                    {tr(sessionActionError(action.error.message))}
                  </Text>
                ) : null}
                <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={action.isPending}
                    onPress={closeMenu}
                    style={{
                      paddingVertical: 7,
                      paddingHorizontal: 10,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.border,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 12 }}>{tr("取消")}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={tr("确认永久删除")}
                    disabled={action.isPending}
                    onPress={() => action.mutate("delete")}
                    style={{
                      paddingVertical: 7,
                      paddingHorizontal: 10,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: colors.statusDanger,
                      opacity: action.isPending ? 0.5 : 1,
                    }}
                  >
                    <Text style={{ color: colors.statusDanger, fontSize: 12 }}>
                      {tr(action.isPending ? "正在处理…" : "删除")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <>
                <MenuItem
                  colors={colors}
                  icon={busy ? undefined : "Sparkles"}
                  disabled={!rpc || busy || unavailable || action.isPending}
                  onPress={() => {
                    setMenu(false);
                    naming.mutate();
                  }}
                >
                  {busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
                  <Text style={{ color: colors.foreground, fontSize: 14 }}>
                    {tr(busy ? stage : "生成标题")}
                  </Text>
                </MenuItem>
                <MenuItem
                  colors={colors}
                  icon="Copy"
                  disabled={!agent.title || action.isPending}
                  onPress={() => action.mutate("copy")}
                >
                  <Text style={{ color: colors.foreground, fontSize: 14 }}>{tr("复制标题")}</Text>
                </MenuItem>
                <MenuItem
                  colors={colors}
                  icon="Pencil"
                  disabled={!editable || unavailable || action.isPending}
                  onPress={() => {
                    action.reset();
                    setDraft(agent.title ?? "");
                    setDialog("rename");
                    setMenu(false);
                  }}
                >
                  <Text style={{ color: colors.foreground, fontSize: 14 }}>{tr("重新命名")}</Text>
                </MenuItem>
                <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }} />
                <MenuItem
                  colors={colors}
                  icon="Trash2"
                  destructive
                  disabled={!editable || unavailable || action.isPending}
                  onPress={() => {
                    action.reset();
                    setDialog("delete");
                    setMenu(false);
                  }}
                >
                  <Text style={{ color: colors.statusDanger, fontSize: 14 }}>{tr("永久删除")}</Text>
                </MenuItem>
                <EntryColorPalette
                  colors={colors}
                  keys={markKeys}
                  onSelected={() => setMenu(false)}
                />
              </>
            )}
          </View>
        </View>
      </NativeModal>
      {action.isSuccess && action.variables === "copy" ? (
        <Text style={{ color: colors.foregroundMuted, padding: 8 }}>{tr("标题已复制")}</Text>
      ) : null}
      {action.isError && !dialog ? (
        <Text style={{ color: colors.statusDanger, padding: 8 }}>{tr("操作失败，请重试。")}</Text>
      ) : null}
      {failed ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 12,
            paddingBottom: 8,
          }}
        >
          <Text
            testID="toolkit-session-title-failure"
            style={{ flexShrink: 1, color: colors.statusDanger }}
          >
            {failureText}
          </Text>
          {canExplain ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("查看命名失败原因：{0}", { "0": title })}
              onPress={() => setReasonOpen(true)}
              hitSlop={6}
              style={(state) => ({
                padding: 2,
                borderRadius: 4,
                opacity: state.pressed ? 0.6 : 1,
              })}
            >
              <Icon name="CircleAlert" size={14} color={colors.statusDanger} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {reasonOpen && failed && canExplain ? (
        <FailureDialog
          theme={context.theme}
          hostId={context.hostId}
          agentId={agent.id}
          jobId={failureJobId}
          localMessage={localFailure}
          title={title}
          canRetry={rpc && !busy && !unavailable}
          onRetry={() => {
            setReasonOpen(false);
            naming.mutate();
          }}
          onClose={() => setReasonOpen(false)}
        />
      ) : null}
      <EntryColorBorder color={markColor} radius={8} />
    </View>
  );
}
/** 行内操作按钮样式，尺寸与悬停反馈参照左侧项目列表的行内按钮。 */
function rowActionStyle(
  colors: PluginWorkspacePanelProps["theme"]["colors"],
  state: { pressed: boolean },
  disabled?: boolean,
  active?: boolean,
) {
  // React Native Web 会在按压状态中附带 hovered。
  const hovered = (state as { hovered?: boolean }).hovered;
  const highlighted = !disabled && (state.pressed || hovered || active);
  return {
    width: 24,
    height: 28,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    borderRadius: 6,
    opacity: disabled ? 0.4 : state.pressed ? 0.78 : 1,
    backgroundColor: highlighted ? colors.surface2 : "transparent",
  };
}
function MenuItem({
  colors,
  icon,
  destructive,
  disabled,
  onPress,
  children,
}: {
  colors: PluginWorkspacePanelProps["theme"]["colors"];
  icon?: string;
  destructive?: boolean;
  disabled?: boolean;
  onPress(): void;
  children: import("react").ReactNode;
}) {
  const [hovered, hover] = useState(false);
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => hover(true)}
      onHoverOut={() => hover(false)}
      onFocus={() => hover(true)}
      onBlur={() => hover(false)}
      style={{
        minHeight: 40,
        paddingHorizontal: 10,
        paddingVertical: 9,
        borderRadius: 6,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        opacity: disabled ? 0.5 : 1,
        backgroundColor: hovered ? colors.surface2 : "transparent",
      }}
    >
      {icon ? (
        <Icon
          name={icon}
          size={16}
          color={destructive ? colors.statusDanger : colors.foregroundMuted}
        />
      ) : null}
      {children}
    </Pressable>
  );
}
