import { SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import type { BotDefaults } from "../../shared/bots/bot";
import { useBotHost, useProviders } from "./data";
import { useT } from "./i18n";

export function NewBotDefaults({
  localHost,
  defaults,
  onChange,
  disabled = false,
  trailing,
}: {
  localHost: { id: string; label: string };
  defaults: BotDefaults;
  onChange(patch: Partial<BotDefaults>): void;
  disabled?: boolean;
  trailing?: ReactNode;
}) {
  const tr = useT();
  const providers = useProviders(useBotHost(null, localHost));
  const provider = providers.data?.find((entry) => entry.provider === defaults.provider);
  const models = (provider?.models ?? []).filter((model) => model.isSelectable !== false);
  const thinking =
    (models.find((model) => model.id === defaults.model) ?? models.find((model) => model.isDefault))
      ?.thinkingOptions ?? [];
  return (
    <SettingsSection
      title={tr("Defaults for new bots")}
      trailing={trailing}
      info={tr(
        "The agent a new bot starts with, whether it starts blank, from a role or from a preset. Change it per bot under Model and Permissions.",
      )}
    >
      <SettingsCard>
        <SettingsSelect
          disabled={disabled}
          label={tr("Provider")}
          hint={
            defaults.provider
              ? undefined
              : tr("Claude when it's ready, otherwise the first ready provider")
          }
          value={defaults.provider}
          options={[
            { label: tr("Automatic"), value: "" },
            ...(providers.data ?? []).map((entry) => ({
              label:
                (entry.label ?? entry.provider) +
                (entry.status === "ready" ? "" : ` (${entry.status})`),
              value: entry.provider,
            })),
          ]}
          onValueChange={(value) =>
            onChange({ provider: value, model: null, modeId: null, thinkingOptionId: null })
          }
        />
        {provider ? (
          <>
            <SettingsSelect
              disabled={disabled}
              label={tr("Model")}
              value={defaults.model ?? ""}
              options={[
                { label: tr("Default"), value: "" },
                ...models.map((entry) => ({ label: entry.label, value: entry.id })),
              ]}
              onValueChange={(value) => onChange({ model: value || null, thinkingOptionId: null })}
            />
            <SettingsSelect
              disabled={disabled}
              label={tr("Mode")}
              value={defaults.modeId ?? ""}
              options={[
                { label: tr("Default"), value: "" },
                ...(provider.modes ?? []).map((mode) => ({ label: mode.label, value: mode.id })),
              ]}
              onValueChange={(value) => onChange({ modeId: value || null })}
            />
            {thinking.length ? (
              <SettingsSelect
                disabled={disabled}
                label={tr("Thinking")}
                value={defaults.thinkingOptionId ?? ""}
                options={[
                  { label: tr("Default"), value: "" },
                  ...thinking.map((option) => ({ label: option.label, value: option.id })),
                ]}
                onValueChange={(value) => onChange({ thinkingOptionId: value || null })}
              />
            ) : null}
          </>
        ) : null}
        <SettingsSelect
          disabled={disabled}
          label={tr("Contact other bots")}
          value={defaults.contactBots}
          options={[
            { label: tr("Ask first"), value: "ask" },
            { label: tr("Allowed"), value: "allow" },
            { label: tr("Off"), value: "off" },
          ]}
          onValueChange={(contactBots) => onChange({ contactBots })}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
