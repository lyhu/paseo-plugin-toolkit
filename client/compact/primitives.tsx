import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import React, { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View, type TextStyle } from "react-native";
import { asRecord, scalarText, stableKey } from "../../shared/compact/json-helpers";
import {
  formatUnknownValue,
  previewText,
  type ActivityPalette,
} from "../../shared/compact/presentation";
import { tr } from "../platform/i18n";
import { useHighlightTokens, type HighlightToken } from "./highlight";
import type { ActivityStyles } from "./styles";

type Theme = PluginTimelineItemProps["theme"];

const PASEO_KEY_FIELDS = ["id", "agentId", "workspaceId", "browserId"] as const;

export function stableItemKey(value: unknown, prefix: string): string {
  return stableKey(value, prefix, PASEO_KEY_FIELDS);
}

export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._-]+/g, " ")
    .split(" ")
    .filter(Boolean);
  const sentence = words.join(" ").toLowerCase();
  return `${sentence[0]?.toUpperCase() ?? ""}${sentence.slice(1)}`;
}

export function statusColor(status: string | undefined, palette: ActivityPalette): string {
  switch (status?.toLowerCase()) {
    case "running":
    case "initializing":
      return palette.statusColors.running;
    case "completed":
    case "idle":
    case "active":
    case "succeeded":
    case "healthy":
    case "success":
      return palette.statusColors.completed;
    case "failed":
    case "error":
    case "unhealthy":
      return palette.statusColors.failed;
    case "canceled":
    case "paused":
    case "stopped":
    case "closed":
      return palette.statusColors.canceled;
    default:
      return palette.categoryColors.unknown;
  }
}

export function formatScalar(value: unknown): string {
  return scalarText(value, formatUnknownValue);
}

export function Section({
  title,
  children,
  styles,
}: {
  title: string;
  children: ReactNode;
  styles: ActivityStyles;
}) {
  return (
    <View style={styles.section}>
      <Text style={styles.detailLabel}>{title}</Text>
      {children}
    </View>
  );
}

export function StatusPill({
  value,
  palette,
  styles,
}: {
  value: string;
  palette: ActivityPalette;
  styles: ActivityStyles;
}) {
  const color = statusColor(value, palette);
  return (
    <View style={styles.paseoStatus}>
      <Text style={[styles.paseoStatusText, { color }]}>{value}</Text>
    </View>
  );
}

export function PaseoFieldValue({
  value,
  palette,
  styles,
  depth = 0,
}: {
  value: unknown;
  palette: ActivityPalette;
  styles: ActivityStyles;
  depth?: number;
}) {
  if (depth > 2) {
    return (
      <Text selectable style={styles.paseoValue}>
        {formatScalar(value)}
      </Text>
    );
  }
  const record = asRecord(value);
  if (record) {
    const entries = Object.entries(record).filter(([, child]) => child !== undefined);
    if (entries.length === 0) return <Text style={styles.paseoValue}>—</Text>;
    return (
      <View style={styles.paseoRows}>
        {entries.map(([key, child]) => (
          <PaseoField
            key={`${key}-${stableItemKey(child, key)}`}
            label={humanizeKey(key)}
            value={child}
            palette={palette}
            styles={styles}
            depth={depth + 1}
          />
        ))}
      </View>
    );
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <Text style={styles.paseoValue}>—</Text>;
    return (
      <View style={styles.paseoRows}>
        {value.map((child) => (
          <PaseoFieldValue
            key={stableItemKey(child, "item")}
            value={child}
            palette={palette}
            styles={styles}
            depth={depth + 1}
          />
        ))}
      </View>
    );
  }
  return (
    <Text selectable style={styles.paseoValue}>
      {formatScalar(value)}
    </Text>
  );
}

export function PaseoField({
  label,
  value,
  palette,
  styles,
  depth = 0,
}: {
  label: string;
  value: unknown;
  palette: ActivityPalette;
  styles: ActivityStyles;
  depth?: number;
}) {
  return (
    <View style={styles.paseoRow}>
      <Text style={styles.paseoKey}>{label}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <PaseoFieldValue value={value} palette={palette} styles={styles} depth={depth} />
      </View>
    </View>
  );
}

export function PaseoFields({
  fields,
  palette,
  styles,
}: {
  fields: Array<[string, unknown]>;
  palette: ActivityPalette;
  styles: ActivityStyles;
}) {
  const visible = fields.filter(([, value]) => value !== undefined);
  if (visible.length === 0) return <Text style={styles.empty}>{tr("No details returned.")}</Text>;
  return (
    <View style={styles.paseoRows}>
      {visible.map(([label, value]) => (
        <PaseoField
          key={`${label}-${stableItemKey(value, label)}`}
          label={label}
          value={value}
          palette={palette}
          styles={styles}
        />
      ))}
    </View>
  );
}

export function PaseoHero({
  icon,
  title,
  subtitle,
  status,
  palette,
  color,
  styles,
}: {
  icon: string;
  title: string;
  subtitle?: string;
  status?: string;
  palette?: ActivityPalette;
  color: string;
  styles: ActivityStyles;
}) {
  return (
    <View style={[styles.paseoHero, { borderLeftColor: color }]}>
      <View style={styles.paseoHeroRow}>
        <View style={styles.paseoHeroIcon}>
          <Icon name={icon} color={color} size={12} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.paseoHeroTitle}>{title}</Text>
          {subtitle || status ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {subtitle ? (
                <Text numberOfLines={1} style={styles.paseoHeroSubtitle}>
                  {subtitle}
                </Text>
              ) : null}
              {status && palette ? (
                <Text
                  numberOfLines={1}
                  style={[styles.paseoHeroSubtitle, { color: statusColor(status, palette) }]}
                >
                  {status}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export function PromptBlock({
  text,
  label = "Prompt",
  styles,
  compact = false,
}: {
  text: string | undefined;
  label?: string;
  styles: ActivityStyles;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;
  const prompt = compact ? (
    <Pressable
      accessibilityLabel={`${tr(expanded ? "Collapse" : "Expand")} ${tr("prompt")}: ${text}`}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      onPress={() => setExpanded((current) => !current)}
    >
      <Text numberOfLines={expanded ? undefined : 2} selectable style={styles.paseoPrompt}>
        {text}
      </Text>
    </Pressable>
  ) : (
    <Text selectable style={styles.paseoPrompt}>
      {text}
    </Text>
  );
  return label ? (
    <Section title={label} styles={styles}>
      {prompt}
    </Section>
  ) : (
    prompt
  );
}

export function TokenizedLines({
  lines,
  styles,
}: {
  lines: HighlightToken[][];
  styles: ActivityStyles;
}) {
  return (
    <View>
      {lines.map((line, lineIndex) => (
        <Text key={`line-${lineIndex}`} selectable style={styles.codeLine}>
          {line.length === 0
            ? " "
            : line.map((token, tokenIndex) => {
                const tokenStyle: TextStyle = {
                  color: token.color ?? styles.codeLine.color,
                  ...(token.fontStyle && token.fontStyle & 1 ? { fontStyle: "italic" } : {}),
                  ...(token.fontStyle && token.fontStyle & 2 ? { fontWeight: "700" } : {}),
                  ...(token.fontStyle && token.fontStyle & 4
                    ? { textDecorationLine: "underline" }
                    : {}),
                };
                return (
                  <Text key={`${lineIndex}-${tokenIndex}`} style={tokenStyle}>
                    {token.content}
                  </Text>
                );
              })}
        </Text>
      ))}
    </View>
  );
}

export function PaseoCodeBlock({
  code,
  language,
  label,
  hideDefaultLabel = false,
  theme,
  styles,
}: {
  code: string;
  language: string;
  label?: string;
  hideDefaultLabel?: boolean;
  theme: Theme;
  styles: ActivityStyles;
}) {
  const [showAll, setShowAll] = useState(false);
  const preview = useMemo(() => previewText(code), [code]);
  const displayCode = showAll ? code : preview.text;
  const tokens = useHighlightTokens(displayCode, language, theme.colors);
  const heading = label ?? (hideDefaultLabel ? undefined : tr("Output"));
  const body = (
    <>
      <ScrollView horizontal nestedScrollEnabled style={styles.codeScroll}>
        <View style={styles.codeSurface}>
          {tokens ? (
            <TokenizedLines lines={tokens} styles={styles} />
          ) : (
            <Text selectable style={styles.codeLine}>
              {displayCode || " "}
            </Text>
          )}
        </View>
      </ScrollView>
      {preview.truncated ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowAll(!showAll)}
          style={styles.showMoreButton}
        >
          <Text style={styles.showMoreText}>
            {showAll
              ? tr("Show less")
              : tr("Show all ({0} lines, {1} chars)", {
                  0: preview.totalLines,
                  1: preview.totalChars.toLocaleString(),
                })}
          </Text>
        </Pressable>
      ) : null}
    </>
  );
  if (!heading) return <View style={styles.section}>{body}</View>;
  return (
    <Section title={heading} styles={styles}>
      {body}
    </Section>
  );
}
