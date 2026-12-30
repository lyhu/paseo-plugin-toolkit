import { tr } from "../platform/i18n";
import { useReducer, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import {
  questionKey,
  removeCandidate,
  type Job,
  type Question,
} from "../../shared/quick-questions/contracts";
import { Button, Chip, Field, Label, useColors, type FieldKeyEvent } from "../ui/primitives";
import { FREQUENT_THRESHOLD, candidateSelection, questionError } from "./draft";
import { summaryKey } from "./queries";
import { Banner, Hint, IconAction, readKey } from "./parts";

interface CandidateState {
  questions: Question[];
  selected: Set<string>;
  editingId: string | null;
}
type CandidateAction =
  | { type: "toggle"; id: string }
  | { type: "select"; ids: string[] }
  | { type: "edit"; id: string; text: string }
  | { type: "editing"; id: string | null }
  | { type: "remove"; id: string };

function reduceCandidates(state: CandidateState, action: CandidateAction): CandidateState {
  switch (action.type) {
    case "toggle": {
      const selected = new Set(state.selected);
      if (selected.has(action.id)) selected.delete(action.id);
      else selected.add(action.id);
      return { ...state, selected };
    }
    case "select":
      return { ...state, selected: new Set(action.ids) };
    case "edit":
      return {
        ...state,
        questions: state.questions.map((q) =>
          q.id === action.id ? { ...q, text: action.text } : q,
        ),
      };
    case "editing":
      return { ...state, editingId: action.id };
    case "remove": {
      const selected = new Set(state.selected);
      selected.delete(action.id);
      return {
        ...state,
        selected,
        editingId: state.editingId === action.id ? null : state.editingId,
        questions: state.questions.filter((q) => q.id !== action.id),
      };
    }
  }
}

function formatTime(job: Job) {
  const at = job.events.at(-1)?.at;
  if (!at) return "";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** 审核候选：三态全选、按频次快捷选择、原位改写、来源折叠与提前去重。 */
export function Candidates({
  workspaceId,
  hostId,
  job,
  existingKeys,
  onAdd,
  openSource,
  onResummarize,
  onGoLibrary,
}: {
  workspaceId: string;
  hostId: string;
  job: Job;
  existingKeys: ReadonlySet<string>;
  onAdd(questions: Question[]): { added: number; skipped: number };
  openSource?: (agentId: string) => void;
  onResummarize(): void;
  onGoLibrary(): void;
}) {
  const colors = useColors();
  const [state, dispatch] = useReducer(reduceCandidates, {
    questions: job.candidates,
    selected: new Set<string>(),
    editingId: null,
  });
  const [result, setResult] = useState<{ added: number; skipped: number } | null>(null);
  const remove = useRpc(removeCandidate);
  const cache = useQueryClient();
  const removeMutation = useMutation({
    mutationFn: (candidateId: string) => remove({ workspaceId, jobId: job.id, candidateId }),
    onSuccess: (data, id) => {
      dispatch({ type: "remove", id });
      cache.setQueryData(summaryKey(hostId, workspaceId), data);
    },
  });
  const selection = candidateSelection(state.questions, state.selected, existingKeys);
  const frequent = selection.selectable.filter((q) => q.frequency >= FREQUENT_THRESHOLD);
  const time = formatTime(job);

  function add(questions: Question[]) {
    const outcome = onAdd(questions.map((q) => ({ ...q, text: q.text.trim() })));
    setResult(outcome);
    const added = new Set(questions.map((q) => q.id));
    dispatch({ type: "select", ids: [...state.selected].filter((id) => !added.has(id)) });
  }
  function toggleAll() {
    dispatch({
      type: "select",
      ids: selection.state === "all" ? [] : selection.selectable.map((q) => q.id),
    });
  }

  return (
    <View style={{ gap: 14 }}>
      {result && (
        <Banner
          tone="success"
          action={<Button onPress={onGoLibrary}>{tr("去话术库保存 →")}</Button>}
        >
          {tr("已加入 {0} 条到话术库（跳过 {1} 条重复），尚未保存。", {
            "0": result.added,
            "1": result.skipped,
          })}
        </Banner>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <View
          style={{ flex: 1, minWidth: 200, flexDirection: "row", alignItems: "baseline", gap: 6 }}
        >
          <Label strong>{tr("候选提问")}</Label>
          <Hint>
            {time ? `${time} · ` : ""}
            {tr("{0} 条 · 按频次排序", { "0": state.questions.length })}
          </Hint>
        </View>
        <Button ghost onPress={onResummarize}>
          {tr("↻ 重新总结")}
        </Button>
      </View>
      {removeMutation.isError && <Label error>{tr(removeMutation.error.message)}</Label>}
      {!state.questions.length ? (
        <Label muted>{tr("暂无候选提问，可重新总结或手动添加。")}</Label>
      ) : (
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            backgroundColor: colors.surface1,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              backgroundColor: colors.surface0,
              borderTopLeftRadius: 10,
              borderTopRightRadius: 10,
            }}
          >
            <IconAction
              icon={
                selection.state === "all"
                  ? "SquareCheck"
                  : selection.state === "some"
                    ? "SquareMinus"
                    : "Square"
              }
              label={selection.state === "all" ? tr("取消全选") : tr("全选")}
              align="start"
              disabled={!selection.selectable.length}
              onPress={toggleAll}
            />
            <View
              style={{
                flex: 1,
                minWidth: 160,
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Hint>
                {tr("已选 {0} / {1}", {
                  "0": selection.chosen.length,
                  "1": selection.selectable.length,
                })}
              </Hint>
              <Button
                compact
                ghost
                disabled={!frequent.length}
                onPress={() => dispatch({ type: "select", ids: frequent.map((q) => q.id) })}
              >
                {tr("选频次 ≥ {0}", { "0": FREQUENT_THRESHOLD })}
              </Button>
            </View>
            <Button
              primary
              disabled={!selection.chosen.length}
              onPress={() => add(selection.chosen)}
            >
              {tr("加入话术库 ({0})", { "0": selection.chosen.length })}
            </Button>
          </View>
          {state.questions.map((q, index) => (
            <CandidateRow
              key={q.id}
              question={q}
              index={index}
              duplicate={existingKeys.has(questionKey(q.text))}
              selected={state.selected.has(q.id)}
              editing={state.editingId === q.id}
              removing={removeMutation.isPending}
              openSource={openSource}
              onToggle={() => dispatch({ type: "toggle", id: q.id })}
              onEdit={(text) => dispatch({ type: "edit", id: q.id, text })}
              onEditing={(editing) => dispatch({ type: "editing", id: editing ? q.id : null })}
              onRemove={() => removeMutation.mutate(q.id)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function CandidateRow({
  question: q,
  index,
  duplicate,
  selected,
  editing,
  removing,
  openSource,
  onToggle,
  onEdit,
  onEditing,
  onRemove,
}: {
  question: Question;
  index: number;
  duplicate: boolean;
  selected: boolean;
  editing: boolean;
  removing: boolean;
  openSource?: (agentId: string) => void;
  onToggle(): void;
  onEdit(text: string): void;
  onEditing(editing: boolean): void;
  onRemove(): void;
}) {
  const colors = useColors();
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const error = questionError(q.text);
  const checked = selected && !duplicate && !error;
  function onKeyPress(event: FieldKeyEvent) {
    const key = readKey(event);
    if (!key || key.composing || error) return;
    if (key.key === "Escape" || (key.key === "Enter" && !key.shift)) {
      event.preventDefault?.();
      onEditing(false);
    }
  }
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        paddingVertical: 10,
        paddingLeft: 9,
        paddingRight: 10,
        borderTopWidth: 1,
        borderColor: colors.border,
        borderLeftWidth: 3,
        borderLeftColor: editing ? colors.accent : "transparent",
        opacity: duplicate ? 0.55 : 1,
      }}
    >
      <IconAction
        icon={checked ? "SquareCheck" : "Square"}
        label={tr("{0}第 {1} 条 · 约 {2} 次", {
          "0": checked ? tr("取消选择") : tr("选择"),
          "1": index + 1,
          "2": q.frequency,
        })}
        tooltip={duplicate ? tr("已在话术库中") : undefined}
        align="start"
        disabled={duplicate || error !== null}
        tone={checked ? "accent" : "neutral"}
        onPress={onToggle}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 6, paddingTop: 4 }}>
        {editing ? (
          <Field
            autoFocus
            accessibilityLabel={tr("候选问题 {0}", { "0": index + 1 })}
            value={q.text}
            onChangeText={onEdit}
            onKeyPress={onKeyPress}
            placeholder={tr("候选问题")}
            multiline
            minHeight={44}
            focused
            error={error !== null}
          />
        ) : (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: duplicate }}
            disabled={duplicate || error !== null}
            onPress={onToggle}
          >
            <Text style={{ color: colors.foreground, fontSize: 14, lineHeight: 21 }}>{q.text}</Text>
          </Pressable>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <Chip tone={duplicate ? "neutral" : "accent"}>
            {tr("约 {0} 次", { "0": q.frequency })}
          </Chip>
          {duplicate && <Chip>{tr("已在话术库中")}</Chip>}
          {q.sources.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("{0}原始对话（{1}）", {
                "0": sourcesOpen ? tr("收起") : tr("查看"),
                "1": q.sources.length,
              })}
              onPress={() => setSourcesOpen(!sourcesOpen)}
            >
              <Chip>
                {tr("{0} 个来源", { "0": q.sources.length })} {sourcesOpen ? "▴" : "▾"}
              </Chip>
            </Pressable>
          )}
        </View>
        {error && (
          <Hint tone="danger">
            {error === "empty"
              ? tr("话术不能为空")
              : tr("单条不超过 8000 字 · 当前 {0} 字", { "0": q.text.length })}
          </Hint>
        )}
        {sourcesOpen && (
          <View
            style={{
              gap: 4,
              paddingLeft: 10,
              paddingVertical: 4,
              borderLeftWidth: 2,
              borderColor: colors.border,
            }}
          >
            {q.sources.map((source, sourceIndex) => (
              <View
                key={`${source.agentId}-${sourceIndex}`}
                style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Icon name="MessageSquare" size={13} color={colors.foregroundMuted} />
                <Text
                  style={{ flex: 1, color: colors.foregroundMuted, fontSize: 13, lineHeight: 19 }}
                >
                  {source.question}
                </Text>
                {openSource && (
                  <IconAction
                    icon="ExternalLink"
                    label={tr("打开原始对话 {0}", { "0": sourceIndex + 1 })}
                    size={14}
                    onPress={() => openSource(source.agentId)}
                  />
                )}
              </View>
            ))}
          </View>
        )}
      </View>
      <View style={{ flexDirection: "row", gap: 2 }}>
        {(!duplicate || editing) && (
          <IconAction
            icon={editing ? "Check" : "Pencil"}
            label={tr("{0}第 {1} 条", {
              "0": editing ? tr("完成编辑") : tr("编辑"),
              "1": index + 1,
            })}
            tooltip={editing ? tr("完成编辑") : tr("编辑")}
            disabled={editing && error !== null}
            onPress={() => onEditing(!editing)}
          />
        )}
        <IconAction
          icon="X"
          label={tr("从候选中移除第 {0} 条", { "0": index + 1 })}
          tooltip={tr("移除候选")}
          disabled={removing}
          onPress={onRemove}
        />
      </View>
    </View>
  );
}
