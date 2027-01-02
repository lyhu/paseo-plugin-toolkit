import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import type { InboxDelivery, InboxDeliveryKind } from "../../shared/bots/tasks";
import {
  gateResolveRpc,
  inboxAckRpc,
  inboxListRpc,
  taskAcceptRpc,
  taskBlockRpc,
  taskCancelRpc,
  taskCreateRpc,
  taskDispatchRpc,
  taskGetRpc,
  taskReportRpc,
  taskUnblockRpc,
  taskWatchRpc,
  tasksListRpc,
} from "../../shared/bots/rpc/tasks";
import type { BotsHost } from "./host";
import type { Relay } from "./relay";
import { taskStore, tasksEnabled, type Tasks } from "./tasks";
import { dispatchTaskToBot } from "./task-dispatch";

// The RPC surface over the task store: queries, mutations and the coordinator's
// watch. The handlers stay thin; the store owns the state machine and the queue.

export const TASKS_DISABLED =
  "Task orchestration is disabled (PASEO_BOTS_TASKS=0). Unset PASEO_BOTS_TASKS or set PASEO_BOTS_TASKS=1 to enable.";

export interface WatchTasksFilter {
  taskIds?: string[];
  kinds?: InboxDeliveryKind[];
  timeoutMs?: number;
  signal?: AbortSignal;
}

function byCreatedAt(left: InboxDelivery, right: InboxDelivery): number {
  return Date.parse(left.createdAt) - Date.parse(right.createdAt);
}

/**
 * Waits for matching unacked deliveries. It reads what is waiting now, then
 * listens for store changes until the timeout; it never polls. Each call has
 * its own seen-set and subscription, so several coordinators can wait side by
 * side. Nothing is acknowledged here or on return.
 */
export function watchTasksForStore(
  store: Tasks,
  filter: WatchTasksFilter = {},
): Promise<InboxDelivery[]> {
  const timeoutMs = filter.timeoutMs ?? 900_000;
  const taskIds = filter.taskIds && filter.taskIds.length > 0 ? new Set(filter.taskIds) : null;
  const wanted = (delivery: InboxDelivery): boolean => {
    if (delivery.ackedAt !== null) return false;
    if (filter.kinds && !filter.kinds.includes(delivery.kind)) return false;
    if (taskIds && (delivery.taskId === null || !taskIds.has(delivery.taskId))) return false;
    return true;
  };

  return new Promise<InboxDelivery[]>((resolve) => {
    const seen = new Map<string, InboxDelivery>();
    let done = false;
    let unsubscribe = (): void => {};
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (): void => {
      if (done) return;
      done = true;
      if (timer !== null) clearTimeout(timer);
      filter.signal?.removeEventListener("abort", finish);
      unsubscribe();
      resolve([...seen.values()].sort(byCreatedAt));
    };

    const refresh = async (): Promise<void> => {
      if (done) return;
      try {
        const deliveries = await store.listInbox({ unackedOnly: true, kinds: filter.kinds });
        if (done) return;
        for (const delivery of deliveries) {
          if (wanted(delivery)) seen.set(delivery.deliveryId, delivery);
        }
        // Anything already waiting is the answer: don't hold the caller for the
        // rest of the timeout when there is work to hand over.
        if (seen.size > 0) finish();
      } catch {
        // A transient read failure must not end the watch; the next change retries.
      }
    };

    // Subscribe before the first read: a delivery written between the read and
    // the subscription would otherwise be missed. Duplicates collapse by id.
    unsubscribe = store.subscribe(() => {
      void refresh();
    });
    if (filter.signal?.aborted) {
      finish();
      return;
    }
    filter.signal?.addEventListener("abort", finish, { once: true });
    timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    void refresh();
  });
}

export function watchTasks(filter: WatchTasksFilter = {}): Promise<InboxDelivery[]> {
  return watchTasksForStore(taskStore(), filter);
}

function requireStore(): Tasks {
  if (!tasksEnabled()) throw new Error(TASKS_DISABLED);
  return taskStore();
}

/**
 * 把任务存储的统一落盘回调接到控制面投影，覆盖 RPC、MCP 工具、自动结算与
 * Gate 交互等全部写入路径。控制面可能在任务存储创建之后才就绪，因此每次
 * 写入时动态读取 `host.controlPlane`；投影异常只记录日志，不影响任务写入。
 */
export function attachTaskControlPlaneProjection(host: BotsHost): () => void {
  return taskStore().onTaskSaved((task, receipts) => {
    const controlPlane = host.controlPlane;
    if (!controlPlane) return;
    try {
      controlPlane.syncLocalTask(task, receipts);
    } catch (error) {
      console.error("toolkit-bots: couldn't project local task to control plane", error);
    }
  });
}

/**
 * Registers every task and inbox RPC. `attach` gives a handler the plugin's
 * Paseo API, as the pending handler does before it needs a chat.
 */
export function registerTaskRpc(
  server: PluginServerContext,
  host: BotsHost,
  relay: Relay,
  attach: (context: PluginHandlerContext) => void = ({ paseo }) => host.attach(paseo),
  stopSignal?: AbortSignal,
): void {
  server.handle(tasksListRpc, async (input, context) => {
    attach(context);
    // The pending screen calls this on every visit. With orchestration off it
    // gets an empty list, not an error banner for every default user.
    if (!tasksEnabled()) return { tasks: [], gates: [] };
    const store = requireStore();
    const tasks = await store.list({ statuses: input.statuses, botId: input.botId });
    return { tasks, gates: tasks.flatMap((task) => task.gates) };
  });

  server.handle(taskGetRpc, async ({ taskId }, context) => {
    attach(context);
    const store = requireStore();
    // Read the task through the queue first, then the receipts, so a report in
    // flight cannot leave the task settled while its receipt looks missing.
    const task = await store.get(taskId);
    const receipts = task ? await store.listReceipts(taskId) : [];
    return { task, receipts };
  });

  server.handle(taskCreateRpc, async (input, context) => {
    attach(context);
    const task = await requireStore().create({
      objective: input.objective,
      context: input.context,
      targetBotId: input.targetBotId,
      requester: input.requester ?? { kind: "user" },
      requestKey: input.requestKey ?? null,
      dependsOn: input.dependsOn,
      maxAttempts: input.maxAttempts,
    });
    return { task };
  });

  server.handle(taskDispatchRpc, async ({ taskId, retryOf }, context) => {
    attach(context);
    requireStore();
    return await dispatchTaskToBot(host, relay, taskId, retryOf);
  });

  server.handle(taskCancelRpc, async ({ taskId }, context) => {
    attach(context);
    const task = await requireStore().cancel(taskId);
    return { task };
  });

  server.handle(taskBlockRpc, async ({ taskId, reason }, context) => {
    attach(context);
    const task = await requireStore().block(taskId, reason);
    return { task };
  });

  server.handle(taskUnblockRpc, async ({ taskId }, context) => {
    attach(context);
    const task = await requireStore().unblock(taskId);
    return { task };
  });

  server.handle(taskAcceptRpc, async (input, context) => {
    attach(context);
    return await requireStore().accept(input.taskId, {
      by: input.by ?? "user",
      evidence: input.evidence,
      note: input.note,
    });
  });

  server.handle(taskReportRpc, async (input, context) => {
    attach(context);
    return await requireStore().report({
      taskId: input.taskId,
      dispatchId: input.dispatchId,
      outcome: input.outcome,
      summary: input.summary,
      files: input.files,
      evidence: input.evidence,
      remaining: input.remaining ?? null,
    });
  });

  server.handle(taskWatchRpc, async (input, context) => {
    attach(context);
    requireStore();
    return {
      deliveries: await watchTasks({
        taskIds: input.taskIds,
        kinds: input.kinds,
        timeoutMs: input.timeoutMs,
        signal: stopSignal,
      }),
    };
  });

  server.handle(gateResolveRpc, async ({ gateId, value, note, by }, context) => {
    attach(context);
    return await requireStore().resolveGate({ gateId, value, note: note ?? null, by });
  });

  server.handle(inboxListRpc, async ({ unackedOnly, kinds }, context) => {
    attach(context);
    return { deliveries: await requireStore().listInbox({ unackedOnly, kinds }) };
  });

  server.handle(inboxAckRpc, async ({ deliveryIds }, context) => {
    attach(context);
    return { acked: await requireStore().ack(deliveryIds) };
  });
}
