import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Library } from "../../../shared/bots/bot";
import {
  exportBotRpc,
  exportTeamRpc,
  fleetApplyRpc,
  fleetPlanRpc,
  importBotRpc,
  importTeamRpc,
  pendingListRpc,
  proposalAcceptRpc,
  proposalDismissRpc,
  proposalGetRpc,
  proposalPrepareRpc,
  routineCancelRunRpc,
  routineRunNowRpc,
  routineStatusRpc,
  routineWebhookRpc,
  skillDeleteRpc,
  skillImportRpc,
  skillReadRpc,
  skillWriteRpc,
  uploadRpc,
} from "../../../shared/bots/rpc";
import { turnEnded, turnStarted } from "../activity";
import { applyFleetRequest, planFleetRequest } from "../fleet/service";
import type { BotsHost } from "../host";
import type { MemoryJournal } from "../journal";
import { deleteSkill, importSkills, readSkill, writeSkill } from "../library";
import { listPendingWork } from "../pending";
import { acceptProposal, dismissProposal, getProposal, prepareProposal } from "../proposals";
import type { RoutineScheduler } from "../scheduler";
import { exportBot, exportTeam, importBot, importTeam } from "../share";
import { saveUpload } from "../uploads";
import type { Attach } from "./types";

export interface SimpleRoutesDeps {
  host: BotsHost;
  journal: MemoryJournal;
  scheduler: RoutineScheduler;
  library: () => Promise<Library>;
  attach: Attach;
  registerHooks?: boolean;
}

/**
 * 合并原 fleet/inbox/library/share/proposals/routines/turns 七个极薄纯转发注册模块，
 * 减少无状态胶水跳转，同时保持每条 RPC/Hook 只注册一次。
 */
export function registerSimpleRoutes(
  server: PluginServerContext,
  { host, journal, scheduler, library, attach, registerHooks = true }: SimpleRoutesDeps,
): void {
  // 共享 skill library
  server.handle(skillImportRpc, importSkills);
  server.handle(skillReadRpc, readSkill);
  server.handle(skillWriteRpc, writeSkill);
  server.handle(skillDeleteRpc, deleteSkill);

  // 跨 Bot 待处理列表
  server.handle(pendingListRpc, ({ botId }, context) => {
    attach(context);
    return listPendingWork(host, botId);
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

  if (!registerHooks) return;
  // 每轮开始/结束记录与 routine 完成判定
  server.addHook("agent.turn.before", async (event, context) => {
    host.attach(context.paseo);
    await turnStarted(host, journal, event).catch((error: unknown) =>
      console.error("paseo-bots: couldn't check memory before a turn", error),
    );
  });
  server.addHook("agent.turn.after", async (event, context) => {
    host.attach(context.paseo);
    await turnEnded(host, journal, scheduler, event).catch((error: unknown) =>
      console.error("paseo-bots: couldn't record a turn", error),
    );
  });
}
