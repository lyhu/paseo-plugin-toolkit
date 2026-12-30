import type { PluginCleanup } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useLayoutEffect, useRef } from "react";
import { tr, useLocale } from "../platform/i18n";

interface Props {
  client: PluginClientContext;
  items: readonly { id: string; label: string }[];
  selectedId: string;
  onSelect: (id: string) => void;
  shortcuts?: Readonly<Record<string, string>>;
  onShortcutError?: (id: string) => void;
}

export function activityActionId(tabId: string): string {
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(tabId)) return `activity.select.${tabId}`;
  // 旧页签标识可能含任意字符。使用独立前缀和逐字符编码保留唯一性。
  const encoded = Array.from(tabId, (character) => character.codePointAt(0)!.toString(16));
  return `activity.legacy.${encoded.join("-")}`;
}

export function navigationCommands() {
  return [
    { id: "activity.previous", title: tr("切换到上一个页签"), direction: -1 },
    { id: "activity.next", title: tr("切换到下一个页签"), direction: 1 },
  ] as const;
}

export function selectCommand(tab: { id: string; label: string }) {
  return { id: activityActionId(tab.id), title: tr("切换到页签：{0}", { "0": tab.label }) };
}

function ActivityCommand({
  client,
  id,
  title,
  run,
  combo,
  onShortcutError,
}: {
  client: PluginClientContext;
  id: string;
  title: string;
  run: () => void;
  combo?: string;
  onShortcutError?: (id: string) => void;
}) {
  const latest = useRef({ run, onShortcutError });
  const registered = useRef(false);
  const failedBinding = useRef<{ client: PluginClientContext; combo: string } | null>(null);
  useLayoutEffect(() => {
    latest.current = { run, onShortcutError };
  }, [run, onShortcutError]);

  useLayoutEffect(() => {
    let active = true;
    let removeAction: PluginCleanup | undefined;
    try {
      // Paseo 不会激活侧栏视图的 useActionHandler 作用域。
      removeAction = client.addAction({
        id,
        title,
        context: "global",
        run: () => {
          if (active) latest.current.run();
        },
      });
      // 命令项不允许点号，分别转义连字符和点号以免不同页签冲突。
      const commandId = id.replaceAll("-", "-h").replaceAll(".", "-d");
      const removeCommand = client.addCommandCenterItem({ id: commandId, action: id });
      registered.current = true;
      return () => {
        active = false;
        registered.current = false;
        void removeCommand();
        void removeAction?.();
      };
    } catch {
      // 贡献失败时回收已注册的动作，侧栏仍可使用。
      active = false;
      void removeAction?.();
    }
  }, [client, id, title]);

  useLayoutEffect(() => {
    if (!combo) {
      failedBinding.current = null;
      return;
    }
    if (!registered.current || typeof client.addKeybinding !== "function") return;
    try {
      const removeBinding = client.addKeybinding({ action: id, combo });
      failedBinding.current = null;
      return () => void removeBinding();
    } catch {
      if (failedBinding.current?.client === client && failedBinding.current.combo === combo) return;
      failedBinding.current = { client, combo };
      latest.current.onShortcutError?.(id);
    }
  }, [client, combo, id, title]);
  return null;
}

export function ActivityCommands({
  client,
  items,
  selectedId,
  onSelect,
  shortcuts,
  onShortcutError,
}: Props) {
  useLocale();
  if (
    !items.length ||
    typeof client.addAction !== "function" ||
    typeof client.addCommandCenterItem !== "function"
  )
    return null;

  function selectAdjacent(direction: -1 | 1) {
    if (items.length < 2) return;
    const currentIndex = items.findIndex((item) => item.id === selectedId);
    const startIndex = currentIndex < 0 && direction === -1 ? 0 : currentIndex;
    const nextIndex = (startIndex + direction + items.length) % items.length;
    onSelect(items[nextIndex]!.id);
  }

  return (
    <>
      {navigationCommands().map(({ id, title, direction }) => (
        <ActivityCommand
          key={id}
          client={client}
          id={id}
          title={title}
          run={() => selectAdjacent(direction)}
          combo={shortcuts?.[id]}
          onShortcutError={onShortcutError}
        />
      ))}
      {items.map((item) => {
        const command = selectCommand(item);
        return (
          <ActivityCommand
            key={command.id}
            client={client}
            {...command}
            run={() => onSelect(item.id)}
            combo={shortcuts?.[command.id]}
            onShortcutError={onShortcutError}
          />
        );
      })}
    </>
  );
}
