import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  predictionStatsSchema,
  readComposerPredictionStats,
  resetComposerPredictionStats,
} from "../../../shared/composer-prediction/contracts";
import { tr } from "../../platform/i18n";
import { NoteRow } from "../components";

const percent = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

/**
 * 输入框预测的本机效果统计：显示、接受、忽略次数，模型给出 / 不给出预测的次数，
 * 以及接受后实际发送的内容与预测的差异。只有计数，不含会话文本。
 */
export function PredictionStatsNote({
  hostId,
  theme,
}: {
  hostId: string;
  theme: PluginSurfaceProps["theme"];
}) {
  const read = useRpc(readComposerPredictionStats);
  const reset = useRpc(resetComposerPredictionStats);
  const query = useQuery({
    queryKey: ["toolkit", "composer-prediction", "stats", hostId],
    queryFn: () => read({}),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const parsed = predictionStatsSchema.safeParse(query.data);
  if (!parsed.success) return null;
  const stats = parsed.data;
  const usage = tr(
    "预测效果（自 {0} 起，仅本机计数）：显示 {1} 次，接受 {2} 次（{3}），Esc 忽略 {4} 次，直接输入 {5} 次",
    {
      "0": stats.since.slice(0, 10),
      "1": stats.shown,
      "2": stats.accepted,
      "3": percent(stats.accepted, stats.shown),
      "4": stats.dismissed,
      "5": stats.typed,
    },
  );
  const quality = tr(
    "模型给出预测 {0} 次、主动不预测 {1} 次、失败 {2} 次；接受后原样发送 {3} 次、修改后发送 {4} 次、改写 {5} 次",
    {
      "0": stats.generated,
      "1": stats.abstained,
      "2": stats.failed,
      "3": stats.sentUnchanged,
      "4": stats.sentEdited,
      "5": stats.sentReplaced,
    },
  );
  return (
    <>
      <NoteRow
        icon="Activity"
        text={usage}
        actionLabel={tr("重置统计")}
        onPress={() => {
          void reset({})
            .then(() => query.refetch?.())
            .catch(() => {});
        }}
        theme={theme}
      />
      <NoteRow icon="Info" text={quality} theme={theme} />
    </>
  );
}
