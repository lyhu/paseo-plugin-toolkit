import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { SettingsAction, SettingsCard, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { botDiagnosticsRpc } from "../../../shared/bots/rpc/pending";
import { botChatArchiveStatsRpc } from "../../../shared/bots/rpc/chat-records";
import { useHosts, useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../../platform/i18n";
import { InlineError, NoteRow, Section } from "../components";
import { featureMeta } from "../features";

export interface BotStats {
  bots: number;
  routines: number;
  teams: number;
}

interface BotsTabProps {
  hostId: string;
  onOpenPending?: () => void;
  theme: PluginSurfaceProps["theme"];
  enabled: boolean;
  onRetry?: () => void;
  saving: boolean;
  error: string | null;
  /** 启用时的机器人概况；`null` 表示读取中。 */
  stats: BotStats | null | "error";
  onToggle: (next: boolean) => void;
  onOpenBots?: () => void;
  /** 新建机器人默认值编辑区（仅启用时渲染）。 */
  defaults?: ReactNode;
}

export function botStatsText(stats: BotStats): string {
  return tr("{0} 个机器人 · {1} 个启用中的例程 · {2} 个团队", {
    "0": stats.bots,
    "1": stats.routines,
    "2": stats.teams,
  });
}

/** 机器人：Host 级总开关、概况与新建默认值。 */
export function BotsTab({
  hostId,
  onOpenPending,
  theme,
  enabled,
  onRetry,
  saving,
  error,
  stats,
  onToggle,
  onOpenBots,
  defaults,
}: BotsTabProps) {
  const meta = featureMeta("bots");
  return (
    <View style={{ gap: 20 }}>
      <Section id="bots" title={tr("机器人")} scope="host" theme={theme}>
        <SettingsCard>
          <SettingsSwitch
            testID="switch-bots"
            label={tr("启用机器人")}
            hint={tr(meta.description)}
            value={enabled}
            disabled={saving}
            onValueChange={onToggle}
          />
          {enabled ? (
            <SettingsAction
              testID="open-bots"
              label={tr("概况")}
              hint={
                stats === "error" ? tr("读取失败") : stats ? botStatsText(stats) : tr("正在读取…")
              }
              actionLabel={tr("打开机器人")}
              disabled={!onOpenBots}
              onPress={() => onOpenBots?.()}
            />
          ) : null}
          {enabled ? (
            <BotDiagnostics key={hostId} hostId={hostId} onOpenPending={onOpenPending} />
          ) : null}
        </SettingsCard>
        <NoteRow
          icon="Info"
          text={
            enabled
              ? tr(
                  "关闭后将隐藏机器人入口并停止例程调度等后台服务；聊天记录与记忆文件保留在 Host。",
                )
              : tr(
                  "机器人默认关闭。开启后在侧栏活动栏显示机器人入口，并在 Host 上启动例程调度等后台服务。",
                )
          }
          theme={theme}
        />
        <InlineError onRetry={onRetry} message={error} theme={theme} />
      </Section>
      {enabled ? defaults : null}
    </View>
  );
}

function BotDiagnostics({ hostId, onOpenPending }: Pick<BotsTabProps, "hostId" | "onOpenPending">) {
  const status = useHosts().find((host) => host.serverId === hostId)?.status;
  if (status && status !== "online")
    return (
      <SettingsAction
        testID="check-bots"
        label={tr("机器人诊断")}
        actionLabel={tr("检查")}
        hint={tr("等待 Host 连接")}
        disabled
        onPress={() => {}}
      />
    );
  return <ConnectedDiagnostics onOpenPending={onOpenPending} />;
}

function ConnectedDiagnostics({ onOpenPending }: Pick<BotsTabProps, "onOpenPending">) {
  const read = useRpc(botDiagnosticsRpc);
  const readArchive = useRpc(botChatArchiveStatsRpc);
  const [result, setResult] = useState<
    | (Awaited<ReturnType<typeof read>> & {
        archive: Awaited<ReturnType<typeof readArchive>> | null;
      })
    | "failed"
    | "checking"
    | null
  >(null);
  const [recovered, setRecovered] = useState(false);
  const data = typeof result === "object" ? result : null;
  const hints: string[] = [];
  if (data) {
    if (!data.scheduler) hints.push(tr("等待例程调度启动"));
    if (data.migration) hints.push(tr("有未迁移的旧目录或文件，请核对 Host 日志"));
    if (data.approvals === null) hints.push(tr("审批状态未知"));
    else if (data.approvals) hints.push(tr("本机有 {0} 项待审批", { "0": data.approvals }));
    if (data.archive?.corrupt)
      hints.push(tr("有 {0} 个会话存档文件损坏，已改名保留", { "0": data.archive.corrupt }));
    if (data.archive?.lastError) hints.push(tr("会话存档同步出错，请核对 Host 日志"));
  }
  const check = async () => {
    if (result === "checking") return;
    setResult("checking");
    try {
      // 存档统计是附加信息：旧版 Host 不支持或读取失败时不影响诊断结果。
      const archiveStats = Promise.resolve()
        .then(() => readArchive({}))
        .then((stats) => stats ?? null)
        .catch(() => null);
      const [next, archive] = await Promise.all([read({}), archiveStats]);
      setRecovered(result === "failed" || hints.length > 0);
      setResult({ ...next, archive });
    } catch {
      setResult("failed");
    }
  };
  return (
    <>
      <SettingsAction
        testID="check-bots"
        label={tr("机器人诊断")}
        actionLabel={tr("检查")}
        hint={
          result === "checking"
            ? tr("正在读取…")
            : result === "failed"
              ? tr("读取失败")
              : !data
                ? tr("状态未知")
                : hints.join(" · ") || (recovered ? tr("已恢复") : tr("未发现待处理问题"))
        }
        disabled={result === "checking"}
        onPress={() => void check()}
      />
      {data?.approvals && onOpenPending ? (
        <SettingsAction
          testID="open-bot-inbox"
          label={tr("待审批")}
          actionLabel={tr("打开待办")}
          hint={tr("回到原聊天核对并处理审批")}
          onPress={onOpenPending}
        />
      ) : null}
    </>
  );
}
