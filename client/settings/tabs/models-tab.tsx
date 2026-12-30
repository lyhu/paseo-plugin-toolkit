import { StyleSheet, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { ModelConfiguration } from "../../models/settings";
import { tr } from "../../platform/i18n";
import { ThemeProvider } from "../../ui/primitives";
import { Section, StatusChip } from "../components";
import { featureStatus, modelConsumers, type FeatureSnapshot } from "../features";

interface ModelsTabProps {
  theme: PluginSurfaceProps["theme"];
  host: PluginSurfaceProps["host"];
  snapshot: FeatureSnapshot;
}

/** AI 模型：共享模型配置，以及依赖它的功能清单。 */
export function ModelsTab({ theme, host, snapshot }: ModelsTabProps) {
  return (
    <ThemeProvider theme={theme}>
      <View style={{ gap: 20 }}>
        <Section id="consumers" title={tr("被以下功能使用")} theme={theme}>
          <View
            style={{
              padding: 12,
              borderRadius: 6,
              backgroundColor: theme.colors.surface1,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.colors.border,
              gap: 8,
            }}
          >
            {modelConsumers().map((meta) => (
              <View
                key={meta.id}
                style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                testID={`model-consumer-${meta.id}`}
              >
                <Text style={{ flex: 1, fontSize: 13, color: theme.colors.foreground }}>
                  {tr(meta.title)}
                  <Text style={{ color: theme.colors.foregroundMuted }}>
                    {meta.model === "optional" ? ` · ${tr("仅历史总结")}` : ""}
                  </Text>
                </Text>
                <StatusChip status={featureStatus(meta, snapshot)} />
              </View>
            ))}
          </View>
        </Section>

        <Section
          id="model-config"
          title={tr("AI 共享模型服务")}
          scope="hostWorkspace"
          info={tr(
            "支持 OpenAI Chat Completions 及兼容端点。可为主机设置默认配置，并允许特定工作区单独覆盖；凭据只保存在 Host。",
          )}
          theme={theme}
        >
          <ModelConfiguration hostId={host.id} />
        </Section>
      </View>
    </ThemeProvider>
  );
}
