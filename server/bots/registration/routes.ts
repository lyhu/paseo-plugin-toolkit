import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Library } from "../../../shared/bots/bot";
import {
  botChatArchiveStatsRpc,
  botChatRecordRpc,
  botChatRecordsRpc,
  botChatTranscriptsPurgeRpc,
} from "../../../shared/bots/rpc/chat-records";
import { fleetApplyRpc, fleetPlanRpc } from "../../../shared/bots/rpc/fleet";
import {
  skillDeleteRpc,
  skillImportRpc,
  skillReadRpc,
  skillWriteRpc,
} from "../../../shared/bots/rpc/library";
import { botDiagnosticsRpc, pendingListRpc } from "../../../shared/bots/rpc/pending";
import {
  proposalAcceptRpc,
  proposalDismissRpc,
  proposalGetRpc,
  proposalPrepareRpc,
} from "../../../shared/bots/rpc/proposals";
import {
  routineCancelRunRpc,
  routineRunNowRpc,
  routineStatusRpc,
  routineWebhookRpc,
} from "../../../shared/bots/rpc/routines";
import {
  exportBotRpc,
  exportTeamRpc,
  importBotRpc,
  importTeamRpc,
  uploadRpc,
} from "../../../shared/bots/rpc/share";
import { applyFleetRequest, planFleetRequest } from "../fleet/service";
import type { BotChatArchive } from "../chat-archive/service";
import type { BotsHost } from "../host";
import { deleteSkill, importSkills, readSkill, writeSkill } from "../library";
import { diagnoseBots, listPendingWork } from "../pending";
import { acceptProposal, dismissProposal, getProposal, prepareProposal } from "../proposals";
import type { RoutineScheduler } from "../scheduler";
import { exportBot, exportTeam, importBot, importTeam } from "../share";
import { saveUpload } from "../uploads";
import type { Attach } from "./types";

export interface SimpleRoutesDeps {
  host: BotsHost;
  scheduler: RoutineScheduler;
  library: () => Promise<Library>;
  attach: Attach;
  chatArchive: BotChatArchive;
}

/**
 * 合并原 fleet/inbox/library/share/proposals/routines/turns 七个极薄纯转发注册模块，
 * 减少无状态胶水跳转，同时保持每条 RPC 只注册一次（生命周期钩子统一归口至 lifecycle.ts）。
 */
export function registerSimpleRoutes(
  server: PluginServerContext,
  { host, scheduler, library, attach, chatArchive }: SimpleRoutesDeps,
): void {
  // 会话存档：先与 Paseo 对账（最多等待片刻，未完成则在后台继续），再返回账本。
  server.handle(botChatRecordsRpc, ({ botId }, context) => {
    attach(context);
    // 对账可能在处理函数返回后继续跑，必须用 host 的长期连接而不是调用方作用域的 context.paseo。
    return chatArchive.records(host.paseo ?? context.paseo, botId);
  });
  server.handle(botChatRecordRpc, ({ botId, chatId, messages }) =>
    chatArchive.get(botId, chatId, messages === true),
  );
  server.handle(botChatArchiveStatsRpc, () => chatArchive.stats());
  server.handle(botChatTranscriptsPurgeRpc, async () => ({
    removed: await chatArchive.purgeTranscripts(),
  }));

  // 共享 skill library
  server.handle(skillImportRpc, importSkills);
  server.handle(skillReadRpc, readSkill);
  server.handle(skillWriteRpc, writeSkill);
  server.handle(skillDeleteRpc, deleteSkill);

  // 跨 Bot 待处理列表
  server.handle(pendingListRpc, ({ botId, includeWork }, context) => {
    attach(context);
    return listPendingWork(host, botId, includeWork);
  });

  server.handle(botDiagnosticsRpc, (_input, context) => {
    attach(context);
    return diagnoseBots(host, scheduler.running);
  });

  // 提案查询与决策
  server.handle(proposalGetRpc, async ({ id }) => ({ proposal: await getProposal(id) }));
  server.handle(proposalPrepareRpc, ({ id, receiptIds }) => prepareProposal(id, receiptIds));
  server.handle(proposalAcceptRpc, ({ id }, context) => {
    attach(context);
    return acceptProposal(id, host);
  });
  server.handle(proposalDismissRpc, async ({ id }, context) => {
    attach(context);
    return { proposal: await dismissProposal(id, host) };
  });

  // 例程状态、手动运行、取消与 webhook
  server.handle(routineStatusRpc, (_input, context) => {
    attach(context);
    return scheduler.status();
  });
  server.handle(routineRunNowRpc, ({ botId, routineId }, context) => {
    attach(context);
    return scheduler.runNow(botId, routineId);
  });
  server.handle(routineCancelRunRpc, ({ botId, routineId, runId }, context) => {
    attach(context);
    return scheduler.cancelRun(botId, routineId, runId);
  });
  server.handle(routineWebhookRpc, ({ routineId, rotate }) =>
    scheduler.webhookUrl(routineId, rotate),
  );

  // Fleet manifest 规划与应用
  server.handle(fleetPlanRpc, ({ manifest, endpoints }) =>
    planFleetRequest({ manifest, endpoints }),
  );
  server.handle(fleetApplyRpc, ({ manifest, endpoints }) =>
    applyFleetRequest({ manifest, endpoints }),
  );

  // Bot/Team 导出导入与附件上传
  server.handle(exportBotRpc, async (input) => exportBot(input, await library()));
  server.handle(importBotRpc, importBot);
  server.handle(exportTeamRpc, async (input) => exportTeam(input, await library()));
  server.handle(importTeamRpc, importTeam);
  server.handle(uploadRpc, saveUpload);
}
