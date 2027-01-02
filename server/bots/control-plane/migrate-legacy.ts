import { chmod, copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { DispatchSchema, type Dispatch } from "../../../shared/bots/projects";
import {
  InboxDeliverySchema,
  ReceiptSchema,
  TaskSchema,
  type InboxDelivery,
  type Receipt,
  type Task,
} from "../../../shared/bots/tasks";
import { pluginDataPath } from "../bot-home";
import { readRegularText } from "../files";
import {
  PROJECTION_LIMITS,
  projectDelegation,
  projectDispatch,
  projectLocalTask,
  sanitizeText,
  type DelegationRecord,
} from "./evidence";
import { ControlPlaneStore, type LegacyImportConflict, type LegacyImportCounts } from "./store";

const LEGACY_IMPORT_META_KEY = "legacy_import_v1";
const LEGACY_FILE_LIMIT = 64 * 1024 * 1024;

const LegacyDelegationSchema = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  requesterBotId: z.string(),
  requesterAgentId: z.string(),
  targetBotId: z.string(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  agentId: z.string(),
  state: z.enum(["reserved", "dispatched", "failed"]),
  at: z.string(),
});

export type LegacyMigrationCounts = LegacyImportCounts;
export type LegacyMigrationConflict = LegacyImportConflict;

export interface LegacyMigrationResult {
  migrated: boolean;
  alreadyDone: boolean;
  backupDir: string | null;
  counts: LegacyMigrationCounts;
  conflicts: LegacyMigrationConflict[];
}

export interface MigrateLegacyOptions {
  dataDir?: string;
  now?: () => Date;
}

function emptyCounts(): LegacyMigrationCounts {
  return {
    tasks: 0,
    taskDeps: 0,
    taskRuns: 0,
    taskReceipts: 0,
    taskGates: 0,
    inboxDeliveries: 0,
    dispatches: 0,
    dispatchDeliveries: 0,
    dispatchReceipts: 0,
    delegations: 0,
    skippedInvalidRows: 0,
  };
}

async function readLegacyJson(
  path: string,
): Promise<{ raw: unknown; exists: true } | { exists: false }> {
  const text = await readRegularText(path, LEGACY_FILE_LIMIT);
  if (text === null) return { exists: false };
  try {
    return { raw: JSON.parse(text) as unknown, exists: true };
  } catch (error) {
    throw new Error(
      `Couldn't parse legacy JSON ${path} during control-plane migration. Original files were preserved.`,
      { cause: error },
    );
  }
}

/** 校验旧版 JSON 根结构必须是普通对象，避免静默吞掉畸形文件。 */
function requireLegacyObject(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Legacy ${label} must contain a JSON object.`);
  }
  return raw as Record<string, unknown>;
}

function parseArrayRows<T>(
  schema: z.ZodType<T>,
  raw: unknown,
  key: string,
  label: string,
  counter: { skippedInvalidRows: number },
): T[] {
  const root = requireLegacyObject(raw, label);
  const list = root[key];
  if (list === undefined) return [];
  if (!Array.isArray(list)) {
    throw new Error(`Legacy ${label} field "${key}" must be an array.`);
  }
  const parsed: T[] = [];
  for (const entry of list) {
    const result = schema.safeParse(entry);
    if (result.success) parsed.push(result.data);
    else counter.skippedInvalidRows += 1;
  }
  return parsed;
}

function parseDelegationRows(
  raw: unknown,
  counter: { skippedInvalidRows: number },
): DelegationRecord[] {
  const root = requireLegacyObject(raw, "delegations.json");
  const rows: DelegationRecord[] = [];
  for (const value of Object.values(root)) {
    const result = LegacyDelegationSchema.safeParse(value);
    if (result.success) rows.push(result.data);
    else counter.skippedInvalidRows += 1;
  }
  return rows;
}

async function backupLegacyFiles(
  dataDir: string,
  relativePaths: readonly string[],
  stamp: string,
): Promise<string> {
  const backupDir = join(dataDir, "migrations", `v1-backup-${stamp}`);
  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  await chmod(backupDir, 0o700).catch(() => {});
  for (const rel of relativePaths) {
    const src = join(dataDir, rel);
    const dst = join(backupDir, rel);
    await mkdir(dirname(dst), { recursive: true, mode: 0o700 });
    await copyFile(src, dst);
    await chmod(dst, 0o600).catch(() => {});
  }
  return backupDir;
}

/**
 * 零数据丢失、先备份后导入、可幂等重放的旧版 JSON 账本迁移器
 * （`tasks.json`、`inbox.json`、`projects/dispatches.json`、`delegations.json` -> `control-plane.sqlite`）。
 * 迁移过程中绝不删除或覆写原始 JSON 文件，确保回滚安全。
 */
export async function migrateLegacyControlPlane(
  store: ControlPlaneStore,
  options: MigrateLegacyOptions = {},
): Promise<LegacyMigrationResult> {
  if (store.getMeta(LEGACY_IMPORT_META_KEY) !== null) {
    return {
      migrated: false,
      alreadyDone: true,
      backupDir: null,
      counts: emptyCounts(),
      conflicts: [],
    };
  }

  const dataDir = options.dataDir ?? pluginDataPath();
  const now = (options.now ?? (() => new Date()))();
  const nowIso = now.toISOString();

  const legacySpecs = [
    { rel: "tasks.json", path: join(dataDir, "tasks.json") },
    { rel: "inbox.json", path: join(dataDir, "inbox.json") },
    {
      rel: join("projects", "dispatches.json"),
      path: join(dataDir, "projects", "dispatches.json"),
    },
    { rel: "delegations.json", path: join(dataDir, "delegations.json") },
  ] as const;

  const [tasksDoc, inboxDoc, dispatchesDoc, delegationsDoc] = await Promise.all(
    legacySpecs.map((spec) => readLegacyJson(spec.path)),
  );

  const presentFiles: string[] = [];
  if (tasksDoc.exists) presentFiles.push(legacySpecs[0].rel);
  if (inboxDoc.exists) presentFiles.push(legacySpecs[1].rel);
  if (dispatchesDoc.exists) presentFiles.push(legacySpecs[2].rel);
  if (delegationsDoc.exists) presentFiles.push(legacySpecs[3].rel);

  if (presentFiles.length === 0) {
    // 即使没有旧文件，也必须在事务内原子检查并写元标记，防止并发迁移竞态。
    const { alreadyDone } = store.markLegacyMigrationIfAbsent(
      LEGACY_IMPORT_META_KEY,
      JSON.stringify({ at: nowIso, backupDir: null, counts: emptyCounts(), conflicts: [] }),
      nowIso,
    );
    return {
      migrated: false,
      alreadyDone,
      backupDir: null,
      counts: emptyCounts(),
      conflicts: [],
    };
  }

  const counter = { skippedInvalidRows: 0 };
  const tasks: Task[] = tasksDoc.exists
    ? parseArrayRows(TaskSchema, tasksDoc.raw, "tasks", "tasks.json", counter)
    : [];
  const receipts: Receipt[] = tasksDoc.exists
    ? parseArrayRows(ReceiptSchema, tasksDoc.raw, "receipts", "tasks.json", counter)
    : [];
  const inboxDeliveries: InboxDelivery[] = inboxDoc.exists
    ? parseArrayRows(InboxDeliverySchema, inboxDoc.raw, "deliveries", "inbox.json", counter)
    : [];
  const dispatches: Dispatch[] = dispatchesDoc.exists
    ? parseArrayRows(
        DispatchSchema,
        dispatchesDoc.raw,
        "dispatches",
        "projects/dispatches.json",
        counter,
      )
    : [];
  const delegations: DelegationRecord[] = delegationsDoc.exists
    ? parseDelegationRows(delegationsDoc.raw, counter)
    : [];

  const receiptsByTask = new Map<string, Receipt[]>();
  for (const receipt of receipts) {
    const list = receiptsByTask.get(receipt.taskId) ?? [];
    list.push(receipt);
    receiptsByTask.set(receipt.taskId, list);
  }

  const projectedTasks = tasks.map((task) =>
    projectLocalTask(task, receiptsByTask.get(task.taskId) ?? [], {
      warnOnTruncatedEvidence: true,
    }),
  );
  const projectedDispatches = dispatches.map((row) => projectDispatch(row));
  const projectedDelegations = delegations.map((binding) => projectDelegation(binding));
  const projectedInbox = inboxDeliveries.map((delivery) => ({
    deliveryId: delivery.deliveryId,
    kind: delivery.kind,
    orderId: delivery.taskId ?? null,
    runId: delivery.dispatchId ?? null,
    subject: sanitizeText(delivery.subject, PROJECTION_LIMITS.deliverySubject),
    body: sanitizeText(delivery.body, PROJECTION_LIMITS.deliveryBody),
    ackedAt: delivery.ackedAt ?? null,
    createdAt: delivery.createdAt,
  }));

  const stamp = nowIso.replaceAll(":", "-").replaceAll(".", "-");
  const backupDir = await backupLegacyFiles(dataDir, presentFiles, stamp);

  const outcome = store.importLegacyControlPlane({
    metaKey: LEGACY_IMPORT_META_KEY,
    nowIso,
    backupDir,
    initialSkippedInvalidRows: counter.skippedInvalidRows,
    tasks: projectedTasks,
    inboxDeliveries: projectedInbox,
    dispatches: projectedDispatches,
    delegations: projectedDelegations,
  });

  if (outcome.alreadyDone) {
    return {
      migrated: false,
      alreadyDone: true,
      backupDir: null,
      counts: emptyCounts(),
      conflicts: [],
    };
  }

  if (outcome.counts.skippedInvalidRows > 0) {
    console.warn(
      `[control-plane migration] skipped ${outcome.counts.skippedInvalidRows} invalid legacy row(s); see result.counts.skippedInvalidRows.`,
    );
  }
  if (outcome.conflicts.length > 0) {
    console.warn(
      `[control-plane migration] recorded ${outcome.conflicts.length} conflict(s) while importing legacy rows.`,
    );
  }

  return {
    migrated: true,
    alreadyDone: false,
    backupDir,
    counts: outcome.counts,
    conflicts: outcome.conflicts,
  };
}
