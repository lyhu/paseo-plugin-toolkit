import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ProposalSchema, type Proposal, type ProposalDecision } from "../../shared/bots/proposals";
import { parseSkillFrontmatter } from "../../shared/bots/skills";
import { pluginDataPath } from "./bot-home";
import { deliverToIdleBotChat } from "../../shared/bots/sdk";
import { DocumentStore, readJsonDocument, writeJsonDocument } from "./document-store";
import type { BotsHost } from "./host";
import { librarySkillPath, sha256, writeSkill } from "./library";

// Proposals wait in one file until the user saves or dismisses their card.
// Only delivered decisions can be retired; pending applications and deliveries survive.

const KEEP = 200;
const MAX_PROPOSALS_BYTES = 16 * 1024 * 1024;

type NewProposal = Pick<Proposal, "botId" | "agentId" | "kind" | "data">;

function storePath(): string {
  return join(pluginDataPath(), "proposals.json");
}

const stores = new Map<string, DocumentStore<{ proposals: Proposal[] }>>();

/** 重置提案存储、投递队列与等待状态缓存。 */
export function resetProposalStores(): void {
  stores.clear();
  deliveries.clear();
  waitingByPath.clear();
}

function parseProposals(raw: unknown): { proposals: Proposal[] } {
  try {
    const saved = raw as { proposals?: unknown };
    return { proposals: ProposalSchema.array().parse(saved.proposals) };
  } catch (error) {
    throw new Error("Couldn't read saved proposals. The existing file was kept intact.", {
      cause: error,
    });
  }
}

function proposalStore(): DocumentStore<{ proposals: Proposal[] }> {
  const path = storePath();
  let store = stores.get(path);
  if (!store) {
    store = new DocumentStore(
      () => readJsonDocument(path, MAX_PROPOSALS_BYTES, () => ({ proposals: [] }), parseProposals),
      (doc) => writeJsonDocument(path, doc),
    );
    stores.set(path, store);
  }
  return store;
}

async function load(): Promise<Proposal[]> {
  const proposals = (await proposalStore().read()).proposals;
  noteWaiting(proposals);
  return proposals;
}

/**
 * 每个存储路径上次读写时是否存在 waiting 通知。没有 waiting 时，后台定时器回退到 60s
 * 空闲检查，避免无事时每 5s 唤醒事件循环；一旦出现 waiting 通知立即唤醒切回 5s 重试。
 */
const waitingByPath = new Map<string, boolean>();
const waitingListeners = new Set<() => void>();
const PROPOSAL_ACTIVE_POLL_MS = 5_000;
const PROPOSAL_IDLE_POLL_MS = 60_000;

function noteWaiting(proposals: Proposal[]) {
  const path = storePath();
  const prev = waitingByPath.get(path);
  const next = proposals.some((proposal) => proposal.notification?.status === "waiting");
  waitingByPath.set(path, next);
  if (next && prev === false) {
    for (const listener of waitingListeners) listener();
  }
}

/** One read-modify-write at a time, backed by the shared DocumentStore seam. */
function update<T>(
  change: (
    proposals: Proposal[],
  ) => { proposals: Proposal[]; result: T } | Promise<{ proposals: Proposal[]; result: T }>,
): Promise<T> {
  return proposalStore().change(async (doc) => {
    const { proposals, result } = await change(doc.proposals);
    doc.proposals = proposals;
    noteWaiting(proposals);
    return result;
  });
}

export function createProposal(input: NewProposal): Promise<Proposal> {
  const proposal = {
    ...input,
    id: `p-${randomBytes(5).toString("hex")}`,
    status: "pending",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  } as Proposal;
  return update((proposals) => {
    const retained = [...proposals];
    while (retained.length >= KEEP) {
      const index = retained.findIndex(
        (entry) =>
          entry.status !== "pending" &&
          (!entry.notification ||
            entry.notification.status === "sent" ||
            entry.notification.status === "unavailable"),
      );
      if (index < 0)
        throw new Error(
          "Finish or dismiss existing proposals before creating another (200 pending cards).",
        );
      retained.splice(index, 1);
    }
    return { proposals: [...retained, proposal], result: proposal };
  });
}

export async function getProposal(id: string): Promise<Proposal | null> {
  return (await load()).find((proposal) => proposal.id === id) ?? null;
}

/** 只读：仍在等待用户决定的提案，复用同一个全量读取。 */
export async function listPendingProposals(): Promise<Proposal[]> {
  return (await load()).filter((proposal) => proposal.status === "pending");
}

/** Preparing a skill never writes its file or marks the proposal accepted. */
export async function prepareProposal(id: string, receiptIds: readonly string[] = []) {
  const proposals = await load();
  const proposal = proposals.find((entry) => entry.id === id);
  if (!proposal) throw new Error("This proposal is no longer available.");
  let skill;
  if (proposal.kind === "skill" && proposal.status === "pending") {
    librarySkillPath(proposal.data.name);
    if (Buffer.byteLength(proposal.data.text, "utf8") > 512 * 1024)
      throw new Error("A skill file must be at most 512 KB.");
    skill = {
      id: proposal.data.name,
      description: parseSkillFrontmatter(proposal.data.text).description ?? "",
      sha: sha256(proposal.data.text),
    };
  }
  return {
    proposal,
    ...(skill ? { skill } : {}),
    expiredReceiptIds: receiptIds.filter(
      (receiptId) => !proposals.some((entry) => entry.id === receiptId),
    ),
  };
}

function decisionText(proposal: Proposal, status: ProposalDecision): string {
  if (status === "dismissed") return `Proposal ${proposal.id} dismissed by the user.`;
  const detail =
    proposal.kind === "changes"
      ? `${proposal.data.changes.length} ${proposal.data.changes.length === 1 ? "change" : "changes"}`
      : proposal.kind === "skill"
        ? "skill saved and enabled"
        : "routine created";
  return `Proposal ${proposal.id} applied by the user (${detail}).`;
}

const deliveries = new Map<string, Promise<Proposal>>();

/** The settings receipt is authoritative; a failed settings save cannot announce success. */
function completeProposal(
  id: string,
  status: ProposalDecision,
  host: BotsHost,
  stopped?: () => boolean,
): Promise<Proposal> {
  const key = `${storePath()}:${id}`;
  const previous = deliveries.get(key) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      let proposal = await update(async (proposals) => {
        const current = proposals.find((candidate) => candidate.id === id);
        if (!current) throw new Error("This proposal is no longer available.");
        if (current.status !== "pending") {
          if (current.status !== status)
            throw new Error(
              current.status === "accepted" ? "It's already saved." : "It was dismissed.",
            );
          return { proposals, result: current };
        }
        const values = await host.values();
        if (!values) throw new Error("Bot settings are unavailable. Retry when they have loaded.");
        const receipt = values.proposalDecisions?.find((entry) => entry.id === id);
        if (receipt?.status !== status)
          throw new Error(
            "The proposal decision has not been saved to settings. Try again from its card.",
          );
        if (status === "accepted" && current.kind === "skill")
          await writeSkill({ id: current.data.name, text: current.data.text });
        const resolved: Proposal = {
          ...current,
          status,
          resolvedAt: new Date().toISOString(),
          notification: { status: "pending", text: decisionText(current, status), error: null },
        };
        return {
          proposals: proposals.map((entry) => (entry.id === id ? resolved : entry)),
          result: resolved,
        };
      });
      // Historical decisions have no notification, and successful retries are no-ops.
      if (
        !proposal.notification ||
        proposal.notification.status === "sent" ||
        proposal.notification.status === "unavailable"
      )
        return proposal;
      if (stopped?.()) return proposal;
      let error: string | null = null;
      let waiting = false;
      let unavailable = false;
      let outcome;
      try {
        outcome = await deliverToIdleBotChat(host.requirePaseo(), {
          agentId: proposal.agentId,
          botId: proposal.botId,
          text: proposal.notification.text,
          messageId: `bots-proposal-${proposal.id}`,
          stopped,
        });
      } catch (cause) {
        outcome = {
          kind: "error" as const,
          outcomeUnknown: false,
          message: cause instanceof Error ? cause.message : String(cause),
        };
      }
      if (outcome.kind === "stopped") return proposal;
      if (outcome.kind === "unavailable") {
        unavailable = true;
        error = "The proposing chat is no longer available. The decision was saved.";
      } else if (outcome.kind === "archived") {
        error = "The proposing chat is archived. Restore it before retrying the notification.";
      } else if (outcome.kind === "waiting") {
        waiting = true;
      } else if (outcome.kind === "error") {
        error = outcome.outcomeUnknown
          ? "Paseo received the decision, but delivery could not be confirmed. Check the chat before taking further action."
          : outcome.message.slice(0, 2000);
      }
      proposal = await update((proposals) => {
        const current = proposals.find((entry) => entry.id === id)!;
        const saved: Proposal = {
          ...current,
          notification: {
            ...proposal.notification!,
            status: unavailable ? "unavailable" : waiting ? "waiting" : error ? "pending" : "sent",
            error,
          },
        };
        return {
          proposals: proposals.map((entry) => (entry.id === id ? saved : entry)),
          result: saved,
        };
      });
      return proposal;
    });
  deliveries.set(key, next);
  void next
    .finally(() => {
      if (deliveries.get(key) === next) deliveries.delete(key);
    })
    .catch(() => {});
  return next;
}

export function dismissProposal(id: string, host: BotsHost): Promise<Proposal> {
  return completeProposal(id, "dismissed", host);
}

export async function acceptProposal(id: string, host: BotsHost): Promise<{ proposal: Proposal }> {
  return { proposal: await completeProposal(id, "accepted", host) };
}

/** Resume durable work after reconnect/reload; polling only retries busy-chat deferrals. */
export async function retryProposalNotifications(
  host: BotsHost,
  options: {
    waitingOnly?: boolean;
    agentId?: string;
    stopped?: () => boolean;
    /** 仅定时轮询使用：已知没有 waiting 通知时直接返回。 */
    skipIfNoneWaiting?: boolean;
  } = {},
): Promise<void> {
  if (!host.paseo || options.stopped?.()) return;
  if (options.skipIfNoneWaiting && waitingByPath.get(storePath()) === false) return;
  const values = await host.values();
  if (!values) return; // Invalid/unavailable settings are not deleted settings.
  for (const proposal of await load()) {
    if (options.stopped?.()) return;
    if (options.agentId && proposal.agentId !== options.agentId) continue;
    if (options.waitingOnly && proposal.notification?.status !== "waiting") continue;
    const status =
      proposal.status === "pending"
        ? values.proposalDecisions?.find((entry) => entry.id === proposal.id)?.status
        : proposal.notification &&
            (proposal.notification.status === "pending" ||
              proposal.notification.status === "waiting")
          ? proposal.status
          : null;
    if (status)
      await completeProposal(proposal.id, status, host, options.stopped).catch((error: unknown) =>
        console.error("toolkit-bots: couldn't finish a proposal decision", error),
      );
  }
}

export interface ProposalNotificationsHandle {
  stop: () => Promise<void>;
  retryForAgent: (agentId: string) => void;
}

export function registerProposalNotifications(host: BotsHost): ProposalNotificationsHandle {
  let stopped = false;
  let polling = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tasks = new Set<Promise<void>>();
  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const retry = (
    options: { waitingOnly?: boolean; agentId?: string; skipIfNoneWaiting?: boolean } = {},
  ) => {
    // send() invokes lifecycle hooks; never await delivery from inside such a hook.
    if (stopped) return Promise.resolve();
    const task = retryProposalNotifications(host, { ...options, stopped: () => stopped }).catch(
      (error: unknown) =>
        console.error("toolkit-bots: couldn't retry proposal notifications", error),
    );
    tasks.add(task);
    void task.finally(() => tasks.delete(task));
    return task;
  };
  const schedule = (delayMs?: number) => {
    clearTimer();
    if (stopped) return;
    const idle = waitingByPath.get(storePath()) === false;
    const waitMs = delayMs ?? (idle ? PROPOSAL_IDLE_POLL_MS : PROPOSAL_ACTIVE_POLL_MS);
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      if (polling) {
        schedule(PROPOSAL_ACTIVE_POLL_MS);
        return;
      }
      polling = true;
      // 空闲态按 60s 真实检查一次（兼顾进程外修改）；活跃态按 5s 重试 waiting 通知。
      void retry({ waitingOnly: true, skipIfNoneWaiting: false }).finally(() => {
        polling = false;
        schedule();
      });
    }, waitMs);
    timer.unref();
  };
  const onWaitingAppeared = () => {
    if (!stopped) schedule(PROPOSAL_ACTIVE_POLL_MS);
  };
  waitingListeners.add(onWaitingAppeared);
  const detach = host.onAttach(() => {
    void retry().finally(() => schedule());
  });
  schedule();
  return {
    stop: async () => {
      stopped = true;
      clearTimer();
      waitingListeners.delete(onWaitingAppeared);
      detach();
      await Promise.allSettled(tasks);
    },
    retryForAgent: (agentId: string) => {
      void retry({ agentId }).finally(() => schedule());
    },
  };
}
