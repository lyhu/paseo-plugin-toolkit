import { questionKey, type Question } from "../../shared/quick-questions/contracts";

/** 单条话术的最大长度，与服务端 questionSchema 保持一致。 */
export const MAX_QUESTION_LENGTH = 8000;
/** 话术超过该条数时显示筛选框。 */
export const FILTER_THRESHOLD = 10;
/** 「选频次 ≥ N」快捷选择使用的阈值。 */
export const FREQUENT_THRESHOLD = 3;

export type QuestionError = "empty" | "tooLong";

export function questionError(text: string): QuestionError | null {
  if (!text.trim()) return "empty";
  if (text.length > MAX_QUESTION_LENGTH) return "tooLong";
  return null;
}

export interface DraftChanges {
  added: number;
  edited: number;
  removed: number;
  reordered: boolean;
  /** 保存条展示的改动项数；排序调整整体算 1 项。 */
  total: number;
}

/** 对比已保存版本与草稿，统计新增、修改、删除与排序变化。 */
export function diffQuestions(saved: Question[], draft: Question[]): DraftChanges {
  const savedById = new Map(saved.map((question) => [question.id, question]));
  const draftIds = new Set(draft.map((question) => question.id));
  let added = 0;
  let edited = 0;
  for (const question of draft) {
    const previous = savedById.get(question.id);
    if (!previous) added++;
    else if (previous.text !== question.text) edited++;
  }
  const kept = saved.filter((question) => draftIds.has(question.id));
  const removed = saved.length - kept.length;
  const keptOrder = draft.filter((question) => savedById.has(question.id));
  const reordered = kept.some((question, index) => question.id !== keptOrder[index]?.id);
  return {
    added,
    edited,
    removed,
    reordered,
    total: added + edited + removed + (reordered ? 1 : 0),
  };
}

export type QuestionStatus = "new" | "edited" | null;

export function questionStatus(
  saved: ReadonlyMap<string, Question>,
  question: Question,
): QuestionStatus {
  const previous = saved.get(question.id);
  if (!previous) return "new";
  return previous.text === question.text ? null : "edited";
}

let sequence = 0;
function nextId() {
  sequence++;
  return `question-${Date.now()}-${sequence}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 追加话术并跳过与草稿中已有话术（或本批内部）重复的条目。 */
export function appendQuestions(
  existing: Question[],
  incoming: Question[],
  makeId: () => string = nextId,
): { questions: Question[]; added: number; skipped: number } {
  const keys = new Set(existing.map((question) => questionKey(question.text)));
  const added: Question[] = [];
  for (const question of incoming) {
    const text = question.text.trim();
    const key = questionKey(text);
    if (!text || keys.has(key)) continue;
    keys.add(key);
    added.push({ ...question, text, id: makeId() });
  }
  return {
    questions: [...existing, ...added],
    added: added.length,
    skipped: incoming.length - added.length,
  };
}

export function moveQuestion(questions: Question[], index: number, offset: number): Question[] {
  const destination = index + offset;
  if (index < 0 || index >= questions.length) return questions;
  if (destination < 0 || destination >= questions.length) return questions;
  const next = [...questions];
  [next[index], next[destination]] = [next[destination]!, next[index]!];
  return next;
}

/** 按关键字筛选话术，保留原始序号以便展示与排序。 */
export function filterQuestions(questions: Question[], query: string) {
  const needle = query.trim().toLocaleLowerCase();
  const indexed = questions.map((question, index) => ({ question, index }));
  if (!needle) return indexed;
  return indexed.filter(({ question }) => question.text.toLocaleLowerCase().includes(needle));
}

export type SelectionState = "none" | "some" | "all";

/**
 * 候选审核的选择状态：已在话术库中的候选和无效候选不可选，
 * 即使之前勾选过也不会被加入。
 */
export function candidateSelection(
  candidates: Question[],
  selected: ReadonlySet<string>,
  existingKeys: ReadonlySet<string>,
) {
  const selectable = candidates.filter(
    (candidate) =>
      !existingKeys.has(questionKey(candidate.text)) && questionError(candidate.text) === null,
  );
  const chosen = selectable.filter((candidate) => selected.has(candidate.id));
  let state: SelectionState = "none";
  if (chosen.length && chosen.length === selectable.length) state = "all";
  else if (chosen.length) state = "some";
  return { selectable, chosen, state };
}
