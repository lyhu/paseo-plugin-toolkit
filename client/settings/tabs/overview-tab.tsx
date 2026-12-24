import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../../i18n";
import { FeatureRow, Section } from "../components";
import {
  FEATURE_GROUPS,
  FEATURES,
  blockingFeature,
  featureStatus,
  featureValue,
  needsAttention,
  type FeatureMeta,
  type FeatureSnapshot,
  type SettingsDocId,
} from "../features";

interface OverviewTabProps {
  theme: PluginSurfaceProps["theme"];
  snapshot: FeatureSnapshot;
  /** 各设置文档是否正在保存；保存期间只锁定同一文档的开关。 */
  busy: Record<SettingsDocId, boolean>;
  onToggle(meta: FeatureMeta, next: boolean): void;
  onOpen(meta: FeatureMeta): void;
}

type Filter = "all" | "attention";

function FilterChip({
  label,
  active,
  theme,
  onPress,
}: {
  label: string;
  active: boolean;
  theme: PluginSurfaceProps["theme"];
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 12,
        backgroundColor: active ? theme.colors.surface2 : "transparent",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: active ? "600" : "400",
          color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** 概览：按分组列出全部功能的状态，可直接切换或跳转到对应分页。 */
export function OverviewTab({ theme, snapshot, busy, onToggle, onOpen }: OverviewTabProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const entries = FEATURES.map((meta) => ({ meta, status: featureStatus(meta, snapshot) }));
  const attentionCount = entries.filter((entry) => needsAttention(entry.status)).length;
  const visible = filter === "all" ? entries : entries.filter((e) => needsAttention(e.status));

  return (
    <View style={{ gap: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <FilterChip
          label={tr("全部")}
          active={filter === "all"}
          theme={theme}
          onPress={() => setFilter("all")}
        />
        <FilterChip
          label={tr("需要处理 {0}", { "0": attentionCount })}
          active={filter === "attention"}
          theme={theme}
          onPress={() => setFilter("attention")}
        />
      </View>
      {filter === "attention" && visible.length === 0 ? (
        <Text style={{ fontSize: 13, color: theme.colors.foregroundMuted }}>
          {tr("所有功能状态正常。")}
        </Text>
      ) : null}
      {FEATURE_GROUPS.map((group) => {
        const rows = visible.filter((entry) => entry.meta.group === group.id);
        if (rows.length === 0) return null;
        return (
          <Section key={group.id} id={`overview-${group.id}`} title={tr(group.title)} theme={theme}>
            <View style={{ gap: 8 }}>
              {rows.map(({ meta, status }) => {
                const blocker = blockingFeature(meta, snapshot);
                const hint =
                  status === "blocked" && blocker
                    ? tr("需先启用「{0}」", { "0": tr(blocker.title) })
                    : status === "unsupported"
                      ? tr("仅 Web / 桌面端可用")
                      : status === "needsSetup"
                        ? tr("依赖 AI 模型，当前 Host 尚未配置")
                        : undefined;
                const doc = meta.source.doc === "device" ? null : meta.source.doc;
                const locked =
                  status === "loading" ||
                  status === "error" ||
                  status === "unsupported" ||
                  status === "blocked" ||
                  (doc ? busy[doc] : false);
                return (
                  <FeatureRow
                    key={meta.id}
                    meta={meta}
                    status={status}
                    value={featureValue(meta, snapshot) === true}
                    disabled={locked}
                    hint={hint}
                    theme={theme}
                    onToggle={(next) => onToggle(meta, next)}
                    onOpen={() => onOpen(meta)}
                  />
                );
              })}
            </View>
          </Section>
        );
      })}
    </View>
  );
}
