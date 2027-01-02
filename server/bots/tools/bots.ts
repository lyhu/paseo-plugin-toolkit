import { z } from "zod";
import { BOT_LABEL, isBotActive, isBotLocal, type Bot } from "../../../shared/bots/bot";
import { ASKED_BY_LABEL } from "../../../shared/bots/handoff";
import { TASK_ID_PATTERN, TASK_WORKER_LABEL } from "../../../shared/bots/tasks";
import { listMatchingAgents } from "../../platform/paseo/agents";
import { askPrompt, describeHandoffChat, HANDOFF_WAIT_MS, readHandoffChat } from "../handoffs";
import { dispatchTask } from "../task-dispatch";
import { taskStore, tasksEnabled } from "../tasks";
import { defineTool, type ToolCaller } from "./mcp";

// Other bots on this host: who they are, so a bot can hand work to the right one.

export { ASKED_BY_LABEL } from "../../../shared/bots/handoff";
export { askPrompt };

/** 按状态一次分页查询所有候选，不读取时间线或返回对话明细。 */
async function activeChatCounts({ host }: ToolCaller) {
  const paseo = host.requirePaseo();
  const agents = await listMatchingAgents(paseo, {
    filter: { statuses: ["initializing", "running"] },
    includeArchived: false,
    includeBackground: true,
  });
  const counts = new Map<string, number>();
  for (const agent of agents) {
    if (agent.archivedAt || (agent.status !== "running" && agent.status !== "initializing"))
      continue;
    const id = agent.labels?.[BOT_LABEL];
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export const listBots = defineTool({
  name: "list_bots",
  description:
    "List the other bots on this Paseo host: id, name, what each does. Use it before asking another bot for help.",
  input: z.object({
    include_workload: z
      .boolean()
      .optional()
      .describe(
        "Before delegating, include ask_bot availability and counts of local running or initializing chats. Normal approval rules still apply.",
      ),
  }),
  async run({ include_workload }, caller) {
    const { bot, host } = caller;
    const others = (await host.bots()).filter((entry) => entry.id !== bot.id && isBotActive(entry));
    if (others.length === 0) return "There are no other bots.";
    const canAsk = include_workload && others.some(isBotLocal) && (await mayAsk(caller, true));
    const counts = canAsk ? await activeChatCounts(caller).catch(() => null) : null;
    return others
      .map((entry) => {
        const about = [entry.title, entry.description].filter((part) => part.trim()).join(" — ");
        const line = `- ${entry.name} (id: ${entry.id})${about ? `: ${about}` : ""}${entry.paused ? " · paused by the user" : ""}`;
        if (!include_workload) return line;
        if (entry.paused) return `${line} · ask_bot: unavailable (paused)`;
        if (entry.hostId || !canAsk)
          return `${line} · ask_bot: unavailable (${entry.hostId ? "another host" : "this chat"}) · active chats: unknown`;
        return `${line} · ask_bot: available · active chats: ${counts ? (counts.get(entry.id) ?? 0) : "unknown"}`;
      })
      .join("\n");
  },
});

/** Bots answering another bot don't ask further, and a dispatched worker must not fan out again. */
async function mayAsk({ bot, agentId, host }: ToolCaller, requireOwner = false): Promise<boolean> {
  if (bot.contactBots === "off") return false;
  const chat = await host.chatOf(agentId);
  // 查询其他机器人的负载时必须确认发起对话的归属，保留原有 ask_bot 的可用性判定。
  if (requireOwner && (!isBotLocal(bot) || chat?.botId !== bot.id)) return false;
  if (chat?.labels[ASKED_BY_LABEL]) return false;
  // Only the task feature marks workers; after it is turned off, old worker
  // chats behave like any other bot chat again.
  if (tasksEnabled() && chat?.labels[TASK_WORKER_LABEL]) return false;
  return true;
}

export async function resolveTarget(
  caller: ToolCaller,
  wanted: string,
  kind: "handoff" | "task",
): Promise<Bot> {
  const others = (await caller.host.bots()).filter(
    (entry) => entry.id !== caller.bot.id && isBotActive(entry),
  );
  const key = wanted.trim().toLowerCase();
  const exact = others.find((entry) => entry.id === wanted.trim());
  const named = others.filter((entry) => entry.name.trim().toLowerCase() === key);
  if (!exact && named.length > 1)
    throw new Error(
      `More than one bot is called "${wanted}". Use one of their ids: ${named.map((entry) => entry.id).join(", ")}.`,
    );
  const target = exact ?? named[0];
  if (!target)
    throw new Error(
      others.length
        ? `There's no other bot called "${wanted}". Ask one of: ${others.map((entry) => entry.name).join(", ")}.`
        : "There are no other bots to ask.",
    );
  if (target.hostId)
    throw new Error(
      kind === "task"
        ? "This bot runs on another host. Task orchestration is available only on this Paseo host."
        : "This bot runs on another host. Bot handoffs are available only on this Paseo host.",
    );
  // 用户暂停的 Bot 不接受新请求；说明原因，让发起方告诉用户而不是反复重试。
  if (target.paused)
    throw new Error(
      `${target.name} is paused by the user and isn't taking requests. Tell the user, or ask again after they resume it.`,
    );
  return target;
}

export const askBot = defineTool({
  name: "ask_bot",
  description:
    "Ask another bot on this Paseo for help. It works with its own tools and settings and its answer comes back here. Omit chat_id to start a new chat; pass an earlier ask_bot chat_id to continue that conversation with its existing context. Use list_bots to see who does what. Supply a request_key to make a retry safe: the same key and message are checked against this host instead of dispatching the other bot twice. Pass task_id to dispatch an existing task through the task channel instead.",
  input: z.object({
    bot: z.string().min(1).max(100).describe("The other bot's name or id."),
    message: z
      .string()
      .min(1)
      .max(20_000)
      .describe("What you need, written so the other bot can act on it without this chat."),
    chat_id: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe(
        "Continue an existing chat your bot started with ask_bot for this bot, preserving its conversation. Omit for a new task.",
      ),
    request_key: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .optional()
      .describe(
        "A stable key for this request. Reuse it exactly when retrying a lost response; choose a new key only for a new request.",
      ),
    task_id: z
      .string()
      .regex(TASK_ID_PATTERN)
      .optional()
      .describe(
        "Dispatch an existing task through the task channel instead of a plain ask. The task's target bot must be the one named here.",
      ),
    wait: z
      .boolean()
      .optional()
      .describe(
        "Wait up to about 50 seconds for the answer (the default). With false, return at once and use check_chat later.",
      ),
    notify: z
      .boolean()
      .optional()
      .describe(
        "Send a completion update to this chat when the other bot finishes (default true), including after the wait times out. Keep true for remote collection, even with wait enabled. Set false only for manual checks.",
      ),
  }),
  available: mayAsk,
  async run(
    {
      bot: wanted,
      message,
      chat_id: existingChatId,
      request_key,
      task_id,
      wait = true,
      notify = true,
    },
    caller,
  ) {
    const { bot, host, relay } = caller;
    const target = await resolveTarget(caller, wanted, "handoff");
    if (task_id)
      return dispatchTask(caller, task_id, { expectedTargetId: target.id, note: message });
    return host.handoffs.ask({
      requester: { bot, agentId: caller.agentId },
      relay,
      target,
      message,
      existingChatId,
      requestKey: request_key,
      wait,
      notify,
    });
  },
});

export const checkChat = defineTool({
  name: "check_chat",
  description:
    "Check a chat you started with ask_bot (or one of your own chats): whether it's still working, and its latest answer.",
  input: z.object({
    chat_id: z.string().min(1).max(100).describe("The chat id ask_bot or search_chats gave you."),
    wait: z
      .boolean()
      .optional()
      .describe("If it's still working, wait up to about 50 seconds for it to finish."),
  }),
  async run({ chat_id: chatId, wait = false }, { bot, host }) {
    const paseo = host.requirePaseo();
    const id = chatId.trim();
    let chat = await readHandoffChat(paseo, id, bot.id);
    const owner = chat.labels[BOT_LABEL];
    if (owner !== bot.id && chat.labels[ASKED_BY_LABEL] !== bot.id)
      throw new Error("You can only check your own chats and ones you started with ask_bot.");
    if (wait && chat.state === "running") {
      await paseo.agents
        .ref(id)
        .waitForFinish(HANDOFF_WAIT_MS)
        .catch(() => null);
      chat = await readHandoffChat(paseo, id, bot.id);
    }
    const who = owner === bot.id ? "You" : ((await host.bot(owner ?? ""))?.name ?? "The other bot");
    const text = `"${chat.title}": ${describeHandoffChat(chat, who, id)}`;
    if (!tasksEnabled()) return text;
    try {
      const related = await taskStore().taskForAgent(id);
      if (!related) return text;
      const attempt = related.attempts.find((candidate) => candidate.agentId === id);
      return `${text} Task ${related.taskId}: ${related.status}${attempt ? ` (dispatch ${attempt.dispatchId}, ${attempt.state})` : ""}.`;
    } catch {
      return text;
    }
  },
});
