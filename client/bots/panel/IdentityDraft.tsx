import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { Bot } from "../../../shared/bots/bot";
import { useT } from "../i18n";
import { ui } from "../../ui/typography";
import type { PanelProps } from "./BotPanel";
import { Button } from "./controls";
import {
  draftBot,
  editIdentity,
  pendingIdentity,
  splitIdentityPatch,
  type IdentityEdits,
} from "./identity-draft";

interface IdentityDraftApi {
  /** 已保存值叠加未保存修改，供身份页显示。 */
  bot: Bot;
  onPatch(patch: Partial<Bot>): void;
  /** 每次「取消」递增；身份页用它重建非受控输入框，让文字恢复为已保存值。 */
  version: number;
  dirty: boolean;
  saving: boolean;
  save(): Promise<void>;
  cancel(): void;
}

const IdentityDraftContext = createContext<IdentityDraftApi | null>(null);

/**
 * 身份页的编辑草稿：头像、名称、头衔、简介与语音的修改先留在本地，不经过面板的自动保存；
 * 点「保存」才提交给 Bot 并立即写入，点「取消」或离开该页则丢弃并恢复已保存的值。
 * 页面内容放在 children 中，保存/取消操作栏固定在页面底部，不随内容滚动。
 */
export function IdentityDraft({
  colors,
  bot,
  onPatch,
  flush,
  bottomInset,
  children,
}: Pick<PanelProps, "colors" | "bot" | "onPatch" | "flush"> & {
  bottomInset: number;
  children: ReactNode;
}) {
  const [edits, setEdits] = useState<IdentityEdits>({});
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const pending = pendingIdentity(bot, edits);
  const dirty = Object.keys(pending).length > 0;
  const api: IdentityDraftApi = {
    bot: draftBot(bot, edits),
    version,
    dirty,
    saving,
    onPatch: (patch) => {
      const { identity, rest } = splitIdentityPatch(patch);
      if (Object.keys(identity).length) setEdits((current) => editIdentity(bot, current, identity));
      if (Object.keys(rest).length) onPatch(rest);
    },
    cancel: () => {
      setEdits({});
      setVersion((current) => current + 1);
    },
    save: async () => {
      if (!dirty || saving) return;
      setSaving(true);
      onPatch(pending);
      setEdits({});
      try {
        await flush();
      } finally {
        if (mounted.current) setSaving(false);
      }
    },
  };
  return (
    <IdentityDraftContext.Provider value={api}>
      <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
      <IdentityFooter colors={colors} bottomInset={bottomInset} draft={api} />
    </IdentityDraftContext.Provider>
  );
}

/** 身份页使用的 Bot 与 patch：在 IdentityDraft 内走草稿，否则照常自动保存。 */
export function useIdentityDraft(
  bot: Bot,
  onPatch: (patch: Partial<Bot>) => void,
): Pick<IdentityDraftApi, "bot" | "onPatch" | "version"> {
  const draft = useContext(IdentityDraftContext);
  return draft ?? { bot, onPatch, version: 0 };
}

/** 页面底部操作栏：右侧「取消」「保存」，仅在有未保存修改时可点（参照 Paseo 的智能体配置）。 */
function IdentityFooter({
  colors,
  bottomInset,
  draft,
}: {
  colors: PanelProps["colors"];
  bottomInset: number;
  draft: IdentityDraftApi;
}) {
  const tr = useT();
  return (
    <View
      style={{
        borderTopWidth: 1,
        borderTopColor: colors.border,
        backgroundColor: colors.surface0,
      }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 520,
          alignSelf: "center",
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 12 + bottomInset,
        }}
      >
        <Text
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0, fontSize: ui(12), color: colors.foregroundMuted }}
        >
          {draft.dirty ? tr("You have unsaved changes") : ""}
        </Text>
        <Button
          colors={colors}
          variant="secondary"
          label={tr("Cancel")}
          disabled={!draft.dirty || draft.saving}
          onPress={draft.cancel}
        />
        <Button
          colors={colors}
          variant="default"
          label={tr("Save")}
          loading={draft.saving}
          disabled={!draft.dirty}
          onPress={() => void draft.save()}
        />
      </View>
    </View>
  );
}
