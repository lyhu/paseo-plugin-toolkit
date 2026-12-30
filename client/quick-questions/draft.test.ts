import { describe, expect, it } from "vitest";
import type { Question } from "../../shared/quick-questions/contracts";
import {
  appendQuestions,
  candidateSelection,
  diffQuestions,
  filterQuestions,
  moveQuestion,
  questionError,
  questionStatus,
} from "./draft";

function question(id: string, text: string, frequency = 0): Question {
  return { id, text, origin: frequency ? "history" : "custom", frequency, sources: [] };
}

const saved = [question("a", "继续执行"), question("b", "提交代码"), question("c", "Code Review")];

describe("diffQuestions", () => {
  it("reports no changes for the saved list", () => {
    expect(diffQuestions(saved, [...saved])).toEqual({
      added: 0,
      edited: 0,
      removed: 0,
      reordered: false,
      total: 0,
    });
  });

  it("counts additions, edits, removals and a reorder as one change", () => {
    const draft = [
      { ...saved[2]!, text: "请做 Code Review" },
      saved[0]!,
      question("d", "运行测试"),
    ];
    expect(diffQuestions(saved, draft)).toEqual({
      added: 1,
      edited: 1,
      removed: 1,
      reordered: true,
      total: 4,
    });
  });

  it("does not treat a removal alone as a reorder", () => {
    expect(diffQuestions(saved, [saved[0]!, saved[2]!]).reordered).toBe(false);
  });
});

it("marks new and edited questions relative to the saved list", () => {
  const byId = new Map(saved.map((q) => [q.id, q]));
  expect(questionStatus(byId, saved[0]!)).toBeNull();
  expect(questionStatus(byId, { ...saved[0]!, text: "改过" })).toBe("edited");
  expect(questionStatus(byId, question("x", "新的"))).toBe("new");
});

it("validates empty and oversized questions", () => {
  expect(questionError("  ")).toBe("empty");
  expect(questionError("x".repeat(8001))).toBe("tooLong");
  expect(questionError("ok")).toBeNull();
});

it("appends questions while skipping duplicates in the draft and within the batch", () => {
  let id = 0;
  const result = appendQuestions(
    saved,
    [question("n1", "  提交代码 "), question("n2", "运行测试"), question("n3", "运行测试\n")],
    () => `new-${++id}`,
  );
  expect(result.added).toBe(1);
  expect(result.skipped).toBe(2);
  expect(result.questions.at(-1)).toMatchObject({ id: "new-1", text: "运行测试" });
});

it("moves questions within bounds only", () => {
  expect(moveQuestion(saved, 0, 1).map((q) => q.id)).toEqual(["b", "a", "c"]);
  expect(moveQuestion(saved, 0, -1)).toBe(saved);
  expect(moveQuestion(saved, 2, 1)).toBe(saved);
});

it("filters questions case-insensitively and keeps original indexes", () => {
  expect(filterQuestions(saved, "review")).toEqual([{ question: saved[2], index: 2 }]);
  expect(filterQuestions(saved, " ")).toHaveLength(3);
});

describe("candidateSelection", () => {
  const candidates = [
    question("c1", "提交代码", 4),
    question("c2", "运行测试", 3),
    question("c3", "", 2),
    question("c4", "整理变更说明", 1),
  ];
  const existing = new Set(["提交代码"]);

  it("excludes candidates already in the library and invalid ones", () => {
    const result = candidateSelection(candidates, new Set(["c1", "c2", "c3"]), existing);
    expect(result.selectable.map((q) => q.id)).toEqual(["c2", "c4"]);
    expect(result.chosen.map((q) => q.id)).toEqual(["c2"]);
    expect(result.state).toBe("some");
  });

  it("reports all and none states", () => {
    expect(candidateSelection(candidates, new Set(["c2", "c4"]), existing).state).toBe("all");
    expect(candidateSelection(candidates, new Set(["c1"]), existing).state).toBe("none");
  });
});
