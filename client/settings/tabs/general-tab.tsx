import {
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { languageModeSchema, type ToolkitSettings } from "../../../shared/settings/plugin";
import { tr } from "../../platform/i18n";
import { InlineError, Section } from "../components";
import type { SettingsDocId } from "../features";

const languageChoices: readonly { value: ToolkitSettings["language"]; labelKey: string }[] = [
  { value: "auto", labelKey: "跟随客户端语言" },
  { value: "zh-CN", labelKey: "简体中文" },
  { value: "en-US", labelKey: "English" },
];

export interface MaintainedDoc {
  id: SettingsDocId;
  label: string;
  status: "loading" | "error" | "invalid" | "ready";
  revision: string | null;
  busy: boolean;
  error: string | null;
  onRetry?: () => void;
  loadError: string | null;
  onReload(): void;
  onReset(): void;
}

interface GeneralTabProps {
  theme: PluginSurfaceProps["theme"];
  language: ToolkitSettings["language"] | null;
  languageSaving: boolean;
  onSaveLanguage: (language: ToolkitSettings["language"]) => void;
  docs: readonly MaintainedDoc[];
  onCopyDiagnostics: () => void;
}

export function docStatusText(doc: MaintainedDoc): string {
  switch (doc.status) {
    case "ready":
      // revision 为 64 位哈希，界面只显示前 8 位；诊断信息保留完整值。
      return tr("正常 · 修订 {0}", { "0": doc.revision?.slice(0, 8) ?? "-" });
    case "loading":
      return tr("读取中…");
    case "invalid":
      return tr("配置无效：{0}", { "0": doc.loadError ?? "" });
    case "error":
      return tr("读取失败：{0}", { "0": doc.loadError ?? "" });
  }
}

function SmallButton({
  label,
  disabled,
  danger,
  theme,
  onPress,
  testID,
}: {
  label: string;
  disabled: boolean;
  danger?: boolean;
  theme: PluginSurfaceProps["theme"];
  onPress(): void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      style={{
        opacity: disabled ? 0.45 : 1,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: theme.colors.surface2,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: "500",
          color: danger ? theme.colors.statusDanger : theme.colors.foreground,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** 通用：界面语言、各设置文档的维护操作与诊断信息。 */
export function GeneralTab({
  theme,
  language,
  languageSaving,
  onSaveLanguage,
  docs,
  onCopyDiagnostics,
}: GeneralTabProps) {
  return (
    <View style={{ gap: 20 }}>
      <Section id="language" title={tr("界面语言")} scope="host" theme={theme}>
        <SettingsCard>
          <SettingsSelect
            label={tr("Toolkit 语言偏好")}
            hint={tr("选择 Toolkit 界面显示语言，也可跟随 Paseo 客户端默认设置。")}
            value={language ?? "zh-CN"}
            options={languageChoices.map((c) => ({ value: c.value, label: tr(c.labelKey) }))}
            disabled={languageSaving || language === null}
            onValueChange={(val) => {
              const parsed = languageModeSchema.safeParse(val);
              if (parsed.success) onSaveLanguage(parsed.data);
            }}
          />
        </SettingsCard>
      </Section>

      <Section
        id="maintenance"
        title={tr("维护与诊断")}
        info={tr("恢复默认只影响对应的设置文档，不会删除机器人、分组、会话或模型凭据。")}
        theme={theme}
      >
        <SettingsCard>
          {docs.map((doc) => (
            <View key={doc.id}>
              <SettingsRow
                testID={`maintain-${doc.id}`}
                label={doc.label}
                hint={doc.error ? tr("设置操作失败") : docStatusText(doc)}
              >
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <SmallButton
                    disabled={doc.busy}
                    testID={`reload-${doc.id}`}
                    label={tr("重新加载")}
                    theme={theme}
                    onPress={doc.onReload}
                  />
                  <SmallButton
                    disabled={doc.busy}
                    testID={`reset-${doc.id}`}
                    label={tr("恢复默认…")}
                    danger
                    theme={theme}
                    onPress={doc.onReset}
                  />
                </View>
              </SettingsRow>
              <InlineError message={doc.error} theme={theme} onRetry={doc.onRetry} />
            </View>
          ))}
          <SettingsAction
            testID="copy-diagnostics"
            label={tr("诊断信息")}
            hint={tr("复制版本、Host、平台与各设置状态，便于反馈问题；不包含任何凭据。")}
            actionLabel={tr("复制诊断信息")}
            onPress={onCopyDiagnostics}
          />
        </SettingsCard>
      </Section>
    </View>
  );
}
