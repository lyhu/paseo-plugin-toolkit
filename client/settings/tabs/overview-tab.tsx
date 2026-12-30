import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../../platform/i18n";
import { FeatureRow, Section } from "../components";
import {
  FEATURE_GROUPS,
  FEATURES,
  blockingFeature,
  featureStatus,
  bindSwitches,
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
  const switchProps = bindSwitches(snapshot, busy, onToggle);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const entries = FEATURES.filter(
    (meta) =>
      !query || [meta.title, meta.description].some((key) => tr(key).toLowerCase().includes(query)),
  ).map((meta) => ({ meta, status: featureStatus(meta, snapshot) }));
  const attentionCount = entries.filter((entry) => needsAttention(entry.status)).length;
  const visible = filter === "all" ? entries : entries.filter((e) => needsAttention(e.status));

  return (
    <View style={{ gap: 20 }}>
      <TextInput
        accessibilityLabel={tr("搜索功能")}
        placeholder={tr("搜索功能")}
        placeholderTextColor={theme.colors.foregroundMuted}
        value={search}
        onChangeText={setSearch}
        style={{
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 6,
          padding: 10,
          color: theme.colors.foreground,
        }}
      />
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
      {visible.length === 0 ? (
        <Text style={{ fontSize: 13, color: theme.colors.foregroundMuted }}>
          {query ? tr("没有匹配的功能") : tr("所有功能状态正常。")}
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
                const control = switchProps(meta.id);
                return (
                  <FeatureRow
                    key={meta.id}
                    meta={meta}
                    status={status}
                    value={control.value}
                    disabled={control.disabled}
                    hint={hint}
                    theme={theme}
                    onToggle={control.onValueChange}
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
