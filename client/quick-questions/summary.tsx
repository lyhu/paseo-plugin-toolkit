import { tr } from "../platform/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import {
  cancelSummary,
  historyLimitSchema,
  isWorking,
  saveSummarySettings,
  startSummary,
  summaryPromptSchema,
  type Job,
  type Question,
  type Workspace,
} from "../../shared/quick-questions/contracts";
import { readModels } from "../../shared/models/contracts";
import { ModelConfiguration } from "../models/settings";
import { Button, Chip, Field, Label, useColors } from "../ui/primitives";
import { Candidates } from "./candidates";
import { Banner, EmptyState, Hint, Section } from "./parts";
import { PromptSettings, isDefaultPrompt } from "./prompt-settings";
import { summaryKey } from "./queries";
import { JobDetails, RunningJob } from "./summary-progress";

interface SummaryProps extends PluginWorkspacePanelProps {
  data: Workspace;
  /** 编辑器当前持有的版本号，保存配置时用于并发校验。 */
  revision: number;
  /** 其他设备已更新且尚未载入最新版本时，禁止写入配置。 */
  locked: boolean;
  job: UseQueryResult<Job | null>;
  existingKeys: ReadonlySet<string>;
  onAdd(questions: Question[]): { added: number; skipped: number };
  onSettingsSaved(settings: Workspace): void;
  onGoLibrary(): void;
}

/** 已保存值变化时同步草稿；用户已改动的草稿保持不变。 */
function useSyncedDraft(saved: string) {
  const [draft, setDraft] = useState(saved);
  const previous = useRef(saved);
  useEffect(() => {
    if (previous.current === saved) return;
    const before = previous.current;
    previous.current = saved;
    setDraft((current) => (current === before ? saved : current));
  }, [saved]);
  return [draft, setDraft] as const;
}

/** 智能总结标签页：配置表单、进行中进度与候选审核三种视图。 */
export function Summary({
  workspaceId,
  host,
  navigation,
  data,
  revision,
  locked,
  job,
  existingKeys,
  onAdd,
  onSettingsSaved,
  onGoLibrary,
}: SummaryProps) {
  const [view, setView] = useState<"config" | "result">("result");
  const [modelOpen, setModelOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [limitText, setLimitText] = useSyncedDraft(String(data.historyLimit));
  const [prompt, setPrompt] = useSyncedDraft(data.summaryPrompt);
  const cache = useQueryClient();
  const readModel = useRpc(readModels);
  const models = useQuery({
    queryKey: ["toolkit", "models", host.id, workspaceId],
    queryFn: () => readModel({ workspaceId }),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const saveSettings = useRpc(saveSummarySettings);
  const start = useRpc(startSummary);
  const cancel = useRpc(cancelSummary);

  const limit = Number(limitText);
  const validLimit = historyLimitSchema.safeParse(limit).success;
  const validPrompt = summaryPromptSchema.safeParse(prompt).success;
  const configDirty =
    limitText.trim() !== String(data.historyLimit) || prompt.trim() !== data.summaryPrompt.trim();
  const modelConfigured = Boolean(data.model.baseUrl && data.model.model);

  const configMutation = useMutation({
    mutationFn: () =>
      saveSettings({
        workspaceId,
        revision,
        historyLimit: limit,
        summaryPrompt: prompt.trim(),
      }),
    onSuccess: onSettingsSaved,
  });
  const startMutation = useMutation({
    mutationFn: async () => {
      if (configDirty) await configMutation.mutateAsync();
      return start({ workspaceId });
    },
    onSuccess: (next) => {
      cache.setQueryData(summaryKey(host.id, workspaceId), next);
      setView("result");
    },
  });
  const cancelMutation = useMutation({
    mutationFn: () => cancel({ workspaceId }),
    onSuccess: () => {
      void job.refetch();
    },
  });

  const working = isWorking(job.data);
  const busy = configMutation.isPending || startMutation.isPending;
  const promptLabel = isDefaultPrompt(prompt) ? tr("默认提示词") : tr("自定义提示词");
  const configSummary = tr("样本 {0} 条 · {1} · {2}", {
    "0": data.historyLimit,
    "1": data.model.model || tr("未配置模型"),
    "2": promptLabel,
  });

  let startLabel = tr("开始总结");
  if (job.data?.phase === "error" || startMutation.isError) startLabel = tr("重试总结");
  else if (job.data?.phase === "canceled") startLabel = tr("重新开始");
  else if (job.data?.phase === "done")
    startLabel = job.data.failed.length ? tr("重试总结（含失败对话）") : tr("重新总结");

  const jobError = job.isError && (
    <Banner
      tone="danger"
      action={
        <Button
          onPress={() => {
            void job.refetch();
          }}
        >
          {tr("重试读取进度")}
        </Button>
      }
    >
      {tr("任务状态读取失败：")}
      {tr(job.error.message)}
    </Banner>
  );

  if (working && job.data)
    return (
      <View style={{ gap: 14 }}>
        {jobError}
        <RunningJob
          job={job.data}
          canceling={cancelMutation.isPending}
          cancelError={cancelMutation.error?.message ?? null}
          onCancel={() => cancelMutation.mutate()}
          configSummary={configSummary}
        />
      </View>
    );

  if (view === "result" && job.data?.phase === "done")
    return (
      <View style={{ gap: 14 }}>
        {jobError}
        <Candidates
          key={job.data.id}
          workspaceId={workspaceId}
          hostId={host.id}
          job={job.data}
          existingKeys={existingKeys}
          onAdd={onAdd}
          onGoLibrary={onGoLibrary}
          onResummarize={() => setView("config")}
          openSource={
            navigation
              ? (agentId) => navigation.openAgent({ agentId, serverId: host.id })
              : undefined
          }
        />
      </View>
    );

  const modelEditor = modelOpen && (
    <View style={{ gap: 10 }}>
      <ModelConfiguration
        hostId={host.id}
        workspaceId={workspaceId}
        onClose={() => setModelOpen(false)}
      />
    </View>
  );

  return (
    <View style={{ gap: 14 }}>
      <Label muted>
        {tr(
          "从当前工作区（含归档）最近的用户提问中提炼高频问题，审核后加入话术库。已保存的话术不受影响。",
        )}
      </Label>
      {jobError}
      {!modelConfigured ? (
        <>
          {!modelOpen && (
            <EmptyState
              icon="Puzzle"
              title={tr("需要先配置模型")}
              description={tr("智能总结需要调用模型服务；手动维护话术不受影响。")}
              action={
                <Button primary onPress={() => setModelOpen(true)}>
                  {tr("配置模型")}
                </Button>
              }
            />
          )}
          {modelOpen && <Section>{modelEditor}</Section>}
        </>
      ) : (
        <Section gap={16}>
          <ConfigRow label={tr("样本范围")}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Label>{tr("最近")}</Label>
              <View style={{ width: 84 }}>
                <Field
                  value={limitText}
                  onChangeText={(value) => {
                    setLimitText(value);
                    configMutation.reset();
                  }}
                  placeholder={tr("历史条数")}
                  disabled={busy}
                  error={!validLimit}
                />
              </View>
              <Label>{tr("条用户提问")}</Label>
              <Hint>{tr("· 最多提炼 20 条候选")}</Hint>
            </View>
            {!validLimit && <Hint tone="danger">{tr("历史条数必须为 1–1000 的整数。")}</Hint>}
          </ConfigRow>
          <ConfigRow label={tr("总结模型")}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Label>{data.model.model}</Label>
              {models.data && (
                <Chip>{models.data.source === "host" ? tr("主机默认") : tr("工作区独立配置")}</Chip>
              )}
              <View style={{ flex: 1 }} />
              <Button compact ghost onPress={() => setModelOpen(!modelOpen)}>
                {modelOpen ? tr("收起 ▴") : tr("更改 ›")}
              </Button>
            </View>
            {modelEditor}
          </ConfigRow>
          <ConfigRow label={tr("总结提示词")} top>
            <PromptSettings
              value={prompt}
              savedValue={data.summaryPrompt}
              open={promptOpen}
              disabled={busy}
              onToggle={() => setPromptOpen(!promptOpen)}
              onChange={(value) => {
                setPrompt(value);
                configMutation.reset();
              }}
            />
          </ConfigRow>
          <Footer>
            <View style={{ flex: 1, minWidth: 220, flexDirection: "row", gap: 6 }}>
              <Privacy />
            </View>
            <Button
              disabled={busy || locked || !configDirty || !validLimit || !validPrompt}
              onPress={() => configMutation.mutate()}
            >
              {configMutation.isPending && !startMutation.isPending
                ? tr("正在保存…")
                : tr("保存配置")}
            </Button>
            <Button
              primary
              disabled={
                busy || job.isPending || !validLimit || !validPrompt || (configDirty && locked)
              }
              onPress={() => {
                cancelMutation.reset();
                startMutation.mutate();
              }}
            >
              {startMutation.isPending ? tr("正在启动…") : `✦ ${startLabel}`}
            </Button>
          </Footer>
          {configMutation.isSuccess && !configDirty && (
            <Hint tone="success">{tr("总结配置已保存。")}</Hint>
          )}
          {configDirty && locked && (
            <Hint tone="warning">{tr("请先载入最新版本，再保存总结配置。")}</Hint>
          )}
          {configMutation.isError && <Label error>{tr(configMutation.error.message)}</Label>}
          {startMutation.isError && !configMutation.isError && (
            <Label error>{tr(startMutation.error.message)}</Label>
          )}
        </Section>
      )}
      {job.data && <LastJob job={job.data} onShowCandidates={() => setView("result")} />}
    </View>
  );
}

function ConfigRow({
  label,
  children,
  top = false,
}: {
  label: string;
  children: ReactNode;
  top?: boolean;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: top ? "flex-start" : "center",
        gap: 16,
      }}
    >
      <View style={{ width: 96, paddingTop: top ? 6 : 0 }}>
        <Label muted>{label}</Label>
      </View>
      <View style={{ flex: 1, minWidth: 240, gap: 8 }}>{children}</View>
    </View>
  );
}

function Footer({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        paddingTop: 14,
        borderTopWidth: 1,
        borderColor: colors.border,
      }}
    >
      {children}
    </View>
  );
}

function Privacy() {
  const colors = useColors();
  return (
    <>
      <View style={{ paddingTop: 3 }}>
        <Icon name="Lock" size={12} color={colors.foregroundMuted} />
      </View>
      <View style={{ flex: 1 }}>
        <Hint>
          {tr(
            "用户提问和必要的相邻助手文本会发送到所选模型，明显的密钥会先隐藏；频次为分批归并后的估算值。",
          )}
        </Hint>
      </View>
    </>
  );
}

/** 配置视图下方的上次总结结果。 */
function LastJob({ job, onShowCandidates }: { job: Job; onShowCandidates(): void }) {
  if (job.phase === "done")
    return (
      <Section gap={10}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 200, gap: 2 }}>
            <Label>{tr("上次总结")}</Label>
            <Hint>
              {tr("读取 {0} 个对话 · {1} 条提问 · 生成 {2} 条候选", {
                "0": job.read,
                "1": job.messageCount,
                "2": job.candidates.length,
              })}
            </Hint>
          </View>
          <Button onPress={onShowCandidates}>{tr("查看候选")}</Button>
        </View>
      </Section>
    );
  return (
    <Section gap={10}>
      <Label error={job.phase === "error"}>
        {job.phase === "error" ? tr("上次总结失败") : tr("上次总结已取消")}
      </Label>
      <Hint tone={job.phase === "error" ? "danger" : undefined}>{tr(job.activity)}</Hint>
      <JobDetails job={job} />
      {job.phase === "error" && (
        <Hint>{tr("点击「重试总结」将重新读取历史并生成候选，已保存的话术不受影响。")}</Hint>
      )}
    </Section>
  );
}
