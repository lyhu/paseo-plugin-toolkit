import { tr } from "../platform/i18n";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import type { Question } from "../../shared/quick-questions/contracts";
import { Button, Chip, Field, Label, tint, useColors, type FieldKeyEvent } from "../ui/primitives";
import {
  FILTER_THRESHOLD,
  MAX_QUESTION_LENGTH,
  appendQuestions,
  filterQuestions,
  moveQuestion,
  questionError,
  questionStatus,
  type QuestionStatus,
} from "./draft";
import { EmptyState, Hint, IconAction, readKey, showKeyboardHints } from "./parts";
import { QuestionActions } from "./question-actions";

interface Editing {
  id: string;
  /** 进入编辑时的文本，用于「撤销」。 */
  original: string;
}

/** 话术库标签页：常驻添加框、筛选与可原位编辑的紧凑列表。 */
export function Library({
  questions,
  saved,
  busy,
  onChange,
  onOpenSummary,
}: {
  questions: Question[];
  saved: Question[];
  busy: boolean;
  onChange(questions: Question[], notice?: string): void;
  onOpenSummary(): void;
}) {
  const colors = useColors();
  const [newText, setNewText] = useState("");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const savedById = useMemo(() => new Map(saved.map((q) => [q.id, q])), [saved]);
  const filtering = questions.length > FILTER_THRESHOLD && filter.trim() !== "";
  const visible = useMemo(
    () => filterQuestions(questions, filtering ? filter : ""),
    [questions, filter, filtering],
  );
  const newError = newText.length > MAX_QUESTION_LENGTH;

  function add() {
    const text = newText.trim();
    if (!text || newError) return;
    const result = appendQuestions(questions, [
      { id: "new", text, origin: "custom", frequency: 0, sources: [] },
    ]);
    if (!result.added) {
      onChange(questions, tr("已存在相同话术，未重复添加。"));
      return;
    }
    setNewText("");
    setFilter("");
    onChange(result.questions, "");
  }
  function onAddKey(event: FieldKeyEvent) {
    const key = readKey(event);
    if (!key || key.composing || key.key !== "Enter" || key.shift) return;
    event.preventDefault?.();
    add();
  }
  function edit(id: string, text: string) {
    onChange(questions.map((q) => (q.id === id ? { ...q, text } : q)));
  }
  function finishEditing() {
    if (!editing) return;
    const current = questions.find((q) => q.id === editing.id);
    if (current && questionError(current.text)) return;
    if (current && current.text !== current.text.trim()) edit(current.id, current.text.trim());
    setEditing(null);
  }
  function revertEditing() {
    if (!editing) return;
    edit(editing.id, editing.original);
    setEditing(null);
  }
  function onEditKey(event: FieldKeyEvent) {
    const key = readKey(event);
    if (!key || key.composing) return;
    if (key.key === "Escape") {
      event.preventDefault?.();
      revertEditing();
    } else if (key.key === "Enter" && key.mod) {
      event.preventDefault?.();
      finishEditing();
    }
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Field
              value={newText}
              onChangeText={setNewText}
              onKeyPress={onAddKey}
              placeholder={tr("输入新的快捷提问")}
              multiline
              minHeight={44}
              disabled={busy}
              error={newError}
            />
          </View>
          <Button primary disabled={busy || !newText.trim() || newError} onPress={add}>
            {tr("＋ 添加")}
          </Button>
        </View>
        <Hint tone={newError ? "danger" : undefined}>
          {newError
            ? tr("单条不超过 8000 字 · 当前 {0} 字", { "0": newText.length })
            : showKeyboardHints
              ? tr("Enter 添加 · Shift+Enter 换行 · 单条最多 8000 字")
              : tr("单条最多 8000 字")}
        </Hint>
      </View>

      {questions.length > FILTER_THRESHOLD && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Hint>
              {filtering
                ? tr("{0} / {1} 条", { "0": visible.length, "1": questions.length })
                : tr("共 {0} 条", { "0": questions.length })}
              {filtering ? tr(" · 筛选时不能调整顺序") : ""}
            </Hint>
          </View>
          <View style={{ width: 240 }}>
            <Field value={filter} onChangeText={setFilter} placeholder={tr("筛选话术")} />
          </View>
        </View>
      )}

      {!questions.length && (
        <EmptyState
          icon="MessagesSquare"
          title={tr("还没有快捷提问")}
          description={tr("在上方输入框直接添加，或从历史对话中自动提炼常用问题。")}
          action={<Button onPress={onOpenSummary}>{tr("✦ 从对话智能总结")}</Button>}
        />
      )}
      {questions.length > 0 && !visible.length && <Label muted>{tr("无匹配结果")}</Label>}
      {visible.length > 0 && (
        <View
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            backgroundColor: colors.surface1,
          }}
        >
          {visible.map(({ question, index }, position) => (
            <QuestionRow
              key={question.id}
              question={question}
              index={index}
              first={position === 0}
              lastVisible={position === visible.length - 1}
              last={index === questions.length - 1}
              status={questionStatus(savedById, question)}
              editing={editing?.id === question.id}
              deleting={deletingId === question.id}
              busy={busy}
              canMove={!filtering && !busy}
              onMove={(offset) => onChange(moveQuestion(questions, index, offset))}
              onEdit={(text) => edit(question.id, text)}
              onKeyPress={onEditKey}
              onStartEditing={() => {
                finishEditing();
                setDeletingId(null);
                setEditing({ id: question.id, original: question.text });
              }}
              onFinishEditing={finishEditing}
              onRevertEditing={revertEditing}
              onRequestDelete={() => {
                if (editing?.id === question.id) setEditing(null);
                setDeletingId(question.id);
              }}
              onCancelDelete={() => setDeletingId(null)}
              onConfirmDelete={() => {
                setDeletingId(null);
                onChange(
                  questions.filter((item) => item.id !== question.id),
                  tr("已从草稿移除，请保存修改。"),
                );
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function QuestionRow({
  question,
  index,
  first,
  lastVisible,
  last,
  status,
  editing,
  deleting,
  busy,
  canMove,
  onMove,
  onEdit,
  onKeyPress,
  onStartEditing,
  onFinishEditing,
  onRevertEditing,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  question: Question;
  index: number;
  first: boolean;
  /** 当前筛选结果中的最后一行，用于圆角。 */
  lastVisible: boolean;
  last: boolean;
  status: QuestionStatus;
  editing: boolean;
  deleting: boolean;
  busy: boolean;
  canMove: boolean;
  onMove(offset: number): void;
  onEdit(text: string): void;
  onKeyPress(event: FieldKeyEvent): void;
  onStartEditing(): void;
  onFinishEditing(): void;
  onRevertEditing(): void;
  onRequestDelete(): void;
  onCancelDelete(): void;
  onConfirmDelete(): void;
}) {
  const colors = useColors();
  const error = questionError(question.text);
  let accent = "transparent";
  if (deleting || error) accent = colors.statusDanger;
  else if (editing) accent = colors.accent;
  else if (status === "new") accent = colors.statusSuccess;
  else if (status === "edited") accent = colors.statusWarning;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        paddingVertical: 10,
        paddingLeft: 4,
        paddingRight: 10,
        borderTopWidth: first ? 0 : 1,
        borderColor: colors.border,
        borderTopLeftRadius: first ? 9 : 0,
        borderTopRightRadius: first ? 9 : 0,
        borderBottomLeftRadius: lastVisible ? 9 : 0,
        borderBottomRightRadius: lastVisible ? 9 : 0,
        borderLeftWidth: 3,
        borderLeftColor: accent,
        backgroundColor: deleting
          ? tint(colors.statusDanger, 0.1)
          : editing
            ? colors.surface0
            : "transparent",
      }}
    >
      <View style={{ width: 26, alignItems: "center" }}>
        <IconAction
          icon="ChevronUp"
          label={tr("上移第 {0} 条", { "0": index + 1 })}
          tooltip={tr("上移")}
          align="start"
          size={13}
          width={24}
          height={16}
          disabled={!canMove || index === 0}
          onPress={() => onMove(-1)}
        />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
          {index + 1}
        </Text>
        <IconAction
          icon="ChevronDown"
          label={tr("下移第 {0} 条", { "0": index + 1 })}
          tooltip={tr("下移")}
          align="start"
          size={13}
          width={24}
          height={16}
          disabled={!canMove || last}
          onPress={() => onMove(1)}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 6, paddingTop: 2 }}>
        {editing ? (
          <>
            <Field
              autoFocus
              value={question.text}
              onChangeText={onEdit}
              onKeyPress={onKeyPress}
              placeholder={tr("快捷提问话术")}
              multiline
              minHeight={74}
              focused
              error={error !== null}
              disabled={busy}
            />
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 160 }}>
                <Hint tone={error ? "danger" : undefined}>
                  {error
                    ? errorText(error, question.text.length)
                    : showKeyboardHints
                      ? tr("⌘/Ctrl+Enter 完成 · Esc 撤销本条修改")
                      : tr("{0} / 8000 字", { "0": question.text.length })}
                </Hint>
              </View>
              <Button compact ghost disabled={busy} onPress={onRevertEditing}>
                {tr("撤销")}
              </Button>
              <Button compact disabled={busy || error !== null} onPress={onFinishEditing}>
                {tr("完成")}
              </Button>
            </View>
          </>
        ) : (
          <>
            <Text style={{ color: colors.foreground, fontSize: 14, lineHeight: 21 }}>
              {question.text}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {question.origin === "history" ? (
                <Chip tone="accent">{tr("总结 · 约 {0} 次", { "0": question.frequency })}</Chip>
              ) : (
                <Chip>{tr("手动")}</Chip>
              )}
              {status === "new" && <Chip tone="success">{tr("新增")}</Chip>}
              {status === "edited" && <Chip tone="warning">{tr("已修改")}</Chip>}
            </View>
            {error && <Hint tone="danger">{errorText(error, question.text.length)}</Hint>}
          </>
        )}
      </View>
      {!editing && (
        <QuestionActions
          index={index}
          confirming={deleting}
          busy={busy}
          onEdit={onStartEditing}
          onRequestDelete={onRequestDelete}
          onCancel={onCancelDelete}
          onConfirm={onConfirmDelete}
        />
      )}
    </View>
  );
}

function errorText(error: "empty" | "tooLong", length: number) {
  return error === "empty"
    ? tr("话术不能为空")
    : tr("单条不超过 8000 字 · 当前 {0} 字", { "0": length });
}
