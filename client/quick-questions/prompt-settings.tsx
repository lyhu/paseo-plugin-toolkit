import { tr } from "../platform/i18n";
import { View } from "react-native";
import { summaryPromptSchema } from "../../shared/quick-questions/contracts";
import { DEFAULT_SUMMARY_PROMPT } from "../../shared/quick-questions/summary-prompt";
import { Button, Chip, Field, Label } from "../ui/primitives";
import { Hint } from "./parts";

export function isDefaultPrompt(value: string) {
  return value.trim() === DEFAULT_SUMMARY_PROMPT.trim();
}

/** 总结配置中的「总结提示词」一项：状态摘要、还原默认与可折叠的编辑框。 */
export function PromptSettings({
  value,
  savedValue,
  open,
  disabled,
  onToggle,
  onChange,
}: {
  value: string;
  savedValue: string;
  open: boolean;
  disabled: boolean;
  onToggle(): void;
  onChange(value: string): void;
}) {
  const valid = summaryPromptSchema.safeParse(value).success;
  const dirty = value.trim() !== savedValue.trim();
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Label>{isDefaultPrompt(value) ? tr("默认提示词") : tr("已自定义")}</Label>
        {dirty && <Chip tone="warning">{tr("未保存")}</Chip>}
        <View style={{ flex: 1 }} />
        {!isDefaultPrompt(value) && (
          <Button
            compact
            ghost
            disabled={disabled}
            onPress={() => onChange(DEFAULT_SUMMARY_PROMPT)}
          >
            {tr("↺ 还原默认")}
          </Button>
        )}
        <Button compact ghost onPress={onToggle}>
          {open ? tr("收起 ▴") : tr("编辑 ▾")}
        </Button>
      </View>
      {open && (
        <>
          <Field
            value={value}
            onChangeText={onChange}
            placeholder={tr("总结提示词内容")}
            multiline
            minHeight={180}
            disabled={disabled}
            error={!valid}
          />
          <Hint tone={valid ? undefined : "danger"}>
            {valid
              ? tr("JSON 输出格式与来源校验由插件固定，无需写在提示词中。")
              : tr("总结提示词不能为空，且不超过 8000 字符。")}
          </Hint>
        </>
      )}
    </View>
  );
}
