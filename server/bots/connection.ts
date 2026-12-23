import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isBotLocal } from "../../shared/bots/bot";
import { decide } from "../../shared/bots/routines";
import { RoutineRecordSchema, type RoutineRecord } from "../../shared/bots/rpc";
import { pluginDataPath } from "./bot-home";
import type { BotsHost } from "./host";

const CHECK_INTERVAL_MS = 60_000;

/**
 * 宿主 API 在任意 Toolkit RPC 或生命周期 Hook 首次抵达时通过 `index.server.ts` 共享注入，
 * 不再拉入 `@getpaseo/client` 建立冗余 WebSocket，也不在启动期探测 `paseo daemon status`。
 * 若在完全无头状态下确有本地启用例程到点且尚未附着宿主 API，仅记录明确的 `bootstrapError`
 * 提示等待宿主 API 附着（避免额外拉起无标签普通 Agent 造成重复执行），待 `host.attach()` 后自动清除。
 */
export function connectSchedulerHost(host: BotsHost): () => Promise<void> {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let checking: Promise<void> | null = null;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const detach = host.onAttach(() => {
    if (host.hasPluginApi) clearTimer();
  });

  const readLastRunMap = async (): Promise<Record<string, string | null>> => {
    try {
      const raw = JSON.parse(await readFile(join(pluginDataPath(), "routines.json"), "utf8"));
      if (!raw || typeof raw !== "object") return {};
      const out: Record<string, string | null> = {};
      for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
        const parsed = RoutineRecordSchema.safeParse(entry);
        if (parsed.success) {
          out[id] = (parsed.data as RoutineRecord).lastRunAt ?? null;
        } else if (entry && typeof entry === "object" && "lastRunAt" in entry) {
          const lastRunAt = (entry as { lastRunAt?: unknown }).lastRunAt;
          out[id] = typeof lastRunAt === "string" ? lastRunAt : null;
        }
      }
      return out;
    } catch {
      return {};
    }
  };

  const checkDueRoutines = async () => {
    if (stopped || host.hasPluginApi) return;
    try {
      const values = await host.values();
      if (!values || stopped || host.hasPluginApi) return;
      const localBots = values.bots.filter(
        (bot) => isBotLocal(bot) && bot.routines.some((routine) => routine.enabled),
      );
      if (localBots.length === 0) return;

      const lastRuns = await readLastRunMap();
      const now = new Date();

      for (const bot of localBots) {
        if (stopped || host.hasPluginApi) return;
        for (const routine of bot.routines) {
          if (!routine.enabled) continue;
          const decision = decide(routine, lastRuns[routine.id] ?? null, now);
          if (decision.action !== "run") continue;
          host.bootstrapError =
            "Unattended scheduler is waiting for the Paseo host API. Open Paseo or trigger any agent/plugin activity to attach.";
          return;
        }
      }
    } catch (error) {
      if (stopped || host.hasPluginApi) return;
      host.bootstrapError = `Unattended scheduler check failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (!stopped && !host.hasPluginApi) {
        timer = setTimeout(schedule, CHECK_INTERVAL_MS);
        timer.unref?.();
      }
    }
  };

  const schedule = () => {
    checking = checkDueRoutines();
  };

  if (!host.hasPluginApi) {
    timer = setTimeout(schedule, CHECK_INTERVAL_MS);
    timer.unref?.();
  }

  return async () => {
    stopped = true;
    detach();
    clearTimer();
    await checking;
  };
}
