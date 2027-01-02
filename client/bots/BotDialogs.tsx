import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import {
  copyText,
  Icon,
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsSection,
  SettingsSwitch,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Bot, BotAvatar, BotDefaults, Preset } from "../../shared/bots/bot";
import { exportBotRpc } from "../../shared/bots/rpc/share";
import { BOT_TEMPLATES, type BotTemplate } from "../../shared/bots/templates";
import { Avatar } from "./Avatar";
import { NewBotDefaults } from "./NewBotDefaults";
import type { LocalHost } from "./data";
import { errorText, MONO_FONT, MONO_PROPS, nativeTokens, useHover } from "../ui/native";
import { Button, FormTextArea, SectionLink, SheetActions } from "./panel/controls";
import type { MenuEntry } from "./ui/Menu";
import { code, codeLine, ui } from "../ui/typography";
import type { Translate } from "../../shared/bots/translate";
import { useT, useI18n, translate } from "./i18n";

type Colors = PluginTheme["colors"];

// ------------------------------------------------------------------ new bot

export function NewBotDialog({
  colors,
  presets,
  defaults,
  localHost,
  onDefaultsChange,
  onDeletePreset,
  onClose,
  onCreate,
  onImport,
}: {
  colors: Colors;
  presets: readonly Preset[];
  defaults: BotDefaults;
  localHost: LocalHost;
  onDefaultsChange(patch: Partial<BotDefaults>): void;
  onDeletePreset(preset: Preset): Promise<void>;
  onClose(): void;
  onCreate(
    start: { template?: BotTemplate; preset?: Preset } | undefined,
    defaults: BotDefaults,
  ): void;
  onImport(json: string): Promise<void>;
}) {
  const [json, setJson] = useState("");
  const [importing, setImporting] = useState(false);
  const [editingDefaults, setEditingDefaults] = useState(false);
  const [managingPresets, setManagingPresets] = useState(false);
  const [pendingPreset, setPendingPreset] = useState<string | null>(null);
  const [draftDefaults, setDraftDefaults] = useState(defaults);
  const defaultsRef = useRef(defaults);
  const toast = useToast();
  const tr = useT();
  const { locale } = useI18n();
  return (
    <Modal title={tr("New bot")} open onOpenChange={(open) => !open && onClose()}>
      <Modal.Content>
        <SettingsSection title={tr("Start from")}>
          <SettingsCard>
            <StartRow
              colors={colors}
              label={tr("Blank bot")}
              hint={tr("Set everything up yourself in the settings panel.")}
              onPress={() => onCreate(undefined, defaultsRef.current)}
            />
            {BOT_TEMPLATES.map((template) => (
              <StartRow
                key={template.id}
                colors={colors}
                label={translate(locale, template.title)}
                hint={translate(locale, template.description)}
                avatar={{ seed: template.avatarSeed }}
                onPress={() => onCreate({ template }, defaultsRef.current)}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
        {presets.length ? (
          <SettingsSection
            title={tr("Your presets")}
            info={tr(
              "Bots you saved as presets from their menu. Deleting a preset leaves bots made from it unchanged.",
            )}
            trailing={
              <SectionLink
                colors={colors}
                label={managingPresets ? tr("Done") : tr("Manage")}
                icon={managingPresets ? "Check" : "Pencil"}
                onPress={() => setManagingPresets(!managingPresets)}
              />
            }
          >
            <SettingsCard>
              {presets.map((preset) =>
                managingPresets ? (
                  <SettingsAction
                    key={preset.id}
                    label={preset.name}
                    hint={preset.title || preset.description}
                    actionLabel={pendingPreset === preset.id ? tr("Deleting…") : tr("Delete")}
                    disabled={pendingPreset !== null}
                    onPress={() => {
                      if (pendingPreset) return;
                      setPendingPreset(preset.id);
                      void onDeletePreset(preset)
                        .catch((error: unknown) => toast.error(errorText(error)))
                        .finally(() => setPendingPreset(null));
                    }}
                  />
                ) : (
                  <StartRow
                    key={preset.id}
                    colors={colors}
                    label={preset.name}
                    hint={preset.title || preset.description}
                    avatar={preset.avatar}
                    onPress={() => onCreate({ preset }, defaultsRef.current)}
                  />
                ),
              )}
            </SettingsCard>
          </SettingsSection>
        ) : null}
        {editingDefaults ? (
          <NewBotDefaults
            localHost={localHost}
            defaults={draftDefaults}
            trailing={
              <SectionLink
                colors={colors}
                label={tr("Done")}
                icon="Check"
                onPress={() => setEditingDefaults(false)}
              />
            }
            onChange={(patch) => {
              defaultsRef.current = { ...defaultsRef.current, ...patch };
              setDraftDefaults(defaultsRef.current);
              onDefaultsChange(patch);
            }}
          />
        ) : (
          <SettingsCard>
            <SettingsAction
              label={tr("Defaults for new bots")}
              hint={tr("Provider, model and permissions for new bots")}
              actionLabel={tr("Configure")}
              onPress={() => setEditingDefaults(true)}
            />
          </SettingsCard>
        )}
        <SettingsSection
          title={tr("Import")}
          info={tr(
            "Paste an exported bot or team file. Routines arrive paused, skills need a review and secrets must be filled in again.",
          )}
        >
          <FormTextArea
            colors={colors}
            monospace
            accessibilityLabel={tr("Bot or team file")}
            value={json}
            onChangeText={setJson}
            autoCapitalize="none"
            autoCorrect={false}
            minHeight={120}
            placeholder='{"format": "paseo-bots", …}'
          />
          <SheetActions>
            <Button
              colors={colors}
              variant="default"
              label={importing ? tr("Importing...") : tr("Import")}
              loading={importing}
              disabled={!json.trim()}
              onPress={() => {
                setImporting(true);
                void onImport(json)
                  .catch((error: unknown) => toast.error(errorText(error)))
                  .finally(() => setImporting(false));
              }}
            />
          </SheetActions>
        </SettingsSection>
      </Modal.Content>
    </Modal>
  );
}

/** A whole-row pressable settings row (settings card geometry: 16 padding, 14/12 text). */
function StartRow({
  colors,
  label,
  hint,
  avatar,
  onPress,
}: {
  colors: Colors;
  label: string;
  hint: string;
  avatar?: Partial<BotAvatar> & { seed: string };
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  const { locale } = useI18n();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={translate(locale, "Create {{name}}", { name: label })}
      accessibilityHint={hint}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 16,
        paddingHorizontal: 16,
        backgroundColor: pressed || hovered ? colors.surface2 : "transparent",
      })}
    >
      {avatar ? (
        <Avatar avatar={avatar} size={28} dark={nativeTokens(colors).dark} />
      ) : (
        <View
          style={{
            width: 28,
            height: 28,
            borderRadius: 14,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.surface2,
          }}
        >
          <Icon name="Plus" size={14} color={colors.foregroundMuted} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: ui(14), color: colors.foreground }}>
          {label}
        </Text>
        {hint ? (
          <Text
            numberOfLines={2}
            style={{ marginTop: 4, fontSize: ui(12), color: colors.foregroundMuted }}
          >
            {hint}
          </Text>
        ) : null}
      </View>
      <Icon
        name="ChevronRight"
        size={14}
        color={hovered ? colors.foreground : colors.foregroundMuted}
      />
    </Pressable>
  );
}

// ------------------------------------------------------------------ rename

interface RenameDialogProps {
  colors: Colors;
  title: string;
  initialValue: string;
  placeholder?: string;
  submitLabel?: string;
  onClose(): void;
  onSubmit(value: string): Promise<void> | void;
}

/**
 * Paseo's AdaptiveRenameModal (components/rename-modal.tsx): the current name selected
 * in one input, the error inline, Cancel and Rename side by side. It stays open on errors.
 */
export function RenameDialog({
  colors,
  title,
  initialValue,
  placeholder,
  submitLabel = "Rename",
  onClose,
  onSubmit,
}: RenameDialogProps) {
  const tr = useT();
  const { locale } = useI18n();
  const [draft, setDraft] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const invalid = !draft.trim();
  const submitDisabled = pending || draft === initialValue || invalid;

  const submit = async () => {
    if (pending || draft === initialValue) return;
    if (invalid) {
      setError(tr("Name is required"));
      return;
    }
    try {
      setPending(true);
      await onSubmit(draft.trim());
      setPending(false);
      onClose();
    } catch (err) {
      setPending(false);
      setError(err instanceof Error && err.message ? err.message : tr("Unable to save"));
    }
  };
  const cancel = () => {
    if (!pending) onClose();
  };

  return (
    <Modal title={title} open onOpenChange={(open) => !open && cancel()}>
      <Modal.Content>
        <View style={{ gap: 12, paddingBottom: 8 }}>
          <TextInput
            accessibilityLabel={title}
            defaultValue={initialValue}
            onChangeText={(value) => {
              setDraft(value);
              setError(null);
            }}
            placeholder={placeholder}
            placeholderTextColor={colors.foregroundMuted}
            autoFocus
            selectTextOnFocus
            autoCapitalize="none"
            autoCorrect={false}
            editable={!pending}
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
            style={{
              backgroundColor: colors.surface0,
              color: colors.foreground,
              paddingVertical: 12,
              paddingHorizontal: 12,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.border,
              fontSize: ui(14),
            }}
          />
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{ color: colors.statusDanger, fontSize: ui(14) }}
            >
              {error}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <DialogButton
              colors={colors}
              label={tr("Cancel")}
              disabled={pending}
              onPress={cancel}
            />
            <DialogButton
              colors={colors}
              label={pending ? tr("Saving...") : translate(locale, submitLabel)}
              primary
              disabled={submitDisabled}
              onPress={() => void submit()}
            />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/** Paseo's Button size="sm": secondary (surface3) or default (accent). */
function DialogButton({
  colors,
  label,
  primary,
  disabled,
  onPress,
}: {
  colors: Colors;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const fill = primary ? colors.accent : nativeTokens(colors).surface3;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 32,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: fill,
        backgroundColor: fill,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      <Text
        style={{ fontSize: ui(14), color: primary ? colors.accentForeground : colors.foreground }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// ------------------------------------------------------------------ menus

export interface BotMenuActions {
  bot: Bot;
  titleActions?: MenuEntry[];
  /** Set when the host exposes navigation and the bot's workspace is known. */
  onOpenInPaseo?: () => void;
  onOpenSettings(): void;
  onTogglePin(): void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onRename(): void;
  onDuplicate(): Promise<void>;
  onExport(): void;
  onCopyId(): void;
  onSaveAsPreset(): void;
  onToggleArchive(): void;
  /** 暂停或恢复 Bot：例程自动触发、其他 Bot 的请求与发给它的完成通知都会暂缓。 */
  onTogglePause?: () => void;
  onDelete(): Promise<void>;
}

const identityTranslate: Translate = (key) => key;

/**
 * Bot 菜单。分组自上而下：打开 → 编辑（置顶、重命名、上下移）→ 复用与导出 → 归档 → 删除；
 * 按条件出现的项排在组尾，需要继续输入或确认的项以「…」结尾。
 */
export function botMenuEntries(
  actions: BotMenuActions,
  t: Translate = identityTranslate,
): MenuEntry[] {
  const { bot } = actions;
  const entries: MenuEntry[] = [
    ...(actions.titleActions ?? []),
    { label: t("Open bot settings"), icon: "Settings", onSelect: actions.onOpenSettings },
  ];
  if (actions.onOpenInPaseo)
    entries.push({
      label: t("Open in Paseo"),
      icon: "ExternalLink",
      onSelect: actions.onOpenInPaseo,
    });
  entries.push(
    { kind: "separator" },
    {
      label: bot.pinned ? t("Unpin") : t("Pin to top"),
      icon: bot.pinned ? "PinOff" : "Pin",
      onSelect: actions.onTogglePin,
    },
    { label: t("Rename…"), icon: "Pencil", onSelect: actions.onRename },
  );
  if (actions.onMoveUp || actions.onMoveDown) {
    entries.push({
      label: t("Move up"),
      icon: "ArrowUp",
      disabled: !actions.onMoveUp,
      onSelect: () => actions.onMoveUp?.(),
    });
    entries.push({
      label: t("Move down"),
      icon: "ArrowDown",
      disabled: !actions.onMoveDown,
      onSelect: () => actions.onMoveDown?.(),
    });
  }
  entries.push(
    { kind: "separator" },
    {
      label: t("Make a copy"),
      icon: "CopyPlus",
      pendingLabel: t("Duplicating..."),
      onSelect: actions.onDuplicate,
    },
    { label: t("Save as preset"), icon: "BookmarkPlus", onSelect: actions.onSaveAsPreset },
    { label: t("Export…"), icon: "Share", onSelect: actions.onExport },
    { label: t("Copy bot ID"), icon: "Copy", onSelect: actions.onCopyId },
    { kind: "separator" },
    ...(actions.onTogglePause && !bot.archived
      ? [
          {
            label: bot.paused ? t("Resume bot") : t("Pause bot"),
            icon: bot.paused ? "Play" : "Pause",
            onSelect: actions.onTogglePause,
          } as MenuEntry,
        ]
      : []),
    {
      label: bot.archived ? t("Unarchive bot") : t("Archive bot"),
      icon: bot.archived ? "ArchiveRestore" : "Archive",
      onSelect: actions.onToggleArchive,
    },
    { kind: "separator" },
    {
      label: t("Delete bot…"),
      icon: "Trash2",
      destructive: true,
      pendingLabel: t("Deleting..."),
      onSelect: actions.onDelete,
    },
  );
  return entries;
}

export interface ChatMenuActions {
  titleActions: MenuEntry[];
  pinned: boolean;
  onCopyPath(): void;
  onCopyId(): void;
  onCopyTranscript(): Promise<void>;
  onTogglePin(): void;
  /** 手动排序时提供（边界处对应方向为 undefined）；置顶会话或按活动排序时传 null 隐藏。 */
  move: { up?: () => void; down?: () => void } | null;
  onOpenInPaseo?: () => void;
  onArchive(): Promise<void>;
}

/**
 * 会话菜单，分组与项目页签的会话菜单一致：打开 → 编辑（置顶、生成标题、重命名、上下移）→ 复制 → 归档。
 * `titleActions` 是「生成标题 / 重命名…」两项，排在置顶之后。
 */
export function chatMenuEntries(
  actions: ChatMenuActions,
  t: Translate = identityTranslate,
): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (actions.onOpenInPaseo)
    entries.push(
      { label: t("Open in Paseo"), icon: "ExternalLink", onSelect: actions.onOpenInPaseo },
      { kind: "separator" },
    );
  entries.push(
    {
      label: actions.pinned ? t("Unpin") : t("Pin to top"),
      icon: actions.pinned ? "PinOff" : "Pin",
      onSelect: actions.onTogglePin,
    },
    ...actions.titleActions,
  );
  if (actions.move) {
    entries.push({
      label: t("Move up"),
      icon: "ArrowUp",
      disabled: !actions.move.up,
      onSelect: () => actions.move?.up?.(),
    });
    entries.push({
      label: t("Move down"),
      icon: "ArrowDown",
      disabled: !actions.move.down,
      onSelect: () => actions.move?.down?.(),
    });
  }
  entries.push(
    { kind: "separator" },
    {
      label: t("Copy chat transcript"),
      icon: "FileText",
      pendingLabel: t("Copying..."),
      onSelect: actions.onCopyTranscript,
    },
    { label: t("Copy path"), icon: "Copy", onSelect: actions.onCopyPath },
    { label: t("Copy Agent ID"), icon: "Copy", onSelect: actions.onCopyId },
    { kind: "separator" },
    {
      label: t("Archive chat"),
      icon: "Archive",
      pendingLabel: t("Archiving..."),
      onSelect: actions.onArchive,
    },
  );
  return entries;
}

// ------------------------------------------------------------------ export

export function ExportDialog({
  colors,
  bot,
  onClose,
}: {
  colors: Colors;
  bot: Bot;
  onClose(): void;
}) {
  const tr = useT();
  const { locale } = useI18n();
  const exportBot = useRpc(exportBotRpc);
  const toast = useToast();
  const [includeMemory, setIncludeMemory] = useState(false);
  const [json, setJson] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setJson(null);
    exportBot({ bot, includeMemory })
      .then((result) => !cancelled && setJson(result.json))
      .catch((error: unknown) => toast.error(errorText(error)));
    return () => {
      cancelled = true;
    };
    // The bot is a snapshot for this dialog; rebuild only when the memory choice changes.
  }, [includeMemory]);
  return (
    <Modal
      title={translate(locale, "Export {{name}}", { name: bot.name })}
      open
      onOpenChange={(open) => !open && onClose()}
    >
      <Modal.Content>
        <SettingsCard>
          <SettingsSwitch
            label={tr("Include memory")}
            hint={tr("MEMORY.md and topic files. Leave off when sharing with someone else.")}
            value={includeMemory}
            onValueChange={setIncludeMemory}
          />
          <SettingsAction
            label={tr("Copy the bot file")}
            hint={
              json
                ? translate(
                    locale,
                    "{{size}} KB · host, folder, tool grants, secrets and chats aren't included.",
                    { size: (json.length / 1000).toFixed(1) },
                  )
                : tr("Building...")
            }
            actionLabel={tr("Copy")}
            disabled={!json}
            onPress={() =>
              void copyText(json!)
                .then(() => toast.show(tr("Bot file copied"), { variant: "success" }))
                .catch(() => toast.error(tr("Unable to copy")))
            }
          />
        </SettingsCard>
        <Text
          {...MONO_PROPS}
          selectable
          numberOfLines={16}
          style={{
            fontFamily: MONO_FONT,
            fontSize: code(),
            lineHeight: codeLine(),
            color: colors.foregroundMuted,
          }}
        >
          {json ?? ""}
        </Text>
      </Modal.Content>
    </Modal>
  );
}
