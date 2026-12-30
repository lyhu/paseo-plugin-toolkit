import { linkLabel, type LinkDefaults, type ProjectLink } from "../../../shared/bots/projects";
import { RemoteError } from "./hosts";

/**
 * Settings the user chose for a link that a bot (other than a fleet admin) may not loosen or replace:
 * it can lower the agent limit and fill in an empty provider or model, not raise or overwrite them.
 */
export function guardDefaults(
  current: ProjectLink,
  change: { maxConcurrentAgents?: number; defaults?: Partial<LinkDefaults> },
): void {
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
