import { View } from "react-native";
import { SettingsCard, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { displayModeSchema, paletteModeSchema } from "../../../shared/compact/settings";
import type { ToolkitSettings, ToolkitSwitchKey } from "../../../shared/settings/plugin";
import { tr } from "../../i18n";
import { InlineError, ModelDependency, NoteRow, Section, platformHint } from "../components";
import { featureMeta, type FeatureId } from "../features";

interface ConversationTabProps {
  theme: PluginSurfaceProps["theme"];
  settings: ToolkitSettings;
  saving: boolean;
  error: string | null;
  modelConfigured: boolean | null;
  onUpdate: (next: Partial<ToolkitSettings>) => void;
  onOpenModels: () => void;
}

/** 对话与输入：对话显示、输入框工具与文件预览，全部为 Host 级开关。 */
export function ConversationTab({
  theme,
  settings,
  saving,
  error,
  modelConfigured,
  onUpdate,
  onOpenModels,
}: ConversationTabProps) {
  const toggle = (id: FeatureId, key: ToolkitSwitchKey) => {
    const meta = featureMeta(id);
    return (
      <SettingsSwitch
        testID={`switch-${id}`}
        label={tr(meta.title)}
        hint={platformHint(meta.description, meta.webOnly)}
        value={settings[key]}
        disabled={saving}
        onValueChange={(value) => onUpdate({ [key]: value })}
      />
    );
  };

  return (
    <View style={{ gap: 20 }}>
      <Section id="display" title={tr("对话显示")} scope="host" theme={theme}>
        <SettingsCard>
          {toggle("compact", "compactEnabled")}
          {settings.compactEnabled ? (
            <>
              <SettingsSelect
                label={tr("活动显示方式")}
                disabled={saving}
                value={settings.compactDisplayMode}
                options={[
                  { value: "folded", label: tr("按轮折叠") },
                  { value: "detailed", label: tr("逐条展示") },
                ]}
                onValueChange={(value) => {
                  const parsed = displayModeSchema.safeParse(value);
                  if (parsed.success) onUpdate({ compactDisplayMode: parsed.data });
                }}
              />
              <SettingsSelect
                label={tr("活动配色")}
                disabled={saving}
                value={settings.compactPalette}
                options={[
                  { value: "vivid", label: tr("鲜明") },
                  { value: "soft", label: tr("柔和") },
                  { value: "high_contrast", label: tr("高对比度") },
                ]}
                onValueChange={(value) => {
                  const parsed = paletteModeSchema.safeParse(value);
                  if (parsed.success) onUpdate({ compactPalette: parsed.data });
                }}
              />
            </>
          ) : null}
          {toggle("sticky", "stickyEnabled")}
          {toggle("readonly", "readonlyMessagesEnabled")}
          {toggle("runningBorder", "runningBorderEnabled")}
        </SettingsCard>
      </Section>

      <Section id="composer" title={tr("输入框工具")} scope="host" theme={theme}>
        <SettingsCard>
          {toggle("enhance", "enhanceEnabled")}
          {toggle("quickQuestions", "quickQuestionsEnabled")}
          {toggle("archiveNew", "archiveNewEnabled")}
        </SettingsCard>
        {settings.enhanceEnabled ? (
          <ModelDependency configured={modelConfigured} theme={theme} onConfigure={onOpenModels} />
        ) : null}
        {settings.quickQuestionsEnabled ? (
          <>
            <NoteRow
              icon="Info"
              text={tr("快捷提问的提问列表与总结提示词在工作区面板「快捷提问」中按工作区维护。")}
              theme={theme}
            />
            <ModelDependency
              configured={modelConfigured}
              optional
              theme={theme}
              onConfigure={onOpenModels}
            />
          </>
        ) : null}
      </Section>

      <Section id="files" title={tr("文件预览")} scope="host" theme={theme}>
        <SettingsCard>{toggle("markdownFind", "markdownFindEnabled")}</SettingsCard>
      </Section>

      <InlineError message={error} theme={theme} />
    </View>
  );
}
