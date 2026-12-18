import type { TitleJob, TitleResult } from "../../shared/session-title/contracts";
import { isSameTitle } from "../../shared/session-title/title";
import type { TitleState } from "./storage";

export function establishedTitle(state: TitleState) {
  return (
    state.establishedTitle ??
    state.jobs.findLast((job) => job.result?.applied)?.result?.analysis.title ??
    (state.result?.applied ? state.result.analysis.title : null)
  );
}

export function preserveArchiveTitle(state: TitleState, title: string | null) {
  return state.protected || !!state.pendingManual || (!!title && establishedTitle(state) !== title);
}

export function titleDecision(state: TitleState, source: TitleJob["source"], result: TitleResult) {
  if (source !== "command" && state.protected) return "summary";
  if (source === "archive" && preserveArchiveTitle(state, result.previousTitle)) return "summary";
  if (source === "automatic" && establishedTitle(state) && !result.analysis.changed)
    return "summary";
  return isSameTitle(result.previousTitle, result.analysis.title) ? "unchanged" : "write";
}
