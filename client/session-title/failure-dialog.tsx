import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/react-native";
import {
  ActivityIndicator,
  Modal as NativeModal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { readTitleFailure, type TitleJob } from "../../shared/session-title/contracts";
import { tr } from "../platform/i18n";
import { Button, ThemeProvider } from "../ui/primitives";
import { sessionActionError } from "./sessions";

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
});

const sourceLabels: Record<TitleJob["source"], string> = {
  automatic: "轮次触发",
  command: "手动命名",
  archive: "总结归档",
};

const stageLabels: Record<string, string> = {
  automatic: "自动命名",
  start: "启动任务",
  archive: "等待归档",
  reading: "读取会话历史",
  summarizing: "模型总结",
  applying: "写回标题",
  storage: "保存状态",
  startup: "插件启动",
  recover: "恢复任务",
};

/** 「命名失败详情」弹窗展示的数据；本地失败（命名请求未发出）没有根因链。 */
interface FailureView {
  at: string | null;
  source: string | null;
  stage: string | null;
  reason: string | null;
  message: string | null;
  causes: { name: string; message: string }[];
  advice: string;
  durationMs: number | null;
  model: string | null;
  endpoint: string | null;
  plugin: string | null;
  platform: string | null;
  logFile: string | null;
  rotated: boolean;
  diagnostic: string;
}

function formatTime(at: string | null) {
  if (!at) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return at;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatDuration(ms: number | null) {
  if (ms === null) return null;
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/**
 * 会话列表失败行的错误图标打开的命名失败详情弹窗：展示原因代码、根因链、处理建议与诊断上下文，
 * 支持复制脱敏诊断信息与重试。jobId 为空时只展示本地错误（命名请求本身失败）。
 */
export function FailureDialog({
  theme,
  hostId,
  agentId,
  jobId,
  localMessage,
  title,
  canRetry,
  onRetry,
  onClose,
}: {
  theme: PluginWorkspacePanelProps["theme"];
  hostId: string;
  agentId: string;
  jobId: string | null;
  localMessage: string | null;
  title: string;
  canRetry: boolean;
  onRetry(): void;
  onClose(): void;
}) {
  const colors = theme.colors;
  const window = useWindowDimensions();
  const read = useRpc(readTitleFailure);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const detail = useQuery({
    queryKey: ["toolkit", "session-title-failure", hostId, agentId, jobId],
    queryFn: () => read({ agentId, jobId: jobId! }),
    enabled: Boolean(jobId),
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const view: FailureView | null = jobId
    ? detail.data
      ? {
          at: detail.data.at,
          source: sourceLabels[detail.data.source],
          stage: detail.data.stage,
          reason: detail.data.reason,
          message: detail.data.message,
          causes: detail.data.causes,
          advice: detail.data.advice,
          durationMs: detail.data.durationMs,
          model: detail.data.model,
          endpoint: detail.data.endpoint,
          plugin: detail.data.plugin,
          platform: detail.data.platform,
          logFile: detail.data.logFile,
          rotated: Boolean(detail.data.failureId) && !detail.data.logged,
          diagnostic: detail.data.diagnostic,
        }
      : null
    : {
        at: null,
        source: sourceLabels.command,
        stage: "start",
        reason: null,
        message: localMessage,
        causes: [],
        advice: "命名请求未能送达，请检查与此 Host 的连接后重试。",
        durationMs: null,
        model: null,
        endpoint: null,
        plugin: null,
        platform: null,
        logFile: null,
        rotated: false,
        diagnostic: JSON.stringify({ agentId, stage: "start", message: localMessage }, null, 2),
      };
  const width = Math.min(560, window.width - 24);
  const row = (label: string, value: string | null, mono = false) =>
    value ? (
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Text style={{ width: 64, color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>
          {tr(label)}
        </Text>
        <Text
          selectable
          style={{
            flex: 1,
            color: colors.foreground,
            fontSize: 12,
            lineHeight: 18,
            fontFamily: mono ? MONO_FONT : undefined,
          }}
        >
          {value}
        </Text>
      </View>
    ) : null;
  const time = view ? formatTime(view.at) : null;
  const duration = view ? formatDuration(view.durationMs) : null;
  const origin = view
    ? [
        view.source ? tr(view.source) : null,
        view.stage ? tr("阶段：{0}", { "0": tr(stageLabels[view.stage] ?? view.stage) }) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  return (
    <NativeModal visible transparent animationType="none" onRequestClose={onClose}>
      <ThemeProvider theme={theme}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("关闭命名失败详情")}
            onPress={onClose}
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              right: 0,
              backgroundColor: "rgba(0,0,0,0.35)",
            }}
          />
          <View
            role="dialog"
            accessibilityLabel={tr("命名失败详情：{0}", { "0": title })}
            testID="toolkit-session-title-failure-dialog"
            style={{
              width,
              maxHeight: window.height - 48,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              elevation: 8,
              boxShadow: "0 8px 32px rgba(0,0,0,0.28)",
              overflow: "hidden",
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderBottomWidth: 1,
                borderBottomColor: colors.border,
              }}
            >
              <Icon name="TriangleAlert" size={15} color={colors.statusDanger} />
              <Text style={{ flex: 1, color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
                {tr("命名失败详情")}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tr("关闭")}
                onPress={onClose}
                style={{ padding: 4, borderRadius: 6 }}
              >
                <Icon name="X" size={15} color={colors.foregroundMuted} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
              {jobId && detail.isPending ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    {tr("正在读取失败原因…")}
                  </Text>
                </View>
              ) : null}
              {jobId && detail.isError ? (
                <Text style={{ color: colors.statusDanger, fontSize: 12 }}>
                  {tr(sessionActionError(detail.error.message))}
                </Text>
              ) : null}
              {view ? (
                <>
                  {row(
                    "时间",
                    time
                      ? duration
                        ? tr("{0}（耗时 {1}）", { "0": time, "1": duration })
                        : time
                      : null,
                  )}
                  {row("来源", origin || null)}
                  {row("原因代码", view.reason, true)}
                  {row("说明", view.message ? tr(view.message) : null)}
                  {view.causes.length ? (
                    <View style={{ gap: 4 }}>
                      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                        {tr("根因链")}
                      </Text>
                      <View
                        style={{
                          padding: 8,
                          borderRadius: 6,
                          backgroundColor: colors.surface0,
                          borderWidth: 1,
                          borderColor: colors.border,
                          gap: 2,
                        }}
                      >
                        {view.causes.map((cause, index) => (
                          <Text
                            key={index}
                            selectable
                            style={{
                              color: colors.foreground,
                              fontSize: 11,
                              lineHeight: 16,
                              fontFamily: MONO_FONT,
                              paddingLeft: index * 12,
                            }}
                          >
                            {index ? "└ " : ""}
                            {cause.name}: {cause.message}
                          </Text>
                        ))}
                      </View>
                    </View>
                  ) : null}
                  <View
                    style={{
                      gap: 4,
                      padding: 8,
                      borderRadius: 6,
                      borderLeftWidth: 3,
                      borderLeftColor: colors.accent,
                      backgroundColor: colors.surface0,
                    }}
                  >
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                      {tr("建议")}
                    </Text>
                    <Text style={{ color: colors.foreground, fontSize: 12, lineHeight: 18 }}>
                      {tr(view.advice)}
                    </Text>
                  </View>
                  {row(
                    "模型",
                    [view.model, view.endpoint].filter(Boolean).join(" · ") || null,
                    true,
                  )}
                  {row(
                    "插件版本",
                    [view.plugin, view.platform].filter(Boolean).join(" · ") || null,
                    true,
                  )}
                  {row(
                    "日志",
                    view.logFile
                      ? view.rotated
                        ? tr("{0}（详细日志已轮转）", { "0": view.logFile })
                        : view.logFile
                      : null,
                    true,
                  )}
                </>
              ) : null}
            </ScrollView>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "flex-end",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              {copyError ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={{ color: colors.statusDanger, fontSize: 12, marginRight: "auto" }}
                >
                  {tr("复制失败，请重试。")}
                </Text>
              ) : null}
              <Button
                disabled={!view}
                onPress={() => {
                  if (!view) return;
                  setCopyError(false);
                  void Promise.resolve(copyText(view.diagnostic))
                    .then(() => setCopied(true))
                    .catch(() => {
                      setCopied(false);
                      setCopyError(true);
                    });
                }}
              >
                {tr(copied ? "已复制" : "复制诊断信息")}
              </Button>
              <Button disabled={!canRetry} onPress={onRetry}>
                {tr("重试")}
              </Button>
              <Button primary onPress={onClose}>
                {tr("关闭")}
              </Button>
            </View>
          </View>
        </View>
      </ThemeProvider>
    </NativeModal>
  );
}
