import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { tr } from "../platform/i18n";
import { navigationCommands, selectCommand } from "./activity-commands";
import { readDevicePreference, writeDevicePreference } from "./device";

type Shortcuts = Record<string, string>;

function readShortcuts(key: string): Shortcuts {
  try {
    const raw = JSON.parse(readDevicePreference(key) ?? "{}");
    return Object.fromEntries(
      Object.entries(raw).filter(
        (entry): entry is [string, string] =>
          entry[0].startsWith("activity.") && typeof entry[1] === "string" && !!entry[1].trim(),
      ),
    );
  } catch {
    return {};
  }
}

export function useActivityShortcuts(hostId: string, enabled: boolean) {
  const key = JSON.stringify([hostId, "activity-shortcuts.v1"]);
  const [shortcuts, setShortcuts] = useState<Shortcuts>(() => (enabled ? readShortcuts(key) : {}));
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (enabled) writeDevicePreference(key, JSON.stringify(shortcuts));
  }, [enabled, key, shortcuts]);
  return {
    shortcuts,
    failed,
    save(next: Shortcuts) {
      setFailed(undefined);
      setShortcuts(next);
    },
    onShortcutError(id: string) {
      setFailed(id);
      setShortcuts((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    },
  };
}

export function ShortcutEditor({
  tab,
  bindings,
  theme,
}: {
  tab: { id: string; label: string };
  bindings: ReturnType<typeof useActivityShortcuts>;
  theme: PluginSidebarViewProps["theme"];
}) {
  const { colors } = theme;
  const [draft, setDraft] = useState<Shortcuts>();
  const fields = [selectCommand(tab), ...navigationCommands()];
  // 显示其他已保存的绑定，扩展卸载后仍可释放占用的组合键。
  for (const id of Object.keys(bindings.shortcuts)) {
    if (!fields.some((field) => field.id === id)) {
      fields.push({
        id,
        title: tr("切换到页签：{0}", { "0": id.replace(/^activity\.select\./, "") }),
      });
    }
  }
  const failure = fields.find(({ id }) => id === bindings.failed);
  const combos = Object.values(draft ?? {})
    .map((value) =>
      value
        .trim()
        .split(" ")
        .map((chord) => chord.split("+").sort().join("+"))
        .join(" "),
    )
    .filter(Boolean);
  const duplicate = new Set(combos).size !== combos.length;
  return (
    <View style={{ gap: 6, padding: 8 }}>
      {failure ? (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>
          {tr("未能绑定快捷键：{0}", { "0": failure.title })}
        </Text>
      ) : null}
      {draft ? (
        <>
          <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>
            {tr("例如 Mod+Alt+J，留空可解除绑定。")}
          </Text>
          {fields.map(({ id, title: label }) => (
            <View key={id}>
              <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12 }}>
                {label}
              </Text>
              <TextInput
                accessibilityLabel={label}
                autoCapitalize="none"
                autoCorrect={false}
                value={draft[id] ?? ""}
                onChangeText={(value) => setDraft({ ...draft, [id]: value })}
                style={{
                  color: colors.foreground,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 5,
                  padding: 6,
                }}
              />
            </View>
          ))}
          {duplicate ? (
            <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>
              {tr("页签快捷键重复。")}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Pressable accessibilityRole="button" onPress={() => setDraft(undefined)}>
              <Text style={{ color: colors.foreground }}>{tr("取消")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={duplicate}
              onPress={() => {
                const next = Object.fromEntries(
                  Object.entries(draft)
                    .map(([id, key]) => [id, key.trim()])
                    .filter(([, key]) => key),
                );
                bindings.save(next);
                setDraft(undefined);
              }}
            >
              <Text style={{ color: duplicate ? colors.foregroundMuted : colors.accent }}>
                {tr("保存设置")}
              </Text>
            </Pressable>
          </View>
        </>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setDraft(bindings.shortcuts)}>
          <Text style={{ fontSize: 13, color: colors.foreground }}>{tr("设置页签快捷键")}</Text>
        </Pressable>
      )}
    </View>
  );
}
