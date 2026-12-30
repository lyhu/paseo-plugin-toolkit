import { useMemo } from "react";
import { useTerminals, type TerminalRef } from "@getpaseo/plugin/client";
import type { PluginTerminalSnapshot } from "@getpaseo/plugin";
import { workspaceKey } from "../ui/sidebar/agent-state";

/** 终端按创建时间升序排列，缺失时间的旧终端排在最后，同时间按 ID 稳定排序。 */
export function compareTerminals(a: PluginTerminalSnapshot, b: PluginTerminalSnapshot): number {
  if (a.createdAt !== b.createdAt) {
    if (!a.createdAt) return 1;
    if (!b.createdAt) return -1;
    return a.createdAt < b.createdAt ? -1 : 1;
  }
  return a.ref.id.localeCompare(b.ref.id);
}

/**
 * 与 Paseo 工作区标签栏一致：独立终端都会以标签页打开，脚本终端只在运行脚本时按需打开，
 * 因此侧栏只列出非脚本终端。
 */
const terminalQuery = {
  where: (terminal: PluginTerminalSnapshot) => !terminal.isScript,
  orderBy: compareTerminals,
  groupBy: (terminal: PluginTerminalSnapshot) =>
    workspaceKey(terminal.hostId, terminal.workspace.id),
};

/** 按工作区（`workspaceKey`）分组的实时终端引用，用于在导航树中与 Agent 会话并列展示。 */
export function useWorkspaceTerminals(): ReadonlyMap<string, readonly TerminalRef[]> {
  const groups = useTerminals(terminalQuery);
  return useMemo(
    () => new Map((groups ?? []).map((group) => [group.key, group.items] as const)),
    [groups],
  );
}
