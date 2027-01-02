import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Library } from "../../../shared/bots/bot";
import {
  botDataCleanupRpc,
  botDataSummaryRpc,
  chatContextNoteAckRpc,
  chatContextNoteRpc,
  ensureBotHomeRpc,
  helloRpc,
  systemPromptRpc,
} from "../../../shared/bots/rpc/core";
import { summarizeBotData, trashBotData } from "../bot-cleanup";
import { ensureBotHome } from "../bot-home";
import type { BotsHost } from "../host";
import type { GivenLedger } from "../given-ledger";
import { systemPrompt } from "../prompt";
import type { RoutineScheduler } from "../scheduler";
import type { Attach } from "./types";

export interface CoreRegistrationDeps {
  host: BotsHost;
  scheduler: RoutineScheduler;
  library: () => Promise<Library>;
  attach: Attach;
  /** 缺省时不提供上下文更新（测试或旧的装配）。 */
  given?: GivenLedger;
}

/** 插件连接、Bot home 与系统提示词：启动任何功能前都要能用的三个入口；另有删除 Bot 时的本机数据说明与清理。 */
export function registerCore(
  server: PluginServerContext,
  { host, scheduler, library, attach, given }: CoreRegistrationDeps,
): void {
  server.handle(helloRpc, (_input, context) => {
    attach(context);
    return { scheduler: scheduler.running };
  });
  server.handle(ensureBotHomeRpc, (input, context) => {
    attach(context);
    return ensureBotHome(input);
  });
  server.handle(botDataSummaryRpc, ({ botId }, context) => {
    attach(context);
    return summarizeBotData(botId, context.paseo);
  });
  server.handle(botDataCleanupRpc, ({ botId }, context) => {
    attach(context);
    return trashBotData(botId, {
      stillExists: async (id) => {
        const values = await host.values();
        // 设置未就绪或读取失败时保守视为 Bot 仍存在，宁可拒绝清理也不误删本机数据。
        if (!values) return true;
        return values.bots.some((bot) => bot.id === id);
      },
      paseo: context.paseo,
    });
  });
  server.handle(chatContextNoteRpc, async ({ agentId, defer }, context) => {
    attach(context);
    if (!given) return { note: null };
    const botId = await host.botIdOf(agentId);
    const bot = botId ? await host.bot(botId) : null;
    if (!bot) return { note: null };
    if (defer) return await given.peek(agentId, bot);
    // 兼容不传 defer 的旧客户端：沿用立即推进账本的语义。
    return { note: await given.take(agentId, bot) };
  });
  server.handle(chatContextNoteAckRpc, async ({ agentId, token }, context) => {
    attach(context);
    return { acked: given ? await given.ack(agentId, token) : false };
  });
  server.handle(systemPromptRpc, async (input, context) => {
    attach(context);
    return systemPrompt(
      input,
      await library(),
      context.paseo,
      await host.values(),
      (bot) => host.remoteServices?.prompt(bot) ?? Promise.resolve(null),
    );
  });
}
