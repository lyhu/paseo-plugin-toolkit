import { linkLabel, type LinkDefaults, type ProjectLink } from "../../../shared/bots/projects";
import { RemoteError } from "./hosts";

/**
 * 守卫用户为项目链接设置的受保护默认参数与环境标签（仅用户或 Fleet Admin 可放宽或改写）：
 * 普通 Bot 仅可下调并发上限、在 provider/model 为空时补全默认值，不得上调上限、覆盖已有模型或改写 env 标签。
 */
export function guardDefaults(
  current: ProjectLink,
  change: { maxConcurrentAgents?: number; defaults?: Partial<LinkDefaults>; env?: string },
): void {
  if (change.env !== undefined) {
    const nextEnv = change.env.trim();
    const currentEnv = current.env.trim();
    if (nextEnv !== currentEnv) {
      throw new RemoteError(
        "NOT_ALLOWED",
        `Only the user (in the bot's Projects settings) or a fleet admin can change the env label of ${linkLabel(current)}.`,
      );
    }
  }
  if (
    change.maxConcurrentAgents !== undefined &&
    change.maxConcurrentAgents > current.maxConcurrentAgents
  ) {
    throw new RemoteError(
      "NOT_ALLOWED",
      `Only the user (in the bot's Projects settings) or a fleet admin can raise the agent limit of ${linkLabel(current)} above ${current.maxConcurrentAgents}. You can lower it.`,
    );
  }
  for (const key of ["provider", "model"] as const) {
    const wanted = change.defaults?.[key];
    if (wanted === undefined) continue;
    const previous = current.defaults[key];
    if (previous && (wanted || null) !== previous) {
      throw new RemoteError(
        "NOT_ALLOWED",
        `${linkLabel(current)} is set to ${key} ${previous}. Only the user (in the bot's Projects settings) or a fleet admin can change that; for a single task, pass ${key} to delegate_task.`,
      );
    }
  }
}
