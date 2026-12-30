import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import {
  botChatArchiveStatsRpc,
  botChatTranscriptsPurgeRpc,
} from "../../../shared/bots/rpc/chat-records";
import type { ChatArchiveStats } from "../../../shared/bots/chat-records";
import { tr } from "../../platform/i18n";

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function chatArchiveSummary(stats: ChatArchiveStats): string {
  return tr("{0} 个会话 · 已脱离 {1} · 仅本地 {2} · {3}", {
    "0": stats.chats,
    "1": stats.detached,
    "2": stats.gone,
    "3": size(stats.bytes),
  });
}

/**
 * 会话存档设置：正文副本开关、占用统计与清除入口。
 * 归属账本始终保存（只含元数据），关闭开关只停止保存消息正文。
 */
export function ChatArchiveSettings({
  enabled,
  disabled,
  onToggle,
}: {
  enabled: boolean;
  disabled: boolean;
  onToggle(next: boolean): void;
}) {
  const readStats = useRpc(botChatArchiveStatsRpc);
  const purge = useRpc(botChatTranscriptsPurgeRpc);
  const stats = useQuery({
    queryKey: ["toolkit", "bots", "chat-archive-stats"],
    queryFn: () => readStats({}),
    staleTime: 10_000,
  });
  const [purgeState, setPurgeState] = useState<
    { kind: "idle" } | { kind: "busy" } | { kind: "done"; removed: number } | { kind: "failed" }
  >({ kind: "idle" });
  const clear = async () => {
    if (purgeState.kind === "busy") return;
    setPurgeState({ kind: "busy" });
    try {
      const { removed } = await purge({});
      setPurgeState({ kind: "done", removed });
      void stats.refetch();
    } catch {
      setPurgeState({ kind: "failed" });
    }
  };
  return (
    <SettingsCard>
      <SettingsSwitch
        testID="switch-bot-chat-transcripts"
        label={tr("保存会话正文副本")}
        hint={tr(
          "在 Host 本地保存机器人会话的用户与助手消息；项目被移除且 Paseo 也无法提供时可只读查看。会话归属账本始终保存。",
        )}
        value={enabled}
        disabled={disabled}
        onValueChange={onToggle}
      />
      <SettingsAction
        testID="purge-bot-chat-transcripts"
        label={tr("会话存档")}
        hint={
          purgeState.kind === "busy"
            ? tr("正在处理…")
            : purgeState.kind === "done"
              ? tr("已清除 {0} 份正文副本", { "0": purgeState.removed })
              : purgeState.kind === "failed"
                ? tr("清除失败")
                : stats.data
                  ? chatArchiveSummary(stats.data)
                  : stats.isError
                    ? tr("读取失败")
                    : tr("正在读取…")
        }
        actionLabel={tr("清除正文副本")}
        disabled={purgeState.kind === "busy"}
        onPress={() => void clear()}
      />
    </SettingsCard>
  );
}
