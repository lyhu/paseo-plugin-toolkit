import { join } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createKeyedJsonStore } from "../platform/storage/keyed-json";
import { fileStatStamp } from "../platform/storage/revisioned-json";
import { LocalizedError } from "../../shared/core/i18n-core";
import {
  DEFAULT_HISTORY_LIMIT,
  historyLimitSchema,
  summaryPromptSchema,
  questionKey,
  questionSchema,
  type Workspace,
} from "../../shared/quick-questions/contracts";
import { DEFAULT_SUMMARY_PROMPT } from "../../shared/quick-questions/summary-prompt";

const documentSchema = z.object({
  summaryPrompt: summaryPromptSchema.default(DEFAULT_SUMMARY_PROMPT),
  historyLimit: historyLimitSchema.default(DEFAULT_HISTORY_LIMIT),
  revision: z.number().int().nonnegative().default(0),
  enabled: z.boolean().default(true),
  questions: z.array(questionSchema).default([]),
});
export type Document = z.infer<typeof documentSchema>;
export type WorkspaceDocument = Omit<Workspace, "featureEnabled" | "model">;

const MAX_CACHED_WORKSPACES = 32;
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

function validateQuestions(document: Document) {
  const seen = new Set<string>();
  for (const question of document.questions) {
    const key = questionKey(question.text);
    if (seen.has(key)) throw new LocalizedError("quickQuestions.error.duplicateQuestions");
    seen.add(key);
  }
  if (new Set(document.questions.map((q) => q.id)).size !== document.questions.length)
    throw new LocalizedError("quickQuestions.error.duplicateIds");
}

function hashFilename(workspaceId: string) {
  return `${createHash("sha256").update(workspaceId).digest("hex")}.json`;
}

export function createStorage(
  root = join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "toolkit", "quick-questions"),
) {
  const store = createKeyedJsonStore<Document>({
    directory: root,
    schema: documentSchema,
    create: () => documentSchema.parse({}),
    concurrencyError: new LocalizedError("quickQuestions.error.stale").message,
    maxEntries: MAX_CACHED_WORKSPACES,
    maxBytes: MAX_DOCUMENT_BYTES,
    filename: hashFilename,
  });

  function version(workspaceId: string): string {
    try {
      return fileStatStamp(join(root, hashFilename(workspaceId)));
    } catch {
      return "missing";
    }
  }

  function read(workspaceId: string): Document {
    try {
      return store.read(workspaceId);
    } catch (error) {
      const localized = new LocalizedError("quickQuestions.error.read");
      localized.cause = error;
      throw localized;
    }
  }

  function save(
    workspaceId: string,
    revision: number,
    update: (current: Document) => Document,
  ): WorkspaceDocument {
    const next = store.update(workspaceId, revision, (current) => {
      const document = update(current);
      validateQuestions(document);
      return document;
    });
    return publicWorkspace(next);
  }

  return { read, save, version };
}

/** 投影出不包含功能开关与模型凭证的公开工作区文档。 */
export function publicWorkspace(document: Document): WorkspaceDocument {
  return {
    revision: document.revision,
    historyLimit: document.historyLimit,
    summaryPrompt: document.summaryPrompt,
    enabled: document.enabled,
    questions: document.questions,
  };
}
