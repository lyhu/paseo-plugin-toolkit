import { tr } from "../platform/i18n";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { Job } from "../../shared/quick-questions/contracts";
import { MONO_FONT, MONO_PROPS } from "../ui/native";
import { Button, Label, tint, useColors } from "../ui/primitives";
import { Banner, Hint, Section } from "./parts";

const STEPS = [
  { phase: "reading", label: "读取历史" },
  { phase: "summarizing", label: "分批总结" },
  { phase: "merging", label: "合并候选" },
] as const;

export function jobProgress(job: Job) {
  return job.total ? Math.min(100, Math.round((job.completed / job.total) * 100)) : 0;
}

/** 总结进行中：步骤条、进度、失败对话与可折叠的执行日志。 */
export function RunningJob({
  job,
  canceling,
  cancelError,
  onCancel,
  configSummary,
}: {
  job: Job;
  canceling: boolean;
  cancelError: string | null;
  onCancel(): void;
  configSummary: string;
}) {
  const colors = useColors();
  const active = STEPS.findIndex((step) => step.phase === job.phase);
  return (
    <View style={{ gap: 14 }}>
      <Section>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Label strong>{tr("正在总结…")}</Label>
          </View>
          <Button disabled={canceling} onPress={onCancel}>
            {canceling ? tr("正在取消…") : tr("取消总结")}
          </Button>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          {STEPS.map((step, index) => {
            const done = index < active;
            const current = index === active;
            const color = done
              ? colors.statusSuccess
              : current
                ? colors.accent
                : colors.foregroundMuted;
            return (
              <View key={step.phase} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                {index > 0 && (
                  <View style={{ width: 28, height: 1, backgroundColor: colors.border }} />
                )}
                <View
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor: done || current ? color : colors.border,
                    backgroundColor: done ? color : current ? tint(color, 0.14) : "transparent",
                  }}
                >
                  {done ? (
                    <Icon name="Check" size={12} color={colors.accentForeground} />
                  ) : (
                    <Text style={{ color, fontSize: 11 }}>{index + 1}</Text>
                  )}
                </View>
                <Text
                  style={{
                    color: current ? colors.foreground : colors.foregroundMuted,
                    fontSize: 13.5,
                  }}
                >
                  {tr(step.label)}
                  {current && job.total ? ` ${job.completed}/${job.total}` : ""}
                </Text>
              </View>
            );
          })}
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: job.total || 1, now: job.completed }}
          style={{ height: 4, borderRadius: 2, backgroundColor: colors.surface2 }}
        >
          <View
            style={{
              height: 4,
              width: `${jobProgress(job)}%`,
              borderRadius: 2,
              backgroundColor: colors.accent,
            }}
          />
        </View>
        <Hint>{tr(job.activity)}</Hint>
        <JobDetails job={job} />
        {cancelError && <Label error>{tr(cancelError)}</Label>}
      </Section>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          gap: 8,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.border,
          opacity: 0.7,
        }}
      >
        <View style={{ flex: 1, minWidth: 200 }}>
          <Hint>{configSummary}</Hint>
        </View>
        <Hint>{tr("配置在总结期间锁定")}</Hint>
      </View>
    </View>
  );
}

/** 统计、失败对话与执行日志；进行中与上次结果共用。 */
export function JobDetails({ job, logOpen = false }: { job: Job; logOpen?: boolean }) {
  const colors = useColors();
  const [open, setOpen] = useState(logOpen);
  return (
    <View style={{ gap: 10 }}>
      <Hint>
        {tr("读取成功 {0} 个对话 · 用户提问 {1} 条 · 失败 {2} 个", {
          "0": job.read,
          "1": job.messageCount,
          "2": job.failed.length,
        })}
      </Hint>
      {job.failed.map((failure) => (
        <Banner key={failure.agentId} tone="warning">
          {tr("未读取：")}
          {failure.title} — {tr(failure.reason)}
        </Banner>
      ))}
      {job.events.length > 0 && (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row" }}>
            <Button compact ghost onPress={() => setOpen(!open)}>
              {open ? tr("▾ 执行日志（最近 100 条，新记录在前）") : tr("▸ 执行日志")}
            </Button>
          </View>
          {open && (
            <ScrollView
              style={{ maxHeight: 180, borderRadius: 8, backgroundColor: colors.surface0 }}
              contentContainerStyle={{ gap: 2, paddingHorizontal: 12, paddingVertical: 8 }}
              nestedScrollEnabled
            >
              {[...job.events].reverse().map((event, index) => (
                <Text
                  {...MONO_PROPS}
                  key={`${event.at}-${index}`}
                  style={{
                    fontFamily: MONO_FONT,
                    fontSize: 12,
                    lineHeight: 20,
                    color: event.level === "error" ? colors.statusDanger : colors.foregroundMuted,
                  }}
                >
                  {new Date(event.at).toLocaleTimeString()} · {tr(event.message)}
                </Text>
              ))}
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}
