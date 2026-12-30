import { tr, useLocale } from "../platform/i18n";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useMutation } from "@tanstack/react-query";
import { useAgent, useRpc, type PluginButtonContentProps } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/react-native";
import { sendQuestion } from "../../shared/quick-questions/contracts";
import {
  getDraftComposerAccess,
  resolveEditTarget,
  sendDraftComposer,
} from "../platform/host-page/draft-composer";
import { useQuestions } from "./queries";
import { Label, Surface, useColors } from "../ui/primitives";

/**
 * React Native Web drops `title` from View's prop whitelist, so write it on the host node. Native
 * views have no hover effect and no `setAttribute`, which the guard skips.
 */
function useTooltip(text: string) {
  const ref = useRef<View>(null);
  useEffect(() => {
    const node = ref.current as unknown as { setAttribute?(name: string, value: string): void };
    node?.setAttribute?.("title", text);
    return () => {
      node?.setAttribute?.("title", "");
    };
  }, [text]);
  return ref;
}

type QuickQuestionsProps = PluginButtonContentProps & {
  /**
   * `popover`（默认）：输入框上方的浮层，自带标题行与内边距。
   * `modal`：嵌入宿主弹窗，标题由弹窗提供，搜索框与设置按钮合并为一行并铺满弹窗宽度。
   */
  variant?: "popover" | "modal";
  openMaintenance(): void;
  writePrompt?(text: string): boolean;
};

export function QuickQuestionsPopover(props: QuickQuestionsProps) {
  useLocale();
  return (
    <Surface theme={props.theme} compact bare={props.variant === "modal"}>
      <Content {...props} />
    </Surface>
  );
}

function Content(props: QuickQuestionsProps) {
  const colors = useColors();
  const toast = useToast();
  const query = useQuestions(props.host.id, props.workspaceId);
  const [filter, setFilter] = useState("");
  const [editor, setEditor] = useState<string | null>(null);
  const isDraft = props.context === "workspace";
  const agentId = props.context === "agent" ? props.agentId : "";
  const status = useAgent(agentId, (agent) => agent.status);
  const send = useRpc(sendQuestion);
  const mutation = useMutation({
    mutationFn: (text: string) => send({ workspaceId: props.workspaceId, agentId, text }),
    onSuccess: () => props.close(),
  });
  const available = query.data?.enabled === true && query.data.featureEnabled;
  const canSend = available && !mutation.isPending && (isDraft || status === "idle");
  const canEdit = available && !mutation.isPending;

  function copyFallback(text: string) {
    void copyText(text).then(
      () => toast.error(tr("无法写入输入框，已复制到剪贴板。")),
      () => toast.error(tr("无法写入输入框。")),
    );
  }

  function copyQuestion(text: string) {
    void copyText(text).then(
      () => toast.show(tr("已复制到剪贴板。")),
      () => toast.error(tr("无法复制到剪贴板。")),
    );
  }

  /**
   * Web writes the question straight into the host composer. Native clients have no composer DOM,
   * so the question opens in the popover editor instead of silently landing on the clipboard.
   */
  function fillComposer(text: string) {
    if (props.writePrompt?.(text)) {
      props.close();
      return;
    }
    const target = resolveEditTarget({
      platform: props.layout.platform,
      write: () => {
        const access = isDraft ? getDraftComposerAccess(props.workspaceId) : undefined;
        return access?.write(text) === true;
      },
    });
    if (target === "composer") {
      props.close();
      return;
    }
    setEditor(text);
  }

  function sendNow(text: string) {
    if (isDraft) {
      if (sendDraftComposer(props.workspaceId, text)) {
        props.close();
        return;
      }
      copyFallback(text);
      return;
    }
    mutation.reset();
    mutation.mutate(text);
  }

  const keyword = filter.trim().toLowerCase();
  const allQuestions = query.data?.questions ?? [];
  const questions = allQuestions.filter((q) => q.text.toLowerCase().includes(keyword));
  const embedded = props.variant === "modal";
  const settingsButton = (
    <IconButton
      icon="Settings2"
      label={tr("设置快捷提问")}
      bordered={embedded}
      onPress={props.openMaintenance}
    />
  );

  return (
    <View
      style={{
        gap: embedded ? 12 : 10,
        width: embedded || props.layout.compact ? "100%" : 360,
        maxWidth: "100%",
      }}
    >
      {!embedded && (
        <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: colors.foregroundMuted,
              fontSize: 12,
              fontWeight: "600",
            }}
          >
            {tr("快捷提问")}
          </Text>
          {settingsButton}
        </View>
      )}
      {embedded && (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          {available ? (
            <SearchField value={filter} onChange={setFilter} />
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {settingsButton}
        </View>
      )}
      {query.isPending && (
        <View style={{ paddingVertical: 16, alignItems: "center" }}>
          <ActivityIndicator
            size="small"
            color={colors.foregroundMuted}
            accessibilityLabel={tr("正在读取问题")}
          />
        </View>
      )}
      {query.isError && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ flex: 1 }}>
            <Label error>{tr(query.error.message)}</Label>
          </View>
          <IconButton
            icon="RotateCw"
            label={tr("重试读取")}
            onPress={() => {
              void query.refetch();
            }}
          />
        </View>
      )}
      {query.data && !available && <Label muted>{tr("已停用")}</Label>}
      {available && (
        <>
          {!embedded && <SearchField value={filter} onChange={setFilter} />}
          {allQuestions.length > 0 && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                {keyword
                  ? tr("{0} / {1} 条", { "0": questions.length, "1": allQuestions.length })
                  : tr("共 {0} 条", { "0": allQuestions.length })}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  flex: 1,
                  minWidth: 0,
                  textAlign: "right",
                  color: colors.foregroundMuted,
                  fontSize: 12,
                }}
              >
                {tr("点击发送 · 铅笔可先编辑")}
              </Text>
            </View>
          )}
          <ScrollView
            style={{ maxHeight: embedded ? 420 : 280 }}
            contentContainerStyle={{ gap: 6 }}
            keyboardShouldPersistTaps="handled"
          >
            {questions.map((q, index) => (
              <QuestionRow
                key={q.id}
                ordinal={index + 1}
                text={q.text}
                lines={embedded ? 3 : 2}
                canSend={canSend}
                canEdit={canEdit}
                pending={!isDraft && mutation.isPending && mutation.variables === q.text}
                onSend={() => sendNow(q.text)}
                onEdit={() => fillComposer(q.text)}
              />
            ))}
            {!questions.length && (
              <View style={{ paddingVertical: 20, alignItems: "center", gap: 8 }}>
                <Icon
                  name={keyword ? "SearchX" : "MessageSquareText"}
                  size={20}
                  color={colors.foregroundMuted}
                />
                <Label muted>{keyword ? tr("无匹配结果") : tr("暂无问题")}</Label>
              </View>
            )}
          </ScrollView>
        </>
      )}
      {editor !== null && (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 6 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>
            {tr("编辑后发送")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 6 }}>
            <TextInput
              accessibilityLabel={tr("编辑问题")}
              placeholder={tr("编辑问题")}
              placeholderTextColor={colors.foregroundMuted}
              value={editor}
              onChangeText={setEditor}
              editable={!mutation.isPending}
              multiline
              autoFocus
              style={{
                flex: 1,
                minWidth: 0,
                color: colors.foreground,
                fontSize: 14,
                lineHeight: 20,
                backgroundColor: colors.surface1,
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: 8,
                padding: 10,
                minHeight: 48,
                maxHeight: 160,
                textAlignVertical: "top",
                outlineWidth: 0,
              }}
            />
            <IconButton icon="Copy" label={tr("复制问题")} onPress={() => copyQuestion(editor)} />
            <IconButton
              icon={isDraft ? "CornerDownLeft" : "ArrowUp"}
              label={isDraft ? tr("填入输入框") : tr("发送编辑后的问题")}
              primary
              disabled={!canSend || !editor.trim()}
              pending={!isDraft && mutation.isPending && mutation.variables === editor}
              onPress={() => {
                if (!isDraft) return sendNow(editor);
                const target = getDraftComposerAccess(props.workspaceId);
                if (target && !target.read() && target.write(editor)) props.close();
                else copyFallback(editor);
              }}
            />
          </View>
        </View>
      )}
      {mutation.isError && <Label error>{tr(mutation.error.message)}</Label>}
    </View>
  );
}

function SearchField({ value, onChange }: { value: string; onChange(text: string): void }) {
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        height: 36,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 10,
        paddingRight: value ? 4 : 10,
        backgroundColor: colors.surface1,
        borderWidth: 1,
        borderColor: focused ? colors.accent : colors.border,
        borderRadius: 8,
      }}
    >
      <Icon name="Search" size={15} color={colors.foregroundMuted} />
      <TextInput
        accessibilityLabel={tr("搜索问题")}
        placeholder={tr("搜索问题")}
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholderTextColor={colors.foregroundMuted}
        style={{
          flex: 1,
          minWidth: 0,
          height: "100%",
          paddingVertical: 0,
          color: colors.foreground,
          fontSize: 14,
          outlineWidth: 0,
        }}
      />
      {value !== "" && (
        <IconButton icon="X" label={tr("清除搜索")} size={26} onPress={() => onChange("")} />
      )}
    </View>
  );
}

function QuestionRow({
  ordinal,
  text,
  lines,
  canSend,
  canEdit,
  pending,
  onSend,
  onEdit,
}: {
  ordinal: number;
  text: string;
  lines: number;
  canSend: boolean;
  canEdit: boolean;
  pending: boolean;
  onSend(): void;
  onEdit(): void;
}) {
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  const sendRef = useTooltip(tr("点击问题直接发送"));
  const hover = {
    onHoverIn: () => setHovered(true),
    onHoverOut: () => setHovered(false),
  };
  const highlighted = hovered && canSend;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingRight: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: highlighted ? colors.accent : colors.border,
        backgroundColor: highlighted ? colors.surface2 : colors.surface1,
      }}
    >
      <Pressable
        ref={sendRef}
        accessibilityRole="button"
        accessibilityLabel={tr("直接发送：{0}", { "0": text })}
        accessibilityState={{ disabled: !canSend }}
        disabled={!canSend}
        onPress={onSend}
        {...hover}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 10,
          paddingLeft: 10,
          paddingVertical: 10,
          minHeight: 40,
          opacity: canSend ? 1 : 0.5,
        }}
      >
        <View
          style={{
            minWidth: 20,
            height: 20,
            paddingHorizontal: 4,
            borderRadius: 5,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: highlighted ? colors.accent : colors.surface2,
          }}
        >
          <Text
            style={{
              color: highlighted ? colors.accentForeground : colors.foregroundMuted,
              fontSize: 11,
              fontWeight: "600",
              fontVariant: ["tabular-nums"],
            }}
          >
            {ordinal}
          </Text>
        </View>
        <Text
          numberOfLines={lines}
          style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: 14, lineHeight: 20 }}
        >
          {text}
        </Text>
      </Pressable>
      <IconButton
        icon="Pencil"
        label={tr("编辑后发送")}
        title={tr("点击铅笔可先编辑")}
        active={hovered}
        disabled={!canEdit}
        pending={pending}
        onPress={onEdit}
        {...hover}
      />
    </View>
  );
}

interface IconButtonProps {
  icon: string;
  label: string;
  /** Hover tooltip. Defaults to `label`, which is also the accessibility label. */
  title?: string;
  onPress(): void;
  disabled?: boolean;
  pending?: boolean;
  primary?: boolean;
  active?: boolean;
  /** 带描边的按钮，用于与搜索框并排的工具栏。 */
  bordered?: boolean;
  /** 按钮边长，默认 32。 */
  size?: number;
  onHoverIn?(): void;
  onHoverOut?(): void;
}

function IconButton({
  icon,
  label,
  title,
  onPress,
  disabled = false,
  pending = false,
  primary = false,
  active = false,
  bordered = false,
  size = 32,
  onHoverIn,
  onHoverOut,
}: IconButtonProps) {
  const colors = useColors();
  const ref = useTooltip(title ?? label);
  const color = primary
    ? colors.accentForeground
    : active
      ? colors.foreground
      : colors.foregroundMuted;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy: pending }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      hitSlop={4}
      style={{
        width: bordered ? 36 : size,
        height: bordered ? 36 : size,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: bordered ? 8 : 6,
        borderWidth: bordered ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: primary ? colors.accent : bordered ? colors.surface1 : "transparent",
        opacity: disabled && !pending ? 0.4 : 1,
      }}
    >
      {pending ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <Icon name={icon} size={size < 30 ? 14 : 16} color={color} />
      )}
    </Pressable>
  );
}
