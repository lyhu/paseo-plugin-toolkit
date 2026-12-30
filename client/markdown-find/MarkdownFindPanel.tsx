import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginFilePanelProps, useFileText } from "@getpaseo/plugin/client";
import { Icon, Loading, Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  type NativeSyntheticEvent,
  type TextInputKeyPressEventData,
} from "react-native";
import { useLocale } from "../platform/i18n";
import { translate } from "../bots/i18n";
import { listenForFind } from "../platform/web";
import {
  applyMarkdownFind,
  clearMarkdownFind,
  focusMarkdownFindRoot,
  listenForMarkdownEscape,
  markdownFindIsFocused,
} from "./find-web";

let nextHighlightId = 0;

/**
 * 插件注册的 Markdown 文件面板。
 * 除了渲染文件，还给网页版 Paseo 的预览提供浏览器式的页内查找：
 * Cmd/Ctrl+F 打开，全部匹配高亮，上下跳转，Esc 关闭。
 */
export function MarkdownFindPanel({ file, theme, layout }: PluginFilePanelProps) {
  const locale = useLocale();
  const text = useFileText(file);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const rootRef = useRef<View>(null);
  const contentRef = useRef<View>(null);
  const highlightId = useMemo(() => `paseo-markdown-find${++nextHighlightId}`, []);
  const source = text.status === "ready" ? text.text : "";

  // 文件加载完成后让预览成为可聚焦的焦点容器；分屏时 Cmd+F 只作用于最后聚焦的预览。
  useEffect(() => {
    if (text.status === "ready") focusMarkdownFindRoot(rootRef.current);
  }, [text.status]);

  useEffect(
    () =>
      listenForFind(
        () => setFindOpen(true),
        () => markdownFindIsFocused(rootRef.current),
      ),
    [],
  );

  useEffect(() => {
    if (!findOpen) return;
    const closeFind = () => {
      setFindOpen(false);
      setQuery("");
      setActiveIndex(0);
      setTotal(0);
      focusMarkdownFindRoot(rootRef.current);
    };
    return listenForMarkdownEscape(closeFind, () => markdownFindIsFocused(rootRef.current));
  }, [findOpen]);

  useEffect(() => {
    if (!findOpen) {
      clearMarkdownFind(highlightId);
      return;
    }
    const count = applyMarkdownFind(
      contentRef.current,
      query,
      activeIndex,
      highlightId,
      theme.colors,
    );
    setTotal(count);
    if (count === 0) {
      if (activeIndex !== 0) setActiveIndex(0);
    } else if (activeIndex >= count) {
      setActiveIndex(0);
    }
  }, [findOpen, query, activeIndex, source, highlightId, theme.colors]);

  useEffect(() => () => clearMarkdownFind(highlightId), [highlightId]);

  if (text.status === "loading") return <Loading />;
  if (text.status === "error") {
    return (
      <View style={{ padding: 24 }}>
        <Text style={{ color: theme.colors.statusDanger }}>{text.error.message}</Text>
      </View>
    );
  }

  const changeQuery = (next: string) => {
    setQuery(next);
    setActiveIndex(0);
    setTotal(0);
  };
  const closeFind = () => {
    setFindOpen(false);
    setQuery("");
    setActiveIndex(0);
    setTotal(0);
    focusMarkdownFindRoot(rootRef.current);
  };
  const step = (delta: number) => {
    if (total <= 0) return;
    setActiveIndex((index) => (index + delta + total) % total);
  };
  const goNext = () => step(1);
  const goPrevious = () => step(-1);

  return (
    <View ref={rootRef} style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {findOpen ? (
        <DocumentFindBar
          colors={theme.colors}
          compact={layout.compact}
          query={query}
          position={total ? activeIndex + 1 : 0}
          total={total}
          onQuery={changeQuery}
          onPrevious={goPrevious}
          onNext={goNext}
          onClose={closeFind}
          locale={locale}
        />
      ) : null}
      <View
        style={{ flex: 1, minHeight: 0 }}
        onPointerDown={() => focusMarkdownFindRoot(rootRef.current)}
      >
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            alignItems: "center",
            paddingHorizontal: layout.compact ? 16 : 24,
            paddingTop: layout.compact ? 16 : 24,
            paddingBottom: 64,
          }}
        >
          <View ref={contentRef} style={{ width: "100%", maxWidth: 900 }}>
            <Markdown>{source}</Markdown>
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

function DocumentFindBar({
  colors,
  compact,
  query,
  position,
  total,
  onQuery,
  onPrevious,
  onNext,
  onClose,
  locale,
}: {
  colors: PluginTheme["colors"];
  compact: boolean;
  query: string;
  position: number;
  total: number;
  onQuery(text: string): void;
  onPrevious(): void;
  onNext(): void;
  onClose(): void;
  locale: "zh-CN" | "en-US";
}) {
  const input = useRef<TextInput>(null);
  useEffect(() => input.current?.focus(), []);
  const label = translate(locale, "Find in this document");
  const onKeyPress = (
    event: NativeSyntheticEvent<TextInputKeyPressEventData & { shiftKey?: boolean }>,
  ) => {
    const { key, shiftKey } = event.nativeEvent;
    if (key === "Escape") onClose();
    else if (key === "Enter") {
      event.preventDefault();
      if (shiftKey) onPrevious();
      else onNext();
    }
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 6,
        paddingLeft: 12,
        paddingRight: 4,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon name="Search" size={14} color={colors.foregroundMuted} />
      <TextInput
        ref={input}
        accessibilityLabel={label}
        value={query}
        onChangeText={onQuery}
        onKeyPress={Platform.OS === "web" ? onKeyPress : undefined}
        onSubmitEditing={Platform.OS === "web" ? undefined : onNext}
        blurOnSubmit={false}
        selectTextOnFocus
        placeholder={label}
        placeholderTextColor={colors.foregroundMuted}
        selectionColor={colors.foreground}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={{
          flex: 1,
          minWidth: 0,
          padding: 0,
          height: 28,
          fontSize: compact ? 14 : 15,
          color: colors.foreground,
          outlineWidth: 0,
        }}
      />
      {query.trim() ? (
        <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>
          {total
            ? translate(locale, "{{position}} of {{total}}", { position, total })
            : translate(locale, "No matches")}
        </Text>
      ) : null}
      <FindIconButton
        colors={colors}
        icon="ChevronUp"
        label={translate(locale, "Previous match")}
        onPress={onPrevious}
      />
      <FindIconButton
        colors={colors}
        icon="ChevronDown"
        label={translate(locale, "Next match")}
        onPress={onNext}
      />
      <FindIconButton
        colors={colors}
        icon="X"
        label={translate(locale, "Close find")}
        onPress={onClose}
      />
    </View>
  );
}

function FindIconButton({
  colors,
  icon,
  label,
  onPress,
}: {
  colors: PluginTheme["colors"];
  icon: string;
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 28,
        height: 28,
        borderRadius: 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? colors.surface2 : "transparent",
      })}
    >
      <Icon name={icon} size={14} color={colors.foregroundMuted} />
    </Pressable>
  );
}
