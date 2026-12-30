import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useRevealedText } from "@getpaseo/plugin/client/react-native";
import type { ToolCallDetail } from "@getpaseo/protocol/agent-types";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
import {
  Pressable,
  Text,
  View,
  type NativeScrollEvent,
  type ScrollView as NativeScrollView,
  type NativeSyntheticEvent,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import type { z } from "zod";
import { useHighlightTokens } from "./highlight";
import { ExaToolDetail } from "./exa";
import { GithubToolDetail } from "./github";
import { PaseoToolDetail } from "./paseo";
import { TokenizedLines } from "./primitives";
import { useActivityStyles, type ActivityStyles } from "./styles";
import { tr } from "../platform/i18n";
import {
  diffLinesForDetail,
  extractCodeInput,
  fileIconForPath,
  formatUnknownValue,
  paseoToolLeafName,
  parseSubAgentActionLog,
  previewText,
  resolveActivityPalette,
  resolveSubAgentActionPresentation,
  MAX_DIFF_CHARS,
  PREVIEW_LINES,
  type ActivityPalette,
  type ActivityThemeColors,
  type DiffLine,
} from "../../shared/compact/presentation";
import { parseInlineMarkdown, parseReasoningMarkdown } from "../../shared/compact/markdown";
import { exaToolKind } from "../../shared/compact/exa";
import { githubToolKind } from "../../shared/compact/github";
import { toolkitSettings as activitySettings } from "../../shared/settings/plugin";
import { DEFAULT_PALETTE_MODE } from "../../shared/compact/settings";
import {
  getActivityExpansionState,
  getReasoningExpansionState,
  reasoningItemDataSchema,
  toolCallItemDataSchema,
  type ReasoningItemData,
  type ToolCallItemData,
} from "../../shared/compact/timeline";
import {
  subscribeGroup,
  getTurnGroup,
  formatGroupSummary,
  type GroupItemData,
} from "./group-store";
import { getDisplayMode } from "./transform";

const MAX_VISIBLE_SUBAGENT_ACTIONS = 5;
const MAX_TRACKED_AGENTS = 200;

type Theme = PluginTimelineItemProps["theme"];
type ReasoningData = z.output<typeof reasoningItemDataSchema>;
type ToolCallData = z.output<typeof toolCallItemDataSchema>;

function createLatestTimestampHook() {
  const timestamps = new Map<string, number>();
  const listenersByAgent = new Map<string, Set<() => void>>();

  const pruneInactiveAgents = (): void => {
    if (timestamps.size <= MAX_TRACKED_AGENTS) return;
    for (const id of Array.from(timestamps.keys())) {
      if (timestamps.size <= MAX_TRACKED_AGENTS) break;
      if (!listenersByAgent.has(id)) timestamps.delete(id);
    }
    while (timestamps.size > MAX_TRACKED_AGENTS) {
      const oldest = timestamps.keys().next().value;
      if (oldest === undefined) break;
      timestamps.delete(oldest);
    }
  };

  const update = (agentId: string, timestamp: number): void => {
    if (!Number.isFinite(timestamp)) return;
    const current = timestamps.get(agentId) ?? 0;
    if (timestamp <= current) return;
    timestamps.delete(agentId);
    timestamps.set(agentId, timestamp);
    pruneInactiveAgents();
    const listeners = listenersByAgent.get(agentId);
    if (!listeners) return;
    for (const listener of listeners) listener();
  };

  const subscribeAgent = (agentId: string, listener: () => void): (() => void) => {
    let listeners = listenersByAgent.get(agentId);
    if (!listeners) {
      listeners = new Set();
      listenersByAgent.set(agentId, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners?.delete(listener);
      if (listeners && listeners.size === 0) {
        listenersByAgent.delete(agentId);
        // 无活跃订阅者时若已超阈值立即释放对应记录，避免多会话切换堆积。
        if (timestamps.size > MAX_TRACKED_AGENTS) {
          timestamps.delete(agentId);
        }
      }
    };
  };

  return function useIsLatest(agentId: string, timestamp: Date, isActive: boolean): boolean {
    const rawTime = timestamp.getTime();
    const itemTime = Number.isFinite(rawTime) ? rawTime : 0;
    useEffect(() => {
      if (isActive || itemTime > (timestamps.get(agentId) ?? 0)) {
        update(agentId, itemTime);
      }
    }, [agentId, itemTime, isActive]);
    const subscribe = useCallback(
      (listener: () => void) => subscribeAgent(agentId, listener),
      [agentId],
    );
    const getSnapshot = useCallback(() => timestamps.get(agentId) ?? 0, [agentId]);
    const latestTime = useSyncExternalStore(subscribe, getSnapshot, () => 0);
    return isActive || (latestTime > 0 && itemTime >= latestTime);
  };
}

const useIsLatestReasoning = createLatestTimestampHook();
const useIsLatestToolCall = createLatestTimestampHook();

function usePalette(theme: Theme): ActivityPalette {
  const settings = useSettings(activitySettings);
  const mode = settings.status === "ready" ? settings.values.compactPalette : DEFAULT_PALETTE_MODE;
  return useMemo(
    () => resolveActivityPalette(mode, theme.colors as ActivityThemeColors),
    [mode, theme.colors],
  );
}

export type { ActivityStyles };

function statusIcon(status: ToolCallData["status"]): string {
  switch (status) {
    case "running":
      return "LoaderCircle";
    case "completed":
      return "CircleCheck";
    case "failed":
      return "CircleX";
    case "canceled":
      return "CircleSlash2";
  }
}

function asToolCallDetail(value: ToolCallData["detail"]): ToolCallDetail | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const type = Reflect.get(value, "type");
  if (typeof type !== "string") return null;
  return value as unknown as ToolCallDetail;
}

function DetailLabel({ children, style }: { children: ReactNode; style: TextStyle }) {
  return <Text style={style}>{children}</Text>;
}

function PathRow({
  icon,
  path,
  styles,
}: {
  icon: string;
  path: string;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  return (
    <View style={styles.pathRow}>
      <Icon name={icon} color={styles.pathText.color} size={12} />
      <Text selectable style={styles.pathText}>
        {path}
      </Text>
    </View>
  );
}

function HighlightedCodeBlock({
  code,
  language,
  theme,
  label,
  styles,
}: {
  code: string;
  language: string;
  theme: Theme;
  label?: string;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const [showAll, setShowAll] = useState(false);
  const preview = useMemo(() => previewText(code), [code]);
  const displayCode = showAll ? code : preview.text;
  const tokens = useHighlightTokens(displayCode, language, theme.colors);

  return (
    <View style={styles.section}>
      {label ? <DetailLabel style={styles.detailLabel}>{label}</DetailLabel> : null}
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
    </View>
  );
}

function DiffBlock({
  detail,
  palette,
  styles,
}: {
  detail: Extract<ToolCallDetail, { type: "edit" }>;
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const [showAll, setShowAll] = useState(false);
  const lines = useMemo(() => diffLinesForDetail(detail), [detail]);
  const isTruncated = lines.length > PREVIEW_LINES;
  const displayLines = showAll || !isTruncated ? lines : lines.slice(0, PREVIEW_LINES);

  return (
    <View style={styles.section}>
      <DetailLabel style={styles.detailLabel}>{tr("Diff")}</DetailLabel>
      <ScrollView horizontal nestedScrollEnabled style={styles.codeScroll}>
        <View style={styles.diffSurface}>
          {displayLines.length === 0 ? (
            <Text style={styles.empty}>{tr("No changed lines.")}</Text>
          ) : (
            displayLines.map((line, index) => (
              <DiffRow
                key={`${line.kind}-${index}`}
                line={line}
                palette={palette}
                styles={styles}
              />
            ))
          )}
        </View>
      </ScrollView>
      {isTruncated ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowAll(!showAll)}
          style={styles.showMoreButton}
        >
          <Text style={styles.showMoreText}>
            {showAll ? tr("Show less") : tr("Show all ({0} lines)", { 0: lines.length })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function DiffRow({
  line,
  palette,
  styles,
}: {
  line: DiffLine;
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const rowStyle =
    line.kind === "add"
      ? styles.diffAdded
      : line.kind === "remove"
        ? styles.diffRemoved
        : line.kind === "meta"
          ? styles.diffMeta
          : undefined;
  const marker =
    line.kind === "add" ? "+" : line.kind === "remove" ? "-" : line.kind === "meta" ? "" : " ";
  const markerColor =
    line.kind === "add"
      ? palette.statusColors.completed
      : line.kind === "remove"
        ? palette.statusColors.failed
        : line.kind === "meta"
          ? palette.categoryColors.search
          : palette.categoryColors.unknown;
  return (
    <View style={[styles.diffLine, rowStyle]}>
      <Text style={[styles.diffMarker, { color: markerColor }]}>{marker}</Text>
      <Text
        selectable
        style={[
          styles.diffText,
          { color: line.kind === "meta" ? markerColor : styles.codeLine.color },
        ]}
      >
        {line.text || " "}
      </Text>
    </View>
  );
}

function DetailBody({
  data,
  theme,
  palette,
  styles,
}: {
  data: ToolCallData;
  theme: Theme;
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const detail = asToolCallDetail(data.detail);
  if (!detail) return <Text style={styles.empty}>{tr("Tool details unavailable.")}</Text>;

  switch (detail.type) {
    case "shell":
      return (
        <>
          <HighlightedCodeBlock
            code={`$ ${detail.command}`}
            language="bash"
            label="Command"
            styles={styles}
            theme={theme}
          />
          {detail.output ? (
            <HighlightedCodeBlock
              code={detail.output}
              language="ansi"
              label="Output"
              styles={styles}
              theme={theme}
            />
          ) : null}
          {detail.exitCode !== undefined && detail.exitCode !== null ? (
            <Text style={styles.mutedText}>{tr("Exit code {0}", { 0: detail.exitCode })}</Text>
          ) : null}
        </>
      );
    case "read":
      return (
        <>
          <PathRow
            icon={data.presentation.fileIcon ?? "Eye"}
            path={detail.filePath}
            styles={styles}
          />
          {detail.content ? (
            <HighlightedCodeBlock
              code={detail.content}
              language={data.presentation.language ?? "text"}
              label="Contents"
              styles={styles}
              theme={theme}
            />
          ) : (
            <Text style={styles.empty}>{tr("No file contents returned.")}</Text>
          )}
        </>
      );
    case "write":
      return (
        <>
          <PathRow
            icon={data.presentation.fileIcon ?? "Pencil"}
            path={detail.filePath}
            styles={styles}
          />
          {detail.content ? (
            <HighlightedCodeBlock
              code={detail.content}
              language={data.presentation.language ?? "text"}
              label="Written contents"
              styles={styles}
              theme={theme}
            />
          ) : null}
        </>
      );
    case "edit": {
      const isOversized =
        (detail.unifiedDiff?.length ??
          (detail.oldString?.length ?? 0) + (detail.newString?.length ?? 0)) > MAX_DIFF_CHARS;

      if (isOversized && detail.unifiedDiff === undefined) {
        return (
          <>
            <PathRow
              icon={data.presentation.fileIcon ?? "Pencil"}
              path={detail.filePath}
              styles={styles}
            />
            {detail.oldString ? (
              <HighlightedCodeBlock
                code={detail.oldString}
                language={data.presentation.language ?? "text"}
                label="Before"
                styles={styles}
                theme={theme}
              />
            ) : null}
            {detail.newString ? (
              <HighlightedCodeBlock
                code={detail.newString}
                language={data.presentation.language ?? "text"}
                label="After"
                styles={styles}
                theme={theme}
              />
            ) : null}
          </>
        );
      }

      return (
        <>
          <PathRow
            icon={data.presentation.fileIcon ?? "Pencil"}
            path={detail.filePath}
            styles={styles}
          />
          <DiffBlock detail={detail} palette={palette} styles={styles} />
        </>
      );
    }
    case "search":
      return (
        <>
          <Text style={styles.detailText}>Query: {detail.query}</Text>
          {detail.filePaths?.map((filePath) => (
            <PathRow
              key={filePath}
              icon={fileIconForPath(filePath)}
              path={filePath}
              styles={styles}
            />
          ))}
          {detail.content ? (
            <HighlightedCodeBlock
              code={detail.content}
              language="text"
              styles={styles}
              theme={theme}
            />
          ) : null}
          {detail.webResults?.map((result) => (
            <View key={result.url} style={styles.section}>
              <Text selectable style={styles.detailText}>
                {result.title}
              </Text>
              <Text selectable style={styles.mutedText}>
                {result.url}
              </Text>
            </View>
          ))}
          {detail.annotations?.map((annotation, index) => (
            <Text key={`${annotation}-${index}`} selectable style={styles.mutedText}>
              {annotation}
            </Text>
          ))}
        </>
      );
    case "fetch":
      return (
        <>
          <Text selectable style={styles.detailText}>
            {detail.url}
          </Text>
          {detail.result ? (
            <HighlightedCodeBlock
              code={detail.result}
              language="text"
              label="Result"
              styles={styles}
              theme={theme}
            />
          ) : null}
          {detail.code !== undefined ? (
            <Text style={styles.mutedText}>
              HTTP {detail.code} {detail.codeText ?? ""}
            </Text>
          ) : null}
        </>
      );
    case "worktree_setup":
      return (
        <>
          <Text style={styles.detailText}>Branch: {detail.branchName}</Text>
          <Text style={styles.mutedText}>Path: {detail.worktreePath}</Text>
          {detail.log ? (
            <HighlightedCodeBlock
              code={detail.log}
              language="ansi"
              label="Setup log"
              styles={styles}
              theme={theme}
            />
          ) : null}
        </>
      );
    case "sub_agent":
      return (
        <>
          {detail.subAgentType ? (
            <Text style={styles.detailText}>{detail.subAgentType}</Text>
          ) : null}
          {detail.description ? <Text style={styles.mutedText}>{detail.description}</Text> : null}
          {detail.childSessionId ? (
            <Text style={styles.mutedText}>Session {detail.childSessionId}</Text>
          ) : null}
          {detail.log ? (
            <HighlightedCodeBlock
              code={detail.log}
              language="ansi"
              label="Activity log"
              styles={styles}
              theme={theme}
            />
          ) : null}
        </>
      );
    case "plain_text":
      return (
        <Text selectable style={styles.detailText}>
          {detail.text ?? ""}
        </Text>
      );
    case "plan":
      return (
        <Text selectable style={styles.detailText}>
          {detail.text}
        </Text>
      );
    case "unknown": {
      if (githubToolKind(data.name)) {
        return (
          <GithubToolDetail
            toolName={data.name}
            input={detail.input}
            output={detail.output}
            theme={theme}
            palette={palette}
            styles={styles}
          />
        );
      }
      if (exaToolKind(data.name)) {
        return (
          <ExaToolDetail
            toolName={data.name}
            input={detail.input}
            output={detail.output}
            theme={theme}
            styles={styles}
          />
        );
      }
      if (paseoToolLeafName(data.name)) {
        return (
          <PaseoToolDetail
            toolName={data.name}
            input={detail.input}
            output={detail.output}
            theme={theme}
            palette={palette}
            styles={styles}
          />
        );
      }
      const codeInput = extractCodeInput(data.name, detail.input);
      if (codeInput) {
        return (
          <>
            <HighlightedCodeBlock
              code={codeInput.code}
              language={codeInput.language}
              label="Input"
              styles={styles}
              theme={theme}
            />
            <HighlightedCodeBlock
              code={formatUnknownValue(detail.output)}
              language="json"
              label="Output"
              styles={styles}
              theme={theme}
            />
          </>
        );
      }
      return (
        <>
          <HighlightedCodeBlock
            code={formatUnknownValue(detail.input)}
            language="json"
            label="Input"
            styles={styles}
            theme={theme}
          />
          <HighlightedCodeBlock
            code={formatUnknownValue(detail.output)}
            language="json"
            label="Output"
            styles={styles}
            theme={theme}
          />
        </>
      );
    }
  }
}

function SubAgentProgress({
  detail,
  styles,
}: {
  detail: Extract<ToolCallDetail, { type: "sub_agent" }>;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const actions = useMemo(() => {
    const explicitActions = [...(detail.actions ?? [])].sort(
      (left, right) => left.index - right.index,
    );
    return explicitActions.length > 0 ? explicitActions : parseSubAgentActionLog(detail.log ?? "");
  }, [detail.actions, detail.log]);
  const hiddenActionCount = Math.max(0, actions.length - MAX_VISIBLE_SUBAGENT_ACTIONS);
  const visibleActions = actions.slice(hiddenActionCount);
  const thinking =
    actions.length > 0 && !(detail.actions?.length ?? 0)
      ? null
      : detail.log?.replace(/\s+/g, " ").trim();

  return (
    <View style={styles.subAgentProgress}>
      {thinking ? (
        <View style={styles.subAgentLine}>
          <View style={styles.subAgentLineIcon}>
            <Icon name="Brain" color={styles.subAgentLineSummary.color} size={11} />
          </View>
          <Text numberOfLines={1} style={styles.subAgentLineLabel}>
            Thinking
          </Text>
          <Text numberOfLines={1} style={styles.subAgentLineSummary}>
            {thinking}
          </Text>
        </View>
      ) : null}
      {hiddenActionCount > 0 ? (
        <Text style={styles.subAgentMore}>+{hiddenActionCount} more…</Text>
      ) : null}
      {visibleActions.map((action) => {
        const presentation = resolveSubAgentActionPresentation(action.toolName, action.summary);
        return (
          <View key={`${action.index}-${action.toolName}`} style={styles.subAgentAction}>
            <View style={styles.subAgentActionIcon}>
              <Icon name={presentation.icon} color={styles.subAgentActionSummary.color} size={11} />
            </View>
            <Text numberOfLines={1} style={styles.subAgentActionLabel}>
              {presentation.label}
            </Text>
            {presentation.summaryIcon && action.summary ? (
              <Icon
                name={presentation.summaryIcon}
                color={styles.subAgentActionSummary.color}
                size={11}
              />
            ) : null}
            {action.summary ? (
              <Text numberOfLines={1} style={styles.subAgentActionSummary}>
                {action.summary}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function renderInlineReasoning(
  text: string,
  styles: ReturnType<typeof useActivityStyles>,
): ReactNode[] {
  return parseInlineMarkdown(text).map((part, index) => {
    if (part.type === "text") return part.text;
    const style =
      part.type === "bold"
        ? [styles.reasoningLine, { fontWeight: "700" as const }]
        : part.type === "italic"
          ? [styles.reasoningLine, { fontStyle: "italic" as const }]
          : styles.reasoningInlineCode;
    return (
      <Text key={`inline-${index}`} style={style}>
        {part.text}
      </Text>
    );
  });
}

function InlineReasoning({
  text,
  styles,
}: {
  text: string;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  return <Text style={styles.reasoningLine}>{renderInlineReasoning(text, styles)}</Text>;
}

function ReasoningMarkdown({
  text,
  theme,
  styles,
}: {
  text: string;
  theme: Theme;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const blocks = useMemo(() => parseReasoningMarkdown(text), [text]);
  return (
    <View style={styles.reasoningBody}>
      {blocks.map((block, index) => {
        const key = `${block.type}-${index}`;
        switch (block.type) {
          case "code":
            return (
              <HighlightedCodeBlock
                key={key}
                code={block.text}
                language={block.language ?? "text"}
                theme={theme}
                styles={styles}
              />
            );
          case "spacer":
            return <View key={key} style={styles.reasoningSpacer} />;
          case "heading":
            return (
              <Text key={key} selectable style={styles.reasoningHeading}>
                {renderInlineReasoning(block.text, styles)}
              </Text>
            );
          case "unordered":
            return (
              <View key={key} style={styles.reasoningBulletRow}>
                <Text style={styles.reasoningBullet}>•</Text>
                <InlineReasoning text={block.text} styles={styles} />
              </View>
            );
          case "ordered":
            return (
              <View key={key} style={styles.reasoningBulletRow}>
                <Text style={styles.reasoningBullet}>{block.marker}</Text>
                <InlineReasoning text={block.text} styles={styles} />
              </View>
            );
          case "quote":
            return (
              <Text key={key} selectable style={styles.reasoningQuote}>
                {renderInlineReasoning(block.text, styles)}
              </Text>
            );
          case "paragraph":
            return <InlineReasoning key={key} text={block.text} styles={styles} />;
        }
      })}
    </View>
  );
}

function ReasoningText({
  text,
  phase,
  theme,
  styles,
}: {
  text: string;
  phase: ReasoningData["phase"];
  theme: Theme;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const [showAll, setShowAll] = useState(false);
  const preview = useMemo(() => previewText(text), [text]);
  const targetText = showAll ? text : preview.text;
  const revealedText = useRevealedText(targetText, phase);
  const scrollRef = useRef<NativeScrollView | null>(null);
  const isNearBottom = useRef(true);
  const handleScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    isNearBottom.current = layoutMeasurement.height + contentOffset.y >= contentSize.height - 32;
  }, []);
  const handleContentSizeChange = useCallback(() => {
    if (isNearBottom.current) scrollRef.current?.scrollToEnd({ animated: false });
  }, []);

  return (
    <View>
      <ScrollView
        ref={scrollRef}
        nestedScrollEnabled
        onContentSizeChange={handleContentSizeChange}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator
        style={styles.detailsScroll}
      >
        <ReasoningMarkdown text={revealedText} theme={theme} styles={styles} />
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
    </View>
  );
}

function ActivityHeader({
  icon,
  iconColor,
  title,
  summary,
  status,
  statusColor,
  stats,
  expanded,
  onPress,
  styles,
}: {
  icon: string;
  iconColor: string;
  title: string;
  summary?: string;
  status?: ToolCallData["status"];
  statusColor?: string;
  stats?: ToolCallData["presentation"]["diffStats"];
  expanded: boolean;
  onPress: () => void;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  return (
    <Pressable
      accessibilityLabel={`${tr(expanded ? "Collapse" : "Expand")} ${title}`}
      accessibilityRole="button"
      onPress={onPress}
      style={styles.headerButton}
    >
      <View style={styles.iconBadge}>
        <Icon name={icon} color={iconColor} size={12} />
      </View>
      <Text numberOfLines={1} style={styles.title}>
        {title}
      </Text>
      {summary ? (
        <Text numberOfLines={1} style={styles.summary}>
          {summary}
        </Text>
      ) : null}
      {stats ? (
        <View style={styles.stats}>
          <Text style={styles.additions}>+{stats.additions}</Text>
          <Text style={styles.deletions}>-{stats.deletions}</Text>
        </View>
      ) : null}
      {status ? (
        <View style={styles.status}>
          <Icon name={statusIcon(status)} color={statusColor ?? styles.title.color} size={12} />
        </View>
      ) : null}
      <Icon
        name={expanded ? "ChevronDown" : "ChevronRight"}
        color={styles.summary.color}
        size={12}
      />
    </Pressable>
  );
}

function GroupSubItem({
  subItem,
  theme,
  palette,
  styles,
}: {
  subItem: GroupItemData;
  theme: Theme;
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const [subExpanded, setSubExpanded] = useState(false);

  if (subItem.type === "reasoning" && subItem.reasoningData) {
    return (
      <View style={styles.card}>
        <ActivityHeader
          icon="Sparkles"
          iconColor={palette.categoryColors.reasoning}
          title="Thinking"
          expanded={subExpanded}
          onPress={() => setSubExpanded(!subExpanded)}
          styles={styles}
        />
        {subExpanded ? (
          <View style={styles.details}>
            <ReasoningText
              text={subItem.reasoningData.text}
              phase={subItem.reasoningData.phase}
              theme={theme}
              styles={styles}
            />
          </View>
        ) : null}
      </View>
    );
  }

  if (subItem.type === "tool_call" && subItem.toolCallData) {
    const data = subItem.toolCallData;
    const categoryColor = palette.categoryColors[data.presentation.category];
    const statusColor = palette.statusColors[data.status];
    const detail = asToolCallDetail(data.detail);
    const subAgentDetail = detail?.type === "sub_agent" ? detail : null;

    return (
      <View style={styles.card}>
        <ActivityHeader
          icon={data.presentation.icon}
          iconColor={categoryColor}
          title={data.presentation.label}
          summary={data.presentation.summary}
          status={data.status}
          statusColor={statusColor}
          stats={data.presentation.diffStats}
          expanded={subExpanded}
          onPress={() => setSubExpanded(!subExpanded)}
          styles={styles}
        />
        {subAgentDetail ? <SubAgentProgress detail={subAgentDetail} styles={styles} /> : null}
        {subExpanded ? (
          <View style={styles.details}>
            <ScrollView
              style={styles.detailsScroll}
              contentContainerStyle={styles.detailsContent}
              nestedScrollEnabled
              showsVerticalScrollIndicator
            >
              <DetailBody data={data} theme={theme} palette={palette} styles={styles} />
              {data.errorText ? (
                <View style={styles.section}>
                  <DetailLabel style={styles.detailLabel}>{tr("Error")}</DetailLabel>
                  <Text
                    selectable
                    style={{ ...styles.detailText, color: theme.colors.statusDanger }}
                  >
                    {data.errorText}
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          </View>
        ) : null}
      </View>
    );
  }

  return null;
}

function updateFoldedTopMargin(el: HTMLElement): Element | null {
  let prevIsFold = false;
  let observeRoot: Element | null = null;
  let node: Element | null = el;
  for (let i = 0; i < 50 && node; i++) {
    const sibling: Element | null = node.previousElementSibling;
    if (sibling) {
      observeRoot = node.parentElement;
      let deepest: Element = sibling;
      while (deepest.lastElementChild) deepest = deepest.lastElementChild;
      prevIsFold = deepest.closest?.('[data-testid="folded-activity-group"]') != null;
      break;
    }
    node = node.parentElement;
  }
  if (!observeRoot) {
    observeRoot = el.parentElement;
  }
  if (prevIsFold) {
    el.style.setProperty("margin-top", "-16px", "important");
  } else {
    el.style.removeProperty("margin-top");
  }
  return observeRoot;
}

interface SharedMarginObserver {
  observer: MutationObserver;
  elements: Set<HTMLElement>;
  frame: number | null;
}
const sharedMarginObservers = new WeakMap<Node, SharedMarginObserver>();

function observeFoldedMargin(observeRoot: Node, el: HTMLElement): () => void {
  let entry = sharedMarginObservers.get(observeRoot);
  if (!entry) {
    const elements = new Set<HTMLElement>();
    const flush = () => {
      const current = sharedMarginObservers.get(observeRoot);
      if (!current) return;
      current.frame = null;
      for (const target of current.elements) {
        updateFoldedTopMargin(target);
      }
    };
    const observer = new MutationObserver(() => {
      const current = sharedMarginObservers.get(observeRoot);
      if (!current || current.frame !== null) return;
      if (typeof requestAnimationFrame === "function") {
        current.frame = requestAnimationFrame(flush);
      } else {
        flush();
      }
    });
    observer.observe(observeRoot, { childList: true });
    entry = { observer, elements, frame: null };
    sharedMarginObservers.set(observeRoot, entry);
  }
  entry.elements.add(el);
  return () => {
    const current = sharedMarginObservers.get(observeRoot);
    if (!current) return;
    current.elements.delete(el);
    if (current.elements.size === 0) {
      if (current.frame !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(current.frame);
      }
      current.observer.disconnect();
      sharedMarginObservers.delete(observeRoot);
    }
  };
}

function FoldedActivityGroup({
  turnKey,
  theme,
  palette,
  styles,
}: {
  turnKey: string;
  theme: Theme;
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const subscribe = useCallback((notify: () => void) => subscribeGroup(turnKey, notify), [turnKey]);
  const getSnapshot = useCallback(() => getTurnGroup(turnKey), [turnKey]);
  const group = useSyncExternalStore(subscribe, getSnapshot, () => undefined);

  const [expanded, setExpanded] = useState(false);
  const headerRef = useRef<View>(null);
  const containerRef = useRef<View>(null);

  useIsomorphicLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const el = containerRef.current as unknown as HTMLElement | null;
    if (!el || typeof el.setAttribute !== "function") return;
    el.setAttribute("data-expanded", expanded ? "true" : "false");

    const observeRoot = updateFoldedTopMargin(el);
    if (typeof MutationObserver !== "function" || !observeRoot) return;

    // 按父容器共享单一 MutationObserver + rAF 批处理，避免长对话里每个折叠块各自观察 DOM。
    return observeFoldedMargin(observeRoot, el);
  }, [expanded]);

  const summaryText = group ? formatGroupSummary(group) : tr("Activity");

  const toggle = useCallback(() => {
    const collapsing = expanded;
    setExpanded((prev) => !prev);
    if (collapsing) {
      requestAnimationFrame(() => {
        const el = headerRef.current as unknown as HTMLElement | null;
        if (el && typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ block: "nearest", behavior: "auto" });
        }
      });
    }
  }, [expanded]);

  const groupHeaderStyle: ViewStyle = useMemo(
    () => ({
      flexDirection: "row",
      alignItems: "center",
      width: "100%",
      alignSelf: "stretch",
      paddingVertical: 1,
      paddingHorizontal: 2,
      minHeight: 20,
      gap: 6,
      ...(typeof document !== "undefined"
        ? { cursor: "pointer" as unknown as ViewStyle["cursor"] }
        : {}),
    }),
    [],
  );

  const summaryTextStyle: TextStyle = useMemo(
    () => ({
      color: theme.colors.foregroundMuted,
      fontSize: 12.5,
      fontWeight: "500",
      lineHeight: 16,
    }),
    [theme.colors.foregroundMuted],
  );

  const detailsContainerStyle: ViewStyle = useMemo(
    () => ({
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.border,
      marginLeft: 10,
      paddingLeft: 10,
      marginTop: 4,
      marginBottom: 6,
      gap: 6,
    }),
    [theme.colors.border],
  );

  const containerStyle: ViewStyle = useMemo(
    () => ({
      width: "100%",
      alignSelf: "stretch",
      marginVertical: 0,
    }),
    [],
  );

  return (
    <View ref={containerRef} testID="folded-activity-group" style={containerStyle}>
      <Pressable
        ref={headerRef}
        accessibilityRole="button"
        accessibilityLabel={`${tr(expanded ? "Collapse" : "Expand")} ${summaryText}`}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        onPress={toggle}
        style={groupHeaderStyle}
      >
        <Icon
          name={expanded ? "ChevronDown" : "ChevronRight"}
          color={theme.colors.foregroundMuted}
          size={12}
        />
        <Text style={summaryTextStyle}>{summaryText}</Text>
      </Pressable>

      {expanded && group ? (
        <View style={detailsContainerStyle}>
          {group.items.map((item, idx) => {
            if (item.type === "reasoning" && item.reasoningData?.text?.trim()) {
              return (
                <ReasoningText
                  key={item.id || `reasoning_${idx}`}
                  text={item.reasoningData.text}
                  phase={item.reasoningData.phase}
                  theme={theme}
                  styles={styles}
                />
              );
            }
            if (item.type === "tool_call" && item.toolCallData) {
              return (
                <GroupSubItem
                  key={item.id || `tool_${idx}`}
                  subItem={item}
                  theme={theme}
                  palette={palette}
                  styles={styles}
                />
              );
            }
            return null;
          })}
        </View>
      ) : null}
    </View>
  );
}

function ExpandedReasoning({
  agentId,
  item,
  theme,
  timestamp,
  palette,
  styles,
}: PluginTimelineItemProps<ReasoningItemData> & {
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const isStreaming = item.data.phase === "streaming";
  const isLatest = useIsLatestReasoning(agentId, timestamp, isStreaming);
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = getReasoningExpansionState(isStreaming, isLatest, userExpanded);
  const toggle = useCallback(() => {
    setUserExpanded(!expanded);
  }, [expanded]);
  return (
    <View style={styles.card}>
      <ActivityHeader
        icon="Sparkles"
        iconColor={palette.categoryColors.reasoning}
        title="Thinking"
        expanded={expanded}
        onPress={toggle}
        styles={styles}
      />
      {expanded ? (
        <View style={styles.details}>
          <ReasoningText
            text={item.data.text}
            phase={item.data.phase}
            theme={theme}
            styles={styles}
          />
        </View>
      ) : null}
    </View>
  );
}

export function ColorfulReasoning(props: PluginTimelineItemProps<ReasoningItemData>) {
  const { agentId, item, theme } = props;
  const displayMode = getDisplayMode();
  const palette = usePalette(theme);
  const styles = useActivityStyles(theme, palette);

  const turnKey =
    item.data.turnId ??
    (item.data.turnIndex !== undefined ? `turn_${item.data.turnIndex}` : `turn_${agentId}`);

  if (displayMode === "folded") {
    return (
      <FoldedActivityGroup turnKey={turnKey} theme={theme} palette={palette} styles={styles} />
    );
  }

  return <ExpandedReasoning {...props} palette={palette} styles={styles} />;
}

function ExpandedToolCall({
  agentId,
  item,
  theme,
  timestamp,
  palette,
  styles,
}: PluginTimelineItemProps<ToolCallItemData> & {
  palette: ActivityPalette;
  styles: ReturnType<typeof useActivityStyles>;
}) {
  const isRunning = item.data.status === "running";
  const isLatest = useIsLatestToolCall(agentId, timestamp, isRunning);
  const detail = asToolCallDetail(item.data.detail);
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const categoryColor = palette.categoryColors[item.data.presentation.category];
  const statusColor = palette.statusColors[item.data.status];
  const expanded = getActivityExpansionState(isRunning, isLatest, userExpanded);
  const toggle = useCallback(() => {
    if (!isRunning) setUserExpanded(!expanded);
  }, [expanded, isRunning]);
  const subAgentDetail = detail?.type === "sub_agent" ? detail : null;
  return (
    <View style={styles.card}>
      <ActivityHeader
        icon={item.data.presentation.icon}
        iconColor={categoryColor}
        title={item.data.presentation.label}
        summary={item.data.presentation.summary}
        status={item.data.status}
        statusColor={statusColor}
        stats={item.data.presentation.diffStats}
        expanded={expanded}
        onPress={toggle}
        styles={styles}
      />
      {subAgentDetail ? <SubAgentProgress detail={subAgentDetail} styles={styles} /> : null}
      {expanded ? (
        <View style={styles.details}>
          <ScrollView
            style={styles.detailsScroll}
            contentContainerStyle={styles.detailsContent}
            nestedScrollEnabled
            showsVerticalScrollIndicator
          >
            <DetailBody data={item.data} theme={theme} palette={palette} styles={styles} />
            {item.data.errorText ? (
              <View style={styles.section}>
                <DetailLabel style={styles.detailLabel}>{tr("Error")}</DetailLabel>
                <Text selectable style={{ ...styles.detailText, color: theme.colors.statusDanger }}>
                  {item.data.errorText}
                </Text>
              </View>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

export function ColorfulToolCall(props: PluginTimelineItemProps<ToolCallItemData>) {
  const { agentId, item, theme } = props;
  const displayMode = getDisplayMode();
  const palette = usePalette(theme);
  const styles = useActivityStyles(theme, palette);

  const turnKey =
    item.data.turnId ??
    (item.data.turnIndex !== undefined ? `turn_${item.data.turnIndex}` : `turn_${agentId}`);

  if (displayMode === "folded") {
    return (
      <FoldedActivityGroup turnKey={turnKey} theme={theme} palette={palette} styles={styles} />
    );
  }

  return <ExpandedToolCall {...props} palette={palette} styles={styles} />;
}
