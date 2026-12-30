import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import React from "react";
import { Text, View } from "react-native";
import {
  exaOutputText,
  exaToolKind,
  parseExaSearchResults,
  type ExaSearchResult,
} from "../../shared/compact/exa";
import { asRecord, fieldRawString } from "../../shared/compact/json-helpers";
import { formatUnknownValue } from "../../shared/compact/presentation";
import { tr } from "../platform/i18n";
import { PaseoCodeBlock, PromptBlock, Section } from "./primitives";
import type { ActivityStyles } from "./styles";

type Theme = PluginTimelineItemProps["theme"];

function ExaResultList({
  results,
  styles,
}: {
  results: ExaSearchResult[];
  styles: ActivityStyles;
}) {
  return (
    <Section title={`${tr("Results")} (${results.length})`} styles={styles}>
      <View style={styles.paseoList}>
        {results.map((result) => (
          <View key={result.url ?? result.title} style={styles.paseoListItem}>
            <Text selectable style={styles.paseoListItemTitle}>
              {result.title}
            </Text>
            {result.url ? (
              <Text selectable style={styles.paseoListItemMeta}>
                {result.url}
              </Text>
            ) : null}
            {result.published || result.author ? (
              <Text style={styles.paseoListItemMeta}>
                {[result.published, result.author].filter(Boolean).join(" · ")}
              </Text>
            ) : null}
            {result.highlights ? (
              <Text selectable style={styles.paseoListItemMeta}>
                {result.highlights}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </Section>
  );
}

export function ExaToolDetail({
  toolName,
  input,
  output,
  theme,
  styles,
}: {
  toolName: string;
  input: unknown;
  output: unknown;
  theme: Theme;
  styles: ActivityStyles;
}) {
  const kind = exaToolKind(toolName);
  if (!kind) return null;
  const results = kind === "search" ? parseExaSearchResults(output) : [];
  const outputText = exaOutputText(output);
  const inputRecord = asRecord(input);
  const query = fieldRawString(inputRecord, "query");
  const url = fieldRawString(inputRecord, "url");
  const prompt = fieldRawString(inputRecord, "prompt");
  return (
    <View style={styles.paseoStack}>
      {query ? <PromptBlock text={query} label={tr("Query")} styles={styles} /> : null}
      {url ? <PromptBlock text={url} label={tr("URL")} styles={styles} /> : null}
      {prompt ? <PromptBlock text={prompt} label={tr("Prompt")} styles={styles} /> : null}
      {results.length > 0 ? (
        <ExaResultList results={results} styles={styles} />
      ) : outputText ? (
        <PaseoCodeBlock
          code={outputText}
          language="markdown"
          label={tr("Output")}
          theme={theme}
          styles={styles}
        />
      ) : (
        <PaseoCodeBlock
          code={formatUnknownValue(output)}
          language="json"
          label={tr("Output")}
          theme={theme}
          styles={styles}
        />
      )}
    </View>
  );
}
